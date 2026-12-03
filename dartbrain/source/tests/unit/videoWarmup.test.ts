import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createVisionRuntime } from '../../src/client/vision/visionRuntime';
import { captureCrop, type Capture } from '../../src/client/vision/stillCapture';
import { stillSize } from '../../src/client/lib/appConfig';
import { STILL } from '../../src/shared/media';

const mocks = vi.hoisted(() => ({
  camera: {
    active: false,
    start: vi.fn(), stop: vi.fn(), storedZoom: vi.fn(() => 2), applyZoom: vi.fn(async () => 2),
  },
  arm: vi.fn(), disarm: vi.fn(), reset: vi.fn(), dispose: vi.fn(async () => {}),
  loadModel: vi.fn(),
  createBackgroundModel: vi.fn(),
  processPredictions: vi.fn(),
}));
vi.mock('../../src/client/vision/camera', () => ({
  createCamera: () => mocks.camera, listCameras: vi.fn(), preferredCamera: vi.fn(), waitForFreshCameraFrame: vi.fn(async () => {}),
}));
vi.mock('../../src/client/vision/model', () => ({ loadModel: mocks.loadModel, unloadModel: vi.fn() }));
vi.mock('../../src/client/vision/backgroundModel', () => ({ createBackgroundModel: mocks.createBackgroundModel }));
vi.mock('../../src/client/vision/motion', () => ({ createMotionDetector: () => ({ arm: mocks.arm, disarm: mocks.disarm, reset: mocks.reset, dispose: mocks.dispose }) }));
vi.mock('../../src/client/vision/postprocess', () => ({ postprocess: () => [[]] }));
vi.mock('../../src/client/vision/predictionPipeline', async (original) => ({
  ...await original<typeof import('../../src/client/vision/predictionPipeline')>(),
  processPredictions: mocks.processPredictions,
}));
vi.mock('../../src/client/vision/stillCapture', async (original) => ({
  ...await original<typeof import('../../src/client/vision/stillCapture')>(), captureCrop: vi.fn(),
}));

const capture = vi.mocked(captureCrop);
const result: Capture = { blob: new Blob(['jpeg']), timing: { drawMs: 1, encodeMs: 2 } };
const boardFit = { homography: [[1e6, 0, 0], [0, 1e6, 0], [0, 0, 1]], geometrySource: 'frame', emptyBoardVerified: true, tips: [] };
function expectCenteredStill(still: Capture | null) {
  expect(still?.blob).toBe(result.blob);
  expect(still?.timing).toEqual(result.timing);
  expect(still?.imageTip).toEqual([0.5, 0.5]);
}
function deferred() {
  let resolve!: (result: Capture | null) => void;
  const promise = new Promise<Capture | null>((done) => { resolve = done; });
  return { promise, resolve };
}
function harness(backgroundInference = false) {
  const video = { videoWidth: 1280, videoHeight: 720 } as HTMLVideoElement;
  const onTips = vi.fn();
  const onFrame = vi.fn();
  return { video, onTips, onFrame, runtime: createVisionRuntime({ video, onTips, onFrame, backgroundInference }) };
}

beforeEach(() => {
  vi.clearAllMocks();
  capture.mockReset().mockResolvedValue(result);
  mocks.camera.active = false;
  mocks.camera.start.mockImplementation(async () => {
    mocks.camera.active = true;
    return { label: 'camera', settings: { width: 1280, height: 720 } };
  });
  mocks.camera.stop.mockImplementation(() => { mocks.camera.active = false; });
  mocks.loadModel.mockResolvedValue({ run: async () => ({ outputs: [[], []], preprocessMode: 'test' }) });
  mocks.processPredictions.mockReset().mockReturnValue(boardFit);
});

