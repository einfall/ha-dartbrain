import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createVisionRuntime, type VisionRuntime } from '../../src/client/vision/visionRuntime';
import { captureCrop, type Capture } from '../../src/client/vision/stillCapture';
import { stillSize } from '../../src/client/lib/appConfig';
import type { Keypoint } from '../../src/shared/vision/types';
import { STILL } from '../../src/shared/media';

const mocks = vi.hoisted(() => ({
  camera: {
    active: false,
    start: vi.fn(), stop: vi.fn(), storedZoom: vi.fn(() => 2), applyZoom: vi.fn(async () => 2),
  },
  onBoardSample: undefined as ((settled: boolean) => void) | undefined,
  isArmed: vi.fn(() => false),
  arm: vi.fn(), disarm: vi.fn(), reset: vi.fn(), dispose: vi.fn(async () => {}),
  loadModel: vi.fn(),
  loadDartscribe: vi.fn(),
  createBackgroundModel: vi.fn(),
  processPredictions: vi.fn(),
  projectTipKeypoints: vi.fn(),
}));
vi.mock('../../src/client/vision/camera', () => ({
  createCamera: () => mocks.camera, listCameras: vi.fn(), preferredCamera: vi.fn(), waitForFreshCameraFrame: vi.fn(async () => {}),
}));
vi.mock('../../src/client/vision/dartscribe', () => ({ loadDartscribe: mocks.loadDartscribe }));
vi.mock('../../src/client/vision/model', () => ({ loadModel: mocks.loadModel, unloadModel: vi.fn() }));
vi.mock('../../src/client/vision/backgroundModel', () => ({ createBackgroundModel: mocks.createBackgroundModel }));
vi.mock('../../src/client/vision/motion', () => ({ createMotionDetector: (options: { onBoardSample: (settled: boolean) => void }) => { mocks.onBoardSample = options.onBoardSample; return { arm: mocks.arm, disarm: mocks.disarm, isArmed: mocks.isArmed, reset: mocks.reset, dispose: mocks.dispose }; } }));
vi.mock('../../src/client/vision/postprocess', () => ({ postprocess: () => [[]] }));
vi.mock('../../src/client/vision/predictionPipeline', async (original) => ({
  ...await original<typeof import('../../src/client/vision/predictionPipeline')>(),
  processPredictions: mocks.processPredictions,
  projectTipKeypoints: mocks.projectTipKeypoints,
}));
vi.mock('../../src/client/vision/stillCapture', async (original) => ({
  ...await original<typeof import('../../src/client/vision/stillCapture')>(), captureCrop: vi.fn(),
}));

const capture = vi.mocked(captureCrop);
const result: Capture = { blob: new Blob(['jpeg']), timing: { drawMs: 1, encodeMs: 2 } };
const boardFit = { homography: [[1e6, 0, 0], [0, 1e6, 0], [0, 0, 1]], geometrySource: 'frame',
  emptyBoardVerified: true, boardVisibleForEmptyCheck: true, tipKeypoints: 0, tips: [], imageTips: [[0.5, 0.44]] };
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
function harness(backgroundInference = false, recoverLostBoard = false) {
  const video = { videoWidth: 1280, videoHeight: 720, currentTime: 0 } as HTMLVideoElement;
  const onTips = vi.fn();
  const onFrame = vi.fn();
  return { video, onTips, onFrame, runtime: createVisionRuntime({ video, onTips, onFrame, backgroundInference, recoverLostBoard }) };
}

async function freshFrame(runtime: VisionRuntime, video: HTMLVideoElement) {
  video.currentTime++;
  await runtime.infer();
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.onBoardSample = undefined;
  mocks.isArmed.mockReturnValue(false);
  capture.mockReset().mockResolvedValue(result);
  mocks.camera.active = false;
  mocks.camera.start.mockImplementation(async () => {
    mocks.camera.active = true;
    return { label: 'camera', settings: { width: 1280, height: 720 } };
  });
  mocks.camera.stop.mockImplementation(() => { mocks.camera.active = false; });
  mocks.loadModel.mockResolvedValue({ run: async () => ({ outputs: [[], []], preprocessMode: 'test' }) });
  mocks.processPredictions.mockReset().mockReturnValue(boardFit);
  // These tests replace the geometry pipeline; keep its review projections consistent with the
  // same synthetic tip output instead of pretending an empty raw model batch contains a dart.
  mocks.projectTipKeypoints.mockReset().mockImplementation(() => ({
    tips: mocks.processPredictions.mock.results.at(-1)?.value?.tips ?? [], imageTips: [],
  }));
});

