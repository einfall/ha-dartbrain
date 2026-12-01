// Which camera a phone opens when nobody has told it.
//
// Pure decision logic sitting in front of `getUserMedia`, so it is worth pinning here rather than
// discovering on a mount: getting it wrong means a phone on a wall filming the room instead of the
// board, and the person who set it up is not standing next to it any more.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { buildCameraConstraints, createCamera, listCameras, maximumCameraShortSide, preferredCamera } from '../../src/client/vision/camera';

const SETTINGS_KEY = 'dartbrain_scorer_settings';
const store = new Map<string, string>();

beforeEach(() => {
  store.clear();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  } as Storage;
});

const remember = (camera: string) => store.set(SETTINGS_KEY, JSON.stringify({ camera }));
const choose = (...labels: string[]) =>
  preferredCamera(labels.map((label, i) => ({ deviceId: `device-${i}`, label })))?.label ?? null;

describe('choosing a camera with nothing stored', () => {
  it('has nothing to offer when the browser lists no cameras', () => {
    expect(choose()).toBe(null);
  });

  it('takes the only one there is, whatever it is called', () => {
    expect(choose('FaceTime HD Camera')).toBe('FaceTime HD Camera');
  });

  it('prefers the back camera, which is the one a phone on a mount points at the board', () => {
    // The browser tends to enumerate the selfie camera first, so "the first one" is usually wrong.
    expect(choose('Front Camera', 'Back Camera')).toBe('Back Camera');
    expect(choose('camera2 1, facing front', 'camera2 0, facing back')).toBe('camera2 0, facing back');
    expect(choose('Integrated Webcam', 'Rear Camera')).toBe('Rear Camera');
  });

  it('does not guess between two rear lenses', () => {
    // A handset reporting a wide and an ultra-wide rear camera is asking a question this cannot
    // answer. Falling back to the first leaves it visibly wrong, which is what sends somebody to
    // the picker; picking one at random would be wrong in a way nobody would notice.
    expect(choose('Front Camera', 'Back Dual Wide Camera', 'Back Ultra Wide Camera')).toBe('Front Camera');
  });

  it('does not read "back" out of the middle of a word', () => {
    expect(choose('Playback Capture Device', 'Front Camera')).toBe('Playback Capture Device');
  });
});

describe('choosing a camera with one stored', () => {
  it('opens the one this device was set up with', () => {
    remember('Back Camera');
    expect(choose('Front Camera', 'Back Camera')).toBe('Back Camera');
  });

  it('outranks the back-camera guess, since somebody chose it on purpose', () => {
    remember('Front Camera');
    expect(choose('Front Camera', 'Back Camera')).toBe('Front Camera');
  });

  it('falls back rather than failing when the stored camera is not plugged in', () => {
    remember('Some camera that went away');
    expect(choose('Front Camera', 'Back Camera')).toBe('Back Camera');
  });
});

describe('camera capture constraints', () => {
  it('prefers a square stream without requiring unsupported hardware to provide one', () => {
    const constraints = buildCameraConstraints(960);
    expect(constraints.audio).toBe(false);
    expect(constraints.video).toMatchObject({
      width: { ideal: 960 },
      height: { ideal: 960 },
      aspectRatio: { ideal: 1 },
      resizeMode: 'crop-and-scale',
    });
  });

  it('uses the maximum shorter camera dimension as the useful square resolution', () => {
    const capabilities = {
      width: { min: 320, max: 1280 },
      height: { min: 240, max: 720 },
    } as MediaTrackCapabilities;
    expect(maximumCameraShortSide(capabilities)).toBe(720);
    expect(maximumCameraShortSide({})).toBeNull();
  });
});

describe('local camera lifetime', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  function fakeStream(label: string) {
    const track = { label, stop: vi.fn(), getSettings: () => ({ deviceId: label }) };
    return { track, stream: { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream };
  }

  function deferredStream() {
    let grant!: (stream: MediaStream) => void;
    const promise = new Promise<MediaStream>(resolve => { grant = resolve; });
    return { grant, promise };
  }

  it('enumerates labelled cameras while permission is active and releases the probe on failure', async () => {
    const { stream, track } = fakeStream('USB');
    vi.stubGlobal('navigator', { mediaDevices: {
      getUserMedia: async () => stream,
      enumerateDevices: async () => {
        expect(track.stop).not.toHaveBeenCalled();
        throw new Error('Unavailable device list');
      },
    } });
    await expect(listCameras()).rejects.toThrow('Unavailable device list');
    expect(track.stop).toHaveBeenCalledOnce();
  });

  it('discards a pending permission grant after the display closes', async () => {
    const { stream, track } = fakeStream('USB');
    const pending = deferredStream();
    const enumerateDevices = vi.fn();
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => pending.promise, enumerateDevices } });
    const controller = new AbortController();
    const devices = listCameras(controller.signal);
    controller.abort();
    pending.grant(stream);
    await expect(devices).rejects.toThrow('Camera discovery cancelled');
    expect(track.stop).toHaveBeenCalledOnce();
    expect(enumerateDevices).not.toHaveBeenCalled();
  });

  it('releases a late camera without overwriting or stopping a replacement stream', async () => {
    const old = fakeStream('old'), replacement = fakeStream('USB');
    const pending = deferredStream();
    vi.stubGlobal('navigator', { mediaDevices: {
      getUserMedia: vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValueOnce(replacement.stream),
    } });
    const video = { srcObject: null, play: async () => {}, videoWidth: 960, videoHeight: 960, readyState: 2 } as unknown as HTMLVideoElement;
    const camera = createCamera({ video });
    const first = camera.start('old', 960);
    camera.stop();
    await camera.start('USB', 960);
    pending.grant(old.stream);
    await expect(first).rejects.toThrow('Camera startup cancelled');
    expect(video.srcObject).toBe(replacement.stream);
    expect(old.track.stop).toHaveBeenCalledOnce();
    expect(replacement.track.stop).not.toHaveBeenCalled();
    expect(camera.label).toBe('USB');
  });

  it('releases the stream if play stays pending and metadata never becomes a frame', async () => {
    vi.useFakeTimers();
    const { stream, track } = fakeStream('USB');
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => stream } });
    const video = Object.assign(new EventTarget(), {
      srcObject: null, play: () => new Promise<void>(() => {}), videoWidth: 1280, videoHeight: 720, readyState: 1,
    }) as unknown as HTMLVideoElement;
    const camera = createCamera({ video });
    const startup = expect(camera.start('USB', 960)).rejects.toThrow('sent no picture');
    await vi.advanceTimersByTimeAsync(5000);
    await startup;
    expect(track.stop).toHaveBeenCalledOnce();
    expect(video.srcObject).toBeNull();
    expect(camera.active).toBe(false);
  });

  it('times out a pending camera request and closes a late grant', async () => {
    vi.useFakeTimers();
    const { stream, track } = fakeStream('USB');
    const pending = deferredStream();
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => pending.promise } });
    const video = { srcObject: null } as HTMLVideoElement;
    const camera = createCamera({ video });
    const startup = expect(camera.start('USB', 960)).rejects.toThrow('did not respond');
    await vi.advanceTimersByTimeAsync(12000);
    await startup;
    pending.grant(stream);
    await Promise.resolve();
    expect(track.stop).toHaveBeenCalledOnce();
    expect(camera.active).toBe(false);
  });
});
