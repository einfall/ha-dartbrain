import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CameraControlAction, CameraControlSnapshot } from '../../src/shared/cameraControl';
import type { CameraRemoteBridge } from '../../src/client/lib/cameraRemoteBridge';
import { useRemoteCameraRuntime } from '../../src/client/hooks/useRemoteCameraRuntime';
import { getCenterSquareCrop } from '../../src/client/vision/frame';

const hooks = vi.hoisted(() => ({ cleanups: [] as Array<() => void> }));
vi.mock('react', () => ({
  useRef: (value: unknown) => ({ current: value }),
  useState: (value: unknown) => [value, vi.fn()],
  useEffect: (effect: () => (() => void) | undefined) => { const cleanup = effect(); if (cleanup) hooks.cleanups.push(cleanup); },
}));
vi.mock('../../src/client/vision/camera', () => ({ waitForFreshCameraFrame: vi.fn(async () => {}) }));
vi.mock('../../src/client/vision/lensGeometry', () => ({
  computeDistortionCorrectedSpider: () => ({ canCompute: true, rings: [], radials: [] }),
}));

class Canvas {
  width = 0;
  height = 0;
  pixels = 0;
  crop: number[] = [];
  getContext() {
    return { drawImage: (source: { pixels: number; crop?: number[] }, ...rectangle: number[]) => {
      this.pixels = source.pixels;
      this.crop = source.crop?.slice() ?? rectangle.slice();
    } };
  }
  toBlob(resolve: (blob: Blob) => void, type: string, quality: number) {
    resolve(new Blob([JSON.stringify({ width: this.width, height: this.height, pixels: this.pixels, crop: this.crop, quality })], { type }));
  }
}
const upload = vi.fn<typeof fetch>();
const token = '11111111-2222-4333-a444-555555555555';
beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() });
  vi.stubGlobal('document', { createElement: () => new Canvas() });
  vi.stubGlobal('fetch', upload);
  upload.mockReset().mockResolvedValue(new Response(null, { status: 204 }));
});
afterEach(() => { for (const cleanup of hooks.cleanups.splice(0)) cleanup(); vi.unstubAllGlobals(); });

function controls() {
  const video = { videoWidth: 1920, videoHeight: 1080, srcObject: {}, pixels: 1 };
  const input = new Canvas();
  const frameRef = { current: null as null | { keypoints: number[][] } };
  const runtime = {
    camera: { active: true, label: 'USB', settings: { deviceId: 'usb', zoom: 1 }, zoomRange: () => null, storedZoom: () => 1 },
    modelKey: 's_1280', inputSize: 1280, digitalZoom: 2, lensCalibration: 0, cameraResolution: '1920 × 1080',
    inferenceBusy: false,
    motion: { isArmed: () => true, arm: vi.fn(), disarm: vi.fn() },
    setLensCalibration: vi.fn(), setKeepInputFrame: vi.fn(), scanBoard: vi.fn(),
    infer: vi.fn(async () => {
      const crop = getCenterSquareCrop(video as unknown as HTMLVideoElement, runtime.digitalZoom);
      input.getContext().drawImage(video, crop.cropX, crop.cropY, crop.cropSize, crop.cropSize, 0, 0, runtime.inputSize, runtime.inputSize);
      frameRef.current = { keypoints: [[.5, .5, .9, 0]] };
    }),
    drawInputFrame: vi.fn((context: ReturnType<Canvas['getContext']>, size: number) => {
      context.drawImage(input, 0, 0, size, size); return true;
    }),
  };
  const vision = {
    runtimeRef: { current: runtime }, frameRef, cameras: [{ deviceId: 'usb', label: 'USB' }], cameraDeviceId: 'usb',
    // React's state is deliberately stale: the runtime source is the authority.
    cameraActive: false, videoElement: () => video, listCameras: vi.fn(async () => []), setLens: vi.fn(),
  };
  const bridge = { preview: true, register: vi.fn(), setControlPreview: vi.fn(), registerNativeSource: vi.fn() };
  useRemoteCameraRuntime(vision as unknown as Parameters<typeof useRemoteCameraRuntime>[0], bridge as unknown as CameraRemoteBridge);
  const handle = bridge.register.mock.calls[0][0] as (action: CameraControlAction, current: () => boolean, token?: string) => Promise<CameraControlSnapshot>;
  return { handle, bridge, vision, runtime, video, input };
}
const jpeg = async (index = -1) => JSON.parse(await (upload.mock.calls.at(index)![1]!.body as Blob).text());

