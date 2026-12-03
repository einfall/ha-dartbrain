import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CameraTransmission } from '../../src/client/media/cameraTransmission';
import { cameraTransmissionText, validCameraTransmission } from '../../src/shared/cameraTransmission';
import { validCameraControlSnapshot, type CameraControlSnapshot } from '../../src/shared/cameraControl';
import { CameraRemoteBridge } from '../../src/client/lib/cameraRemoteBridge';
import { createVideoFeedClock, createVideoPublisher } from '../../src/client/media/videoPublisher';
import { videoProfile } from '../../src/shared/media';
import { CONFIG_DEFAULTS } from '../../src/shared/config';
import type { Mesh } from '../../src/client/media/mesh';
import { TrainingFrames } from '../../src/client/vision/trainingFrames';

let now = 0;
function source() {
  const counter = new CameraTransmission(() => now, () => 1_000_000 + now);
  counter.setConnected(true); counter.setCamera('rear-camera');
  return counter;
}
const state: CameraControlSnapshot = { cameraLabel: 'Rear', cameraDeviceId: 'rear', cameraActive: true,
  cameraResolution: '960×960', cameras: [{ deviceId: 'rear', label: 'Rear' }],
  settings: { model: 's_960', digitalZoom: 1, hardwareZoom: 1, lens: 0, boardThreshold: .5, tipThreshold: .5, periodicBoardChecks: false, boardMask: true },
  capabilities: { hardwareZoom: null, digitalZoomMax: 4 }, calibration: null };