const recognized = (...tips: Array<{ x: number; y: number; confidence: number }>) =>
  tips.map(tip => ({ ...tip, recognition: { model: 's_960', confidence: tip.confidence } }));

describe('camera still warm-up', () => {
  it.each(['timeout', 'changed dimensions'] as const)('handles a confirmed hit when supplemental inference ends with %s', async (outcome) => {
    const { runtime, video, onTips } = harness();
    let finish!: (value: Keypoint[]) => void;
    const pending = new Promise<Keypoint[]>((resolve) => { finish = resolve; });
    const detect = vi.fn().mockResolvedValueOnce([]).mockReturnValueOnce(pending).mockResolvedValue([]);
    mocks.loadDartscribe.mockResolvedValue({ detect, release: vi.fn() });
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ drawImage: vi.fn() }) }) });
    try {
      await runtime.start('camera');
      runtime.setConfirmationFrames(1);
      runtime.setTipDetector('dartscribe');
      await vi.waitFor(() => expect(runtime.tipDetector.status).toBe('waiting-for-clear'));
      await freshFrame(runtime, video);
      await freshFrame(runtime, video);
      expect(runtime.tipDetector.status).toBe('ready');
      onTips.mockClear();

      const tip = { x: 500_000, y: 440_000, confidence: 0.95 };
      mocks.processPredictions.mockReturnValue({ ...boardFit, tips: [tip], tipKeypoints: 1, emptyBoardVerified: false });
      vi.useFakeTimers();
      const shot = freshFrame(runtime, video);
      await vi.advanceTimersByTimeAsync(0);
      expect(detect).toHaveBeenCalledTimes(2);
      expect(onTips).not.toHaveBeenCalled();

      if (outcome === 'timeout') {
        await vi.advanceTimersByTimeAsync(2_500);
        await shot;
        expect(onTips).toHaveBeenCalledExactlyOnceWith([{
          ...tip, recognition: { model: 's_960', confidence: 0.95, tipDetector: 'dartscribe', tipDetectorQueried: false },
        }], undefined, undefined);
        expect(runtime.inferenceBusy).toBe(false);
      } else {
        Object.defineProperty(video, 'videoWidth', { value: 1920 });
        finish([]);
        await shot;
        expect(onTips).not.toHaveBeenCalled();
        video.currentTime++;
        await runtime.infer();
        expect(onTips).toHaveBeenCalledOnce();
      }
    } finally { finish([]); await runtime.stop(); vi.useRealTimers(); vi.unstubAllGlobals(); }
  });

  it('disposes the motion detector only on final runtime unload', async () => {
    const { runtime } = harness();
    await runtime.start('camera');
    await runtime.stop();
    expect(mocks.dispose).not.toHaveBeenCalled();
    await runtime.start('camera');
    await runtime.unload();
    expect(mocks.dispose).toHaveBeenCalledOnce();
  });
  it('can report a tip from a verified fit but waits for fresh confirmed empty frames', async () => {
    const { runtime, video, onTips } = harness();
    runtime.setConfirmationFrames(1); // Exercise the explicitly supported legacy immediate mode.
    const tip = { x: 500000, y: 440000, confidence: 0.95 };
    await runtime.start('camera');
    mocks.processPredictions.mockReturnValueOnce({ ...boardFit, geometrySource: 'verified-cache', tips: [tip] });
    await freshFrame(runtime, video);
    expect(onTips).toHaveBeenLastCalledWith(recognized(tip), undefined, undefined);

    onTips.mockClear();
    mocks.processPredictions.mockReturnValueOnce({ ...boardFit, geometrySource: 'verified-cache' });
    await freshFrame(runtime, video);
    expect(onTips).not.toHaveBeenCalled();
    await freshFrame(runtime, video);
    expect(onTips).not.toHaveBeenCalled();
    await freshFrame(runtime, video);
    expect(onTips).toHaveBeenCalledExactlyOnceWith([], undefined, undefined);
    await runtime.stop();
  });
  it('releases a submitted board after two verified empty frames despite using the cached fit', async () => {
    const { runtime, video, onTips } = harness();
    await runtime.start('camera');
    runtime.setAwaitingBoardClear(true);
    onTips.mockClear();
    const verified = { ...boardFit, geometrySource: 'verified-cache' };
    mocks.processPredictions
      .mockReturnValueOnce(verified)
      .mockReturnValueOnce({ ...verified, emptyBoardVerified: false, boardVisibleForEmptyCheck: false })
      .mockReturnValue(verified);

    await freshFrame(runtime, video);
    await freshFrame(runtime, video);
    await freshFrame(runtime, video);
    expect(onTips).not.toHaveBeenCalled();
    await freshFrame(runtime, video);
    expect(onTips).toHaveBeenCalledExactlyOnceWith([], undefined, undefined);
    await runtime.stop();
  });
  it('confirms a weaker board fit and then requires the configured fresh tip observations', async () => {
    const { runtime, video, onTips, onFrame } = harness(false, true);
    await runtime.start('camera');
    const tip = { x: 500000, y: 440000, confidence: 0.95 };
    mocks.processPredictions.mockReturnValue({ ...boardFit, geometrySource: 'supported-frame', tips: [tip] });
    video.currentTime = 1;
    await runtime.infer();
    await runtime.infer(); // The same held picture cannot confirm the weaker fit.
    expect(runtime.located).toBe(false);
    expect(onFrame).toHaveBeenLastCalledWith(expect.objectContaining({ result: null }));
    expect(onTips).not.toHaveBeenCalled();
    video.currentTime = 2;
    await runtime.infer();
    expect(runtime.located).toBe(true);
    expect(onTips).not.toHaveBeenCalled(); // First usable tip observation, not two yet.
    video.currentTime = 3;
    await runtime.infer();
    expect(onTips).toHaveBeenCalledExactlyOnceWith(recognized(tip), undefined, undefined);
    await runtime.stop();
  });
  it('revokes an earlier empty report as soon as fresh tips reappear while waiting for the other camera', async () => {
    const {runtime,video,onTips}=harness();await runtime.start('camera');runtime.setAwaitingBoardClear(true);
    await freshFrame(runtime,video);await freshFrame(runtime,video);
    expect(onTips).toHaveBeenLastCalledWith([],undefined,undefined);
    const tip={x:500000,y:440000,confidence:.95};
    mocks.processPredictions.mockReturnValueOnce({...boardFit,emptyBoardVerified:false,tips:[tip]});
    await freshFrame(runtime,video);
    expect(onTips).toHaveBeenLastCalledWith([tip],undefined,undefined);
    await runtime.stop();
  });
  it('does not release a submitted board by reading the same held empty picture twice', async () => {
    const {runtime,video,onTips}=harness();await runtime.start('camera');runtime.setAwaitingBoardClear(true);
    await freshFrame(runtime,video);
    await runtime.infer();
    expect(onTips).not.toHaveBeenCalled();
    await freshFrame(runtime,video);
    expect(onTips).toHaveBeenCalledExactlyOnceWith([],undefined,undefined);
    await runtime.stop();
  });
  it('clears stale tips and the observed weak surround candidate without re-counting it', async () => {
    const { runtime, video, onTips } = harness();
    await runtime.start('camera');
    runtime.setConfirmationFrames(1);
    const previous = { x: 505_000, y: 675_000, confidence: 0.95 };
    const phantom = { x: 839_068, y: 823_227, confidence: 0.672 };
    const withTips = (...tips: typeof previous[]) => ({ ...boardFit, emptyBoardVerified: false, tips, tipKeypoints: tips.length });
    mocks.processPredictions.mockReturnValueOnce(withTips(previous, phantom));
    await freshFrame(runtime, video);
    expect(onTips).toHaveBeenLastCalledWith(recognized(previous, phantom), undefined, undefined);

    runtime.setAwaitingBoardClear(true);
    onTips.mockClear();
    const weakPrevious = { ...previous, confidence: 0.53 };
    mocks.projectTipKeypoints.mockReturnValueOnce({ tips: [weakPrevious], imageTips: [] });
    await freshFrame(runtime, video);
    expect(onTips).toHaveBeenCalledExactlyOnceWith([weakPrevious], undefined, undefined);
    onTips.mockClear();
    await freshFrame(runtime, video);
    expect(onTips).not.toHaveBeenCalled();
    mocks.projectTipKeypoints.mockReturnValueOnce({ tips: [{ ...phantom, confidence: 0.52 }], imageTips: [] });
    await freshFrame(runtime, video);
    expect(onTips).toHaveBeenCalledExactlyOnceWith([], undefined, undefined);

    runtime.setAwaitingBoardClear(false);
    onTips.mockClear();
    const realMiss = { ...phantom, x: 900_000, y: 640_000 };
    mocks.processPredictions.mockReturnValueOnce(withTips(phantom, realMiss));
    await freshFrame(runtime, video);
    expect(onTips).toHaveBeenCalledExactlyOnceWith(recognized(realMiss), undefined, undefined);
    await runtime.stop();
  });
  it('does not clear from unprojected tips or when a strong surround dart remains', async () => {
    const { runtime, video, onTips } = harness();
    await runtime.start('camera');
    runtime.setAwaitingBoardClear(true);
    mocks.processPredictions.mockReturnValue({ ...boardFit, emptyBoardVerified: false, tipKeypoints: 1 });
    await freshFrame(runtime, video);
    await freshFrame(runtime, video);
    expect(onTips).not.toHaveBeenCalled();
    const miss = { x: 839_068, y: 823_227, confidence: 0.95 };
    mocks.processPredictions.mockReturnValueOnce({ ...boardFit, emptyBoardVerified: false, tipKeypoints: 1, tips: [miss] });
    await freshFrame(runtime, video);
    expect(onTips).toHaveBeenCalledExactlyOnceWith([miss], undefined, undefined);
    await runtime.stop();
  });
  it('expires pending counts with periodic checks off while retaining already confirmed anchors', async () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(100);
    const {runtime,video,onTips}=harness();
    const first={x:500000,y:440000,confidence:.95};
    const second={x:600000,y:550000,confidence:.96};
    try {
      await runtime.start('camera');
      mocks.processPredictions.mockReturnValue({...boardFit,tips:[first]});
      await freshFrame(runtime,video);await freshFrame(runtime,video);
      onTips.mockClear();
      mocks.processPredictions.mockReturnValue({...boardFit,tips:[{...first,x:first.x+4000},second]});
      await freshFrame(runtime,video);
      expect(onTips).not.toHaveBeenCalled();
      clock.mockReturnValue(4000);
      mocks.onBoardSample?.(true); // Expiry must run before the disabled-periodic early return.
      await freshFrame(runtime,video);
      expect(onTips).not.toHaveBeenCalled();
      await freshFrame(runtime,video);
      expect(onTips).toHaveBeenCalledExactlyOnceWith(recognized(first, second),undefined,undefined);
    } finally { await runtime.stop(); clock.mockRestore(); }
  });
  it('does not confirm using a late result that outlives the bounded request window', async () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(100);
    const {runtime,video,onTips}=harness();
    const tip={x:500000,y:440000,confidence:.95};
    const waiting = deferred();
    const run = vi.fn(async () => ({outputs:[[],[]],preprocessMode:'test'}));
    mocks.loadModel.mockResolvedValue({run});
    try {
      await runtime.start('camera');
      mocks.processPredictions.mockReturnValue({...boardFit,tips:[tip]});
      await freshFrame(runtime,video);
      run.mockImplementationOnce(async () => { await waiting.promise; return {outputs:[[],[]],preprocessMode:'test'}; });
      video.currentTime++;
      // A periodic confirmation can begin in time and finish after a slow interpreter stalls.
      clock.mockReturnValue(700);
      mocks.onBoardSample?.(true);
      await vi.waitFor(()=>expect(run).toHaveBeenCalledTimes(2));
      clock.mockReturnValue(4000);
      waiting.resolve(result);
      await vi.waitFor(()=>expect(runtime.inferenceBusy).toBe(false));
      expect(onTips).not.toHaveBeenCalled();
      await freshFrame(runtime,video);
      expect(onTips).not.toHaveBeenCalled();
      await freshFrame(runtime,video);
      expect(onTips).toHaveBeenCalledExactlyOnceWith(recognized(tip),undefined,undefined);
    } finally { waiting.resolve(result); await runtime.stop(); clock.mockRestore(); }
  });
  it('does not reuse a candidate across distinct motion triggers', async () => {
    const {runtime,video,onTips}=harness();
    const tip={x:500000,y:440000,confidence:.95};
    await runtime.start('camera');
    mocks.processPredictions.mockReturnValue({...boardFit,tips:[tip]});
    video.currentTime++;await runtime.infer('motion');
    video.currentTime++;await runtime.infer('motion');
    expect(onTips).not.toHaveBeenCalled();
    await freshFrame(runtime,video);
    expect(onTips).toHaveBeenCalledExactlyOnceWith(recognized(tip),undefined,undefined);
    await runtime.stop();
  });
  it('automatically confirms a requested fresh scene while the motion detector is paused', async () => {
    const {runtime,video,onTips}=harness();
    const tip={x:500000,y:440000,confidence:.95};
    await runtime.start('camera');
    mocks.processPredictions.mockReturnValue({...boardFit,tips:[tip]});
    await freshFrame(runtime,video);
    expect(onTips).not.toHaveBeenCalled();
    video.currentTime++;
    await vi.waitFor(()=>expect(onTips).toHaveBeenCalledExactlyOnceWith(recognized(tip),undefined,undefined),{timeout:1500});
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