it('takes a sharp model-resolution snapshot from the current inference crop, freezes it through edits, and captures only on request', async () => {
  const { handle, runtime, video } = controls();
  const frozen = await handle({ kind: 'calibration_begin' }, () => true, token);
  expect(frozen).toMatchObject({ cameraActive: true, calibration: { active: true }, previewFrame: { image: '/api/dartbrain/camera-preview/' + token } });
  expect(upload).toHaveBeenLastCalledWith('/api/dartbrain/camera-preview/' + token, expect.objectContaining({ method: 'POST', credentials: 'same-origin' }));
  expect(await jpeg()).toEqual({ width: 1280, height: 1280, pixels: 1, crop: [690, 270, 540, 540, 0, 0, 1280, 1280], quality: .92 });
  expect(runtime.motion.disarm).toHaveBeenCalledOnce();
  video.pixels = 2;
  await handle({ kind: 'read' }, () => true);
  await handle({ kind: 'calibration_preview', value: 12 }, () => true);
  expect(upload).toHaveBeenCalledOnce();
  expect(runtime.infer).toHaveBeenCalledOnce();
  // Even an older display asking for preview sees the immutable input, not a moving video.
  await handle({ kind: 'preview' }, () => true, token);
  expect((await jpeg()).pixels).toBe(1);
  await handle({ kind: 'calibration_capture' }, () => true, token);
  expect((await jpeg()).pixels).toBe(2);
  expect(runtime.infer).toHaveBeenCalledTimes(2);
  const finished = await handle({ kind: 'calibration_commit' }, () => true);
  expect(finished.calibration).toBeNull();
  expect(runtime.setKeepInputFrame).toHaveBeenLastCalledWith(false);
  expect(runtime.motion.arm).toHaveBeenCalledOnce();
  expect(runtime.scanBoard).toHaveBeenCalledExactlyOnceWith('after-calibration');
  video.pixels = 3;
  await handle({ kind: 'preview' }, () => true, token);
  expect(await jpeg()).toMatchObject({ width: 960, pixels: 3 });
});

it('returns current camera state after async upload rather than the old state captured before it', async () => {
  const { handle, runtime } = controls();
  upload.mockImplementationOnce(async () => {
    runtime.camera.label = 'USB current'; runtime.cameraResolution = '1280 × 720';
    return new Response(null, { status: 204 });
  });
  const result = await handle({ kind: 'preview' }, () => true, token);
  expect(result).toMatchObject({ cameraActive: true, cameraLabel: 'USB current', cameraResolution: '1280 × 720' });
  expect(result.previewError).toBeUndefined();
});

it('discards an in-flight image when its physical source changes and the next valid image clears that error', async () => {
  const { handle, video } = controls();
  upload.mockImplementationOnce(async () => { video.srcObject = {}; return new Response(null, { status: 204 }); });
  const old = await handle({ kind: 'preview' }, () => true, token);
  expect(old.previewFrame).toBeUndefined();
  expect(old.previewError).toMatch(/Kameraverbindung hat sich geändert/);
  const fresh = await handle({ kind: 'preview' }, () => true, token);
  expect(fresh.previewFrame).toBeDefined(); expect(fresh.previewError).toBeUndefined();
});

it('cancels the frozen edit if the physical optical zoom changes on the camera device', async () => {
  const { handle, runtime } = controls();
  await handle({ kind: 'calibration_begin' }, () => true, token);
  runtime.camera.settings.zoom = 2;
  const state = await handle({ kind: 'read' }, () => true);
  expect(state.calibration).toBeNull();
  expect(runtime.setKeepInputFrame).toHaveBeenLastCalledWith(false);
  // Never apply calibration or re-arm a different physical view implicitly.
  expect(runtime.setLensCalibration).not.toHaveBeenCalled();
  expect(runtime.motion.arm).not.toHaveBeenCalled();
});

it('discards an old view when digital zoom changes while the image is uploading', async () => {
  const { handle, runtime } = controls();
  upload.mockImplementationOnce(async () => { runtime.digitalZoom = 1; return new Response(null, { status: 204 }); });
  const old = await handle({ kind: 'preview' }, () => true, token);
  expect(old.previewFrame).toBeUndefined();
  expect(old.previewError).toMatch(/Kameraverbindung hat sich geändert/);
  const fresh = await handle({ kind: 'preview' }, () => true, token);
  expect(fresh.previewError).toBeUndefined();
  expect((await jpeg()).crop).toEqual([420, 0, 1080, 1080, 0, 0, 960, 960]);
});