beforeEach(() => { now = 0; vi.useFakeTimers(); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('camera-sourced transmission window', () => {
  it('uses transmitted pictures rather than configured FPS, keeps one shared sample, and expires idle traffic', () => {
    const counter = source();
    counter.record('preview', 380_000, 960, 960);
    now = 1000;
    const sample = counter.sample();
    expect(sample).toMatchObject({ mode: 'live', fps: 1, bytesPerSecond: 380_000, width: 960, height: 960 });
    expect(counter.getSnapshot()).toBe(sample);
    expect(cameraTransmissionText(sample)).toBe('Live · 960 × 960 · 1 FPS · 0,38 MB/s');
    // A snapshot can be copied to the private owner without resampling on that device.
    const received = JSON.parse(JSON.stringify(sample));
    expect(cameraTransmissionText(received)).toBe(cameraTransmissionText(sample));
    expect(validCameraControlSnapshot({ ...state, transmission: received })).toBe(true);
    now = 3001;
    expect(counter.sample()).toMatchObject({ mode: 'idle', fps: null, bytesPerSecond: 0 });
    expect(cameraTransmissionText(counter.getSnapshot())).toBe('Verbunden · kein Livestream');
  });

  it('pads a subsecond post-reset sample instead of inventing a high FPS burst', () => {
    const counter = source(); counter.record('video', 50_000, 720, 720); now = .1;
    expect(counter.sample()).toMatchObject({ fps: 1, bytesPerSecond: 50_000, windowMs: 1000 });
    expect(validCameraTransmission(counter.getSnapshot())).toBe(true);
  });

  it('shows hit photos and frozen calibration uploads without a misleading video FPS', () => {
    const counter = source(); counter.record('stills', 100_000, 224, 224); now = 1000;
    expect(cameraTransmissionText(counter.sample())).toBe('Nur Trefferfotos · 0,10 MB/s');
    counter.record('calibration', 500_000, 1280, 1280); now = 2000;
    expect(counter.sample()).toMatchObject({ mode: 'calibration', fps: null, bytesPerSecond: 300_000 });
    expect(cameraTransmissionText(counter.getSnapshot())).toBe('Kalibrierungsbild · 0,30 MB/s');
  });

  it('counts public video FPS once while also counting private preview and photo payloads in the rate', () => {
    const counter = source();
    counter.record('preview', 100_000, 960, 960);
    counter.record('video', 50_000, 720, 720);
    counter.record('video', 50_000, 720, 720);
    counter.record('stills', 10_000, 224, 224); now = 1000;
    expect(counter.sample()).toMatchObject({ fps: 2, bytesPerSecond: 210_000, width: 720, height: 720 });
  });

  it('resets for a changed physical camera and refuses delayed old-camera uploads and disconnected sends', () => {
    const counter = source(); const oldCamera = counter.getEpoch();
    counter.record('video', 100, 720, 720); counter.setCamera('front-camera');
    counter.record('stills', 1000, 224, 224, oldCamera); now = 1000;
    expect(counter.sample()).toMatchObject({ mode: 'idle', bytesPerSecond: 0 });
    counter.record('preview', 100, 960, 960); counter.setConnected(false);
    counter.record('stills', 500, 224, 224);
    expect(cameraTransmissionText(counter.sample())).toBe('Nicht verbunden');
    expect(counter.getSnapshot().bytesPerSecond).toBe(0);
  });

  it('bounds device telemetry before an owner UI can format it', () => {
    const counter = source(); now = 1000; const sample = counter.sample();
    expect(validCameraTransmission(sample)).toBe(true);
    for (const patch of [{ bytesPerSecond: Infinity }, { fps: 25 }, { mode: 'malicious' }, { windowMs: 1e9 }, { width: '960' }]) {
      expect(validCameraControlSnapshot({ ...state, transmission: { ...sample, ...patch } })).toBe(false);
    }
  });
});

describe('actual transport instrumentation', () => {
  it('counts one accepted encoded image for FPS, payload bytes per successful recipient and no refused packets', () => {
    const counter = source(); let output!: VideoEncoderInit['output'];
    vi.stubGlobal('VideoEncoder', class {
      state = 'configured'; encodeQueueSize = 0;
      constructor(init: VideoEncoderInit) { output = init.output; }
      configure() {} encode() {} close() { this.state = 'closed'; }
    });
    const send = vi.fn((_packet: ArrayBuffer) => true);
    const refused = vi.fn(() => false);
    const links = [send, send, refused].map((sendMedia, index) => ({ peerId: String(index), ready: true, maxMessageBytes: 65536, bufferedAmount: 0, sendMedia }));
    const publisher = createVideoPublisher({ mesh: { viewers: () => links } as unknown as Mesh,
      profile: videoProfile(CONFIG_DEFAULTS.media.video), feedId: '12345678-1234-4123-8123-123456789abc',
      audience: () => ['owner'], accepted: () => new Set(['0', '1', '2']), clock: createVideoFeedClock(), transmission: counter,
      source: { element: () => null, grab: () => ({ frame: { close() {} } as unknown as VideoFrame, restingGeometry: null }) } });
    vi.advanceTimersToNextTimer();
    const chunk = { type: 'key', byteLength: 4, timestamp: 0, copyTo: (target: Uint8Array) => target.set([1, 2, 3, 4]) } as unknown as EncodedVideoChunk;
    output(chunk, {});
    now = 1000;
    expect(counter.sample()).toMatchObject({ fps: 1, bytesPerSecond: 2 * send.mock.calls[0][0].byteLength });
    send.mockReturnValue(false); output(chunk, {}); now = 2000;
    expect(counter.sample()).toMatchObject({ fps: .5, bytesPerSecond: send.mock.calls[0][0].byteLength });
    // A chunk queued by the encoder before a physical-camera switch must not enter the new sample.
    vi.advanceTimersToNextTimer();
    counter.setCamera('new-physical-camera'); send.mockReturnValue(true); output(chunk, {}); now = 3000;
    expect(counter.sample()).toMatchObject({ mode: 'idle', bytesPerSecond: 0 });
    publisher.stop();
  });

  it('counts the bounded legacy private JPEG only after socket acceptance', async () => {
    const counter = source(), bridge = new CameraRemoteBridge(counter);
    bridge.register(async () => bridge.preparePreview({ ...state, previewFrame: { image: 'data:image/jpeg;base64,YQ==', capturedAt: 1 } }, 25, 192, 192, false), null);
    const send = vi.fn(() => false);
    bridge.receive({ type: 'camera_control_request', requestId: 'refused', action: { kind: 'preview' } }, send);
    await vi.advanceTimersByTimeAsync(0); now = 1000;
    expect(counter.sample().bytesPerSecond).toBe(0);
    send.mockReturnValue(true);
    bridge.receive({ type: 'camera_control_request', requestId: 'accepted', action: { kind: 'preview' } }, send);
    await vi.advanceTimersByTimeAsync(0); now = 2000;
    expect(counter.sample()).toMatchObject({ mode: 'live', fps: .5, bytesPerSecond: 12.5 });
  });

  it('counts successful training PNG uploads but not failed HTTP attempts or a prior camera frame', async () => {
    const counter = source(); const png = new Blob(['photograph'], { type: 'image/png' });
    const canvas = { width: 0, height: 0, getContext: () => ({ drawImage() {} }), toBlob: (callback: BlobCallback) => callback(png) };
    vi.stubGlobal('document', { createElement: () => canvas });
    const post = vi.fn().mockResolvedValue({ ok: true, status: 204 }); vi.stubGlobal('fetch', post);
    const frames = new TrainingFrames(counter); frames.setContext('game');
    const frame = frames.freeze({ videoWidth: 1920, videoHeight: 1080 } as HTMLVideoElement, 960)!;
    const id = frames.remember(frame, { homography: [1, 0, 0, 0, 1, 0, 0, 0, 1], lensCalibration: 0, modelKey: 's_960', modelSize: 960 }, [[.5, .5]])!;
    await frames.upload(id, 0, 'success'); now = 1000;
    expect(counter.sample()).toMatchObject({ mode: 'stills', fps: null, bytesPerSecond: png.size });
    post.mockResolvedValue({ ok: false, status: 500 }); await frames.upload(id, 0, 'failure'); now = 2000;
    expect(counter.sample().bytesPerSecond).toBe(png.size / 2);
    counter.setCamera('other'); post.mockResolvedValue({ ok: true, status: 204 });
    await frames.upload(id, 0, 'prior-camera'); now = 3000;
    expect(counter.sample().mode).toBe('idle');
    await vi.advanceTimersByTimeAsync(46_000);
  });
});

it('uses native frame deltas rather than the statistics polling cadence and does not add a second encoder cadence',()=>{
 let now=0;const counter=new CameraTransmission(()=>now,()=>1000+now);counter.setConnected(true);counter.setCamera('native');
 now=1000;counter.recordNativeVideo(300000,25,960,960);
 for(let i=0;i<25;i++)counter.record('video',1000,960,960);
 const sample=counter.sample();expect(sample.fps).toBe(25);expect(sample.bytesPerSecond).toBe(325000);
 now=2000;counter.recordNativeVideo(100,0,960,960);expect(counter.sample().fps).toBe(12.5);
 const epoch=counter.getEpoch();counter.setCamera('other');counter.recordNativeVideo(300000,25,960,960,epoch);expect(counter.sample().mode).toBe('idle');
});