describe('camera still warm-up', () => {
  it('disposes the motion detector only on final runtime unload', async () => {
    const { runtime } = harness();
    await runtime.start('camera');
    await runtime.stop();
    expect(mocks.dispose).not.toHaveBeenCalled();
    await runtime.start('camera');
    await runtime.unload();
    expect(mocks.dispose).toHaveBeenCalledOnce();
  });
  it('can report a tip from a verified fit but waits for a new fit to report an empty board', async () => {
    const { runtime, onTips } = harness();
    const tip = { x: 500000, y: 440000, confidence: 0.95 };
    await runtime.start('camera');
    mocks.processPredictions.mockReturnValueOnce({ ...boardFit, geometrySource: 'verified-cache', tips: [tip] });
    await runtime.infer();
    expect(onTips).toHaveBeenLastCalledWith([tip], undefined, undefined);

    onTips.mockClear();
    mocks.processPredictions.mockReturnValueOnce({ ...boardFit, geometrySource: 'verified-cache' });
    await runtime.infer();
    expect(onTips).not.toHaveBeenCalled();

    await runtime.infer();
    expect(onTips).toHaveBeenLastCalledWith([], undefined, undefined);
    await runtime.stop();
  });
  it('releases a submitted board after two verified empty frames despite using the cached fit', async () => {
    const { runtime, onTips } = harness();
    await runtime.start('camera');
    runtime.setAwaitingBoardClear(true);
    onTips.mockClear();
    const verified = { ...boardFit, geometrySource: 'verified-cache' };
    mocks.processPredictions
      .mockReturnValueOnce(verified)
      .mockReturnValueOnce({ ...verified, emptyBoardVerified: false })
      .mockReturnValue(verified);

    await runtime.infer();
    await runtime.infer();
    await runtime.infer();
    expect(onTips).not.toHaveBeenCalled();
    await runtime.infer();
    expect(onTips).toHaveBeenCalledExactlyOnceWith([], undefined, undefined);
    await runtime.stop();
  });
  it('requires a separate agreeing video frame before publishing darts from a weaker board fit', async () => {
    const { runtime, video, onTips, onFrame } = harness();
    await runtime.start('camera');
    const tip = { x: 500000, y: 440000, confidence: 0.95 };
    mocks.processPredictions.mockReturnValue({ ...boardFit, geometrySource: 'supported-frame', tips: [tip] });
    video.currentTime = 1;
    await runtime.infer();
    await runtime.infer();
    expect(runtime.located).toBe(false);
    expect(onFrame).toHaveBeenLastCalledWith(expect.objectContaining({ result: null }));
    expect(onTips).not.toHaveBeenCalled();
    video.currentTime = 2;
    await runtime.infer();
    expect(runtime.located).toBe(true);
    expect(onTips).toHaveBeenCalledExactlyOnceWith([tip], undefined, undefined);
    await runtime.stop();
  });
  it('revokes an earlier empty report when fresh tips reappear while waiting for the other camera', async () => {
    const {runtime,onTips}=harness();await runtime.start('camera');runtime.setAwaitingBoardClear(true);
    await runtime.infer();await runtime.infer();
    expect(onTips).toHaveBeenLastCalledWith([],undefined,undefined);
    const tip={x:500000,y:440000,confidence:.95};
    mocks.processPredictions.mockReturnValueOnce({...boardFit,emptyBoardVerified:false,tips:[tip]});
    await runtime.infer();
    expect(onTips).toHaveBeenLastCalledWith([tip],undefined,undefined);
    await runtime.stop();
  });
  it('starts the preview before the background model and cancels a pending load on exit', async () => {
    let cancelLoad!: (error: Error) => void;
    const ready = new Promise<never>((_, reject) => { cancelLoad = reject; });
    const close = vi.fn(() => cancelLoad(new Error('worker closed')));
    mocks.createBackgroundModel.mockReturnValueOnce({ ready, failed: false, close });
    const { runtime, onFrame } = harness(true);

    await runtime.start('camera');
    expect(mocks.camera.active).toBe(true);
    expect(mocks.createBackgroundModel).not.toHaveBeenCalled();
    expect(mocks.loadModel).not.toHaveBeenCalled();

    const inference = runtime.infer();
    expect(mocks.createBackgroundModel).toHaveBeenCalledExactlyOnceWith('/models/s_960.tflite');
    await runtime.unload();
    await expect(inference).resolves.toEqual([]);
    expect(close).toHaveBeenCalledOnce();
    expect(onFrame).not.toHaveBeenCalled();
    expect(mocks.camera.active).toBe(false);
  });

  it('changes the background model without reopening the active camera', async () => {
    const run = vi.fn(async () => ({ outputs: [[], []], preprocessMode: 'cpu' }));
    mocks.createBackgroundModel.mockReturnValueOnce({ ready: Promise.resolve({ run }), failed: false, close: vi.fn() });
    const { runtime } = harness(true);

    await runtime.start('camera');
    await runtime.setModel('s_1280');
    await vi.waitFor(() => expect(run).toHaveBeenCalled());
    expect(mocks.createBackgroundModel).toHaveBeenCalledExactlyOnceWith('/models/s_1280.tflite');
    expect(mocks.camera.start).toHaveBeenCalledExactlyOnceWith('camera', 960);
    expect(mocks.camera.stop).not.toHaveBeenCalled();
    expect(runtime.camera.active).toBe(true);
    await runtime.unload();
  });

  it('uses the real capture settings once per session, after zoom and before scanning', async () => {
    const h = harness();
    await h.runtime.start('camera');
    expect(capture).toHaveBeenCalledExactlyOnceWith(h.video, { x: 280, y: 0, size: 720 }, stillSize(), STILL.mime, STILL.quality);
    expect(mocks.camera.applyZoom.mock.invocationCallOrder[0]).toBeLessThan(capture.mock.invocationCallOrder[0]);
    expect(capture.mock.invocationCallOrder[0]).toBeLessThan(mocks.arm.mock.invocationCallOrder[0]);
    expect(h.onTips).not.toHaveBeenCalled();
    expect(h.onFrame).not.toHaveBeenCalled();
    expect(h.runtime.located).toBe(false);
    h.runtime.directVideo(null, 0, 0);
    expect(capture).toHaveBeenCalledTimes(1);
    await h.runtime.stop();
    await h.runtime.start('camera');
    expect(capture).toHaveBeenCalledTimes(2);
    await h.runtime.stop();
  });

  it('queues a real still behind warm-up, preserving its requested crop', async () => {
    const warm = deferred();
    capture.mockReturnValueOnce(warm.promise);
    const h = harness();
    const starting = h.runtime.start('camera');
    await vi.waitFor(() => expect(capture).toHaveBeenCalledTimes(1));
    expect(mocks.arm).not.toHaveBeenCalled();
    await h.runtime.infer();
    const photo = h.runtime.captureStill({ cx: 0.5, cy: 0.5, size: 0.2 });
    await Promise.resolve();
    expect(capture).toHaveBeenCalledTimes(1);
    warm.resolve(result);
    await starting;
    expectCenteredStill(await photo);
    expect(capture).toHaveBeenCalledTimes(2);
    expect(capture.mock.calls[1][1].size).toBeLessThan(720);
    expect(mocks.arm).toHaveBeenCalledTimes(1);
    await h.runtime.stop();
  });

  it('tolerates warm-up failure and allows subsequent real captures', async () => {
    capture.mockRejectedValueOnce(new Error('no frame yet'));
    const h = harness();
    await expect(h.runtime.start('camera')).resolves.toMatchObject({ label: 'camera' });
    expect(mocks.arm).toHaveBeenCalledTimes(1);
    await h.runtime.infer();
    expectCenteredStill(await h.runtime.captureStill({ cx: 0.5, cy: 0.5, size: 0.2 }));
    await h.runtime.stop();
  });

  it('does not arm or capture a queued request after the camera stops', async () => {
    const warm = deferred();
    capture.mockReturnValueOnce(warm.promise);
    const h = harness();
    const starting = h.runtime.start('camera');
    await vi.waitFor(() => expect(capture).toHaveBeenCalledTimes(1));
    await h.runtime.infer();
    const photo = h.runtime.captureStill({ cx: 0.5, cy: 0.5, size: 0.2 });
    await h.runtime.stop();
    warm.resolve(result);
    await starting;
    expect(await photo).toBeNull();
    expect(mocks.arm).not.toHaveBeenCalled();
    expect(capture).toHaveBeenCalledTimes(1);
    expect(h.runtime.cameraResolution).toBeNull();
  });

  it('waits for an inference already running before giving up on a board it has not found', async () => {
    let finish!: () => void;
    const gate = new Promise<void>((done) => { finish = done; });
    mocks.loadModel.mockResolvedValue({
      run: async () => { await gate; return { outputs: [[], []], preprocessMode: 'test' }; },
    });
    const h = harness();
    await h.runtime.start('camera');
    // The priming inference a restarted camera runs straight away, and a request that beats it.
    const inference = h.runtime.infer();
    const photo = h.runtime.captureStill({ cx: 0.5, cy: 0.5, size: 0.2 });
    await Promise.resolve();
    expect(capture).toHaveBeenCalledTimes(1); // the warm-up only
    finish();
    await inference;
    expectCenteredStill(await photo);
    expect(capture).toHaveBeenCalledTimes(2);
    await h.runtime.stop();
  });

  it('neither waits for nor learns from an inference of the camera session before', async () => {
    let finish!: () => void;
    const gate = new Promise<void>((done) => { finish = done; });
    mocks.loadModel.mockResolvedValue({
      run: async () => { await gate; return { outputs: [[], []], preprocessMode: 'test' }; },
    });
    const h = harness();
    await h.runtime.start('old');
    const inference = h.runtime.infer(); // still reading the old camera
    await h.runtime.stop();
    await h.runtime.start('new');
    // Asked of the new camera, which has not looked yet: nothing of its own to wait for.
    expect(await h.runtime.captureStill({ cx: 0.5, cy: 0.5, size: 0.2 })).toBeNull();
    finish();
    await inference;
    // And the old frame's answer is not taken for the new camera's.
    expect(h.runtime.located).toBe(false);
    expect(h.onTips).not.toHaveBeenCalled();
    await h.runtime.stop();
  });

  it('finishes an old interpreter read before replacing it for another model', async () => {
    const gate = deferred();
    const events: string[] = [];
    let reading = false;
    mocks.loadModel.mockImplementation(async (url: string) => {
      events.push(url);
      return { run: async () => {
        reading = true;
        await gate.promise;
        events.push('read finished');
        return { outputs: [[], []], preprocessMode: 'test' };
      } };
    });
    const { runtime } = harness();
    await runtime.start('usb');
    const read = runtime.infer();
    await vi.waitFor(() => expect(reading).toBe(true));
    await runtime.stop();
    runtime.setModel('s_1280');
    const restart = runtime.start('usb');
    gate.resolve(null);
    await Promise.all([read, restart]);
    expect(events).toEqual(['/models/s_960.tflite', 'read finished', '/models/s_1280.tflite']);
    await runtime.stop();
  });

  it('forgets where the board was when it switches camera without stopping', async () => {
    const h = harness();
    await h.runtime.start('old');
    await h.runtime.infer();
    expect(h.runtime.located).toBe(true);
    await h.runtime.start('new');
    expect(h.runtime.located).toBe(false);
    await h.runtime.stop();
  });

  it('gives up at once on a board it has not found when nothing is looking for it', async () => {
    const h = harness();
    await h.runtime.start('camera');
    expect(await h.runtime.captureStill({ cx: 0.5, cy: 0.5, size: 0.2 })).toBeNull();
    expect(capture).toHaveBeenCalledTimes(1);
    await h.runtime.stop();
  });

  it('serializes warm-ups across a restart and arms only the new session', async () => {
    const first = deferred();
    const second = deferred();
    capture.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const h = harness();
    const oldStart = h.runtime.start('old');
    await vi.waitFor(() => expect(capture).toHaveBeenCalledTimes(1));
    await h.runtime.stop();
    const newStart = h.runtime.start('new');
    await vi.waitFor(() => expect(mocks.camera.start).toHaveBeenCalledTimes(2));
    expect(capture).toHaveBeenCalledTimes(1);
    first.resolve(result);
    await oldStart;
    await vi.waitFor(() => expect(capture).toHaveBeenCalledTimes(2));
    expect(mocks.arm).not.toHaveBeenCalled();
    second.resolve(result);
    await newStart;
    expect(mocks.arm).toHaveBeenCalledTimes(1);
    await h.runtime.stop();
  });
});
