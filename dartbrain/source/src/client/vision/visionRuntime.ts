// The camera device's pipeline: camera → motion gate → inference → postprocess → geometry, and it
// stops there. What it emits is board-plane dart tips — lens-corrected, projected and clamped into
// dartbrain board coordinates.
//
// **It deliberately does not score.** Geometry is local to the lens that produced it: the
// calibration, the zoom and the mount all describe one physical camera. Fusion and scoring are the
// server's, so that two cameras seeing one dart produce one number rather than two. The cut is
// exactly where the coordinate stops being about a lens and starts being about a board.
//
// Heavily tuned for phone performance — motion gating, frame pacing, tensor reuse, the WebGPU/WASM
// fallback chain. Do not "clean up" without a benchmark on a real device.

import { loadModel, unloadModel, type ModelRunner } from './model';
import { createBackgroundModel } from './backgroundModel';
import { getCenterSquareCrop, normalizeDigitalZoom } from './frame';
import { postprocess } from './postprocess';
import { createMotionDetector, type MotionDetector, type MotionReport } from './motion';
import { createCamera, waitForFreshCameraFrame, listCameras, preferredCamera, type Camera, type CameraChoice } from './camera';
import { boardKeypointsAtConfidence, processPredictions, projectTipKeypoints, sameBoardImage, type BoardDetectionFailure, type PipelineResult } from './predictionPipeline';
import { DEFAULT_BOARD_THRESHOLD, DEFAULT_TIP_THRESHOLD } from '../../shared/vision/constants';
import type { TrainingFrames } from './trainingFrames';
import type { BoardTip, Keypoint, Matrix3x3 } from '../../shared/vision/types';
import type { Region } from '../../shared/media';
import { DEFAULT_REGION, STILL, clampRegion } from '../../shared/media';
import { stillSize } from '../lib/appConfig';
import { cameraDiagnostic, cameraDiagnosticError, cameraDiagnosticScanId, traceCameraStep } from '../lib/cameraDiagnostics';
import { captureCrop, createVideoDestinationCache, frameGeometry, pointInStill, regionToCrop, type Capture, type CropRect } from './stillCapture';
import { createVirtualCamera, grabFrame, releaseCanvas } from './videoCamera';
import { createBoardMask } from './boardMask';
import { validateReferenceBoards } from '../lib/onboarding';
import { readReferencePhoto, referenceCounts } from '../lib/referenceBoards';
import { PeriodicBoardChecks } from './periodicChecks';
import { BoardClearCheck, isOnScoringFace } from './boardClear';
import type { RecognitionUncertainty } from '../../shared/vision/types';
import { TipStability } from './tipStability';
import { DEFAULT_CONFIRMATION_FRAMES, normalizeConfirmationFrames } from '../../shared/vision/recognitionSettings';
import { publishedBoardGeometry, type BoardGeometry } from '../../shared/vision/feedGeometry';
import { refineLiveTips, TipDetectorSelection } from './tipDetectorSelection';
import type { LocalAlternativeModelKey, TipDetectorKey, TipDetectorState } from '../../shared/vision/detectorSettings';

export type VisionStatus = {
  stage: 'model' | 'camera' | 'motion' | 'error';
  text: string;
};

export type FrameInfo = {
  keypoints: Keypoint[];
  result: PipelineResult | null;
  /** Lens setting of a fresh fit that completes a live board check. */
  confirmedLens?: number;
  ms: number;
  accelerator: string;
  preprocessMode: string;
};

export interface VisionComputeOptions {
  forceCpuMotion: boolean;
  forceCpuPreprocessing: boolean;
  forceCpuInference: boolean;
}

export type CameraInfo = CameraChoice;
type ScanReason = 'remote-calibration' | 'training' | 'manual' | 'initial' | 'motion' | 'periodic' | 'activation' | 'after-clear' | 'model-change' | 'model-switch-check' | 'detector-switch-check' | 'after-calibration' | 'zoom-change' | 'extra-tip-check';

export interface VisionRuntimeOptions {
  video: HTMLVideoElement;
  backgroundInference?: boolean;
  recoverLostBoard?: boolean;
  /**
   * Publishes resolved board observations, including an empty array for takeout. An optional
   * periodic check needs a confirmed change; new tips use the configured fresh-frame confirmation.
   */
  onTips: (tips: BoardTip[], frameId?: string, scanId?: string) => void;
  trainingFrames?: TrainingFrames;
  onStatus?: (status: VisionStatus) => void;
  onUncertain?: (info: RecognitionUncertainty | null) => void;
  onFrame?: (frame: FrameInfo) => void;
  onTipDetector?: (state: TipDetectorState) => void;
  /** What the motion gate is doing, for whoever draws it. */
  onReport?: (report: MotionReport) => void;
  onTiles?: (tileIndices: number[]) => void;
}

export interface VisionRuntime {
  listCameras: (signal?: AbortSignal) => Promise<CameraInfo[]>;
  camera: Camera;
  motion: MotionDetector;
  preferredCamera: (cameras: CameraInfo[]) => CameraInfo | null;
  infer: (reason?: ScanReason) => Promise<BoardTip[]>;
  scanBoard: (reason?: ScanReason) => Promise<void>;
  checkReferenceBoards: () => Promise<string | null>;
  start: (deviceId: string) => Promise<{ label: string; settings: MediaTrackSettings }>;
  stop: () => Promise<void>;
  unload: (previousUnload?: Promise<void>) => Promise<void>;
  setModel: (key: string) => Promise<void>;
  checkEmptyForModelSwitch: () => Promise<boolean>;
  setTipDetector: (key: TipDetectorKey) => void;
  tipModelFileAvailable: (key: LocalAlternativeModelKey) => void;
  tipModelFileChanged: (key: LocalAlternativeModelKey, present: boolean) => void;
  readonly tipDetector: TipDetectorState;
  setLensCalibration: (value: number) => void;
  setDigitalZoom: (zoom: number) => void;
  readonly lensCalibration: number;
  readonly digitalZoom: number;
  readonly inferenceBusy: boolean;
  setOwnerPreview: (active:boolean) => void;
  setConfirmationFrames: (frames: number) => void;
  setThresholds: (thresholds: { board?: number; tip?: number }) => void;
  setComputeOptions: (options: VisionComputeOptions) => void;
  setPeriodicBoardChecks: (enabled: boolean) => void;
  setAwaitingBoardClear: (waiting: boolean) => void;
  readonly modelKey: string;
  /** Side of the square the model is fed — the space keypoints are normalised in. */
  readonly inputSize: number;
  /** The current camera's resolution, e.g. "1280×720", or null when no camera is open. */
  readonly cameraResolution: string | null;
  /**
   * Photograph a square of the board, as a still request asks for.
   *
   * Null when there is nothing to answer with: no camera running, or the board has not been located
   * since it started. Both are honest answers — a crop this device could not place is not evidence
   * of anything, and a picture of the wrong part of the board is worse than no picture.
   */
  captureStill: (region: Region) => Promise<Capture | null>;
  /**
   * Point the live feed at a square of the board, taking `transitionMs` to get there, and come back
   * `resetMs` after being told. `resetMs: 0` stays.
   *
   * `null` is "no direction" and means the whole board — what a reset goes back to, and what a caller
   * passes to release the camera by hand. Unlike a still there is no failure to report: a region that
   * cannot be placed — no homography yet, or one that will not invert — falls back to the camera's
   * own square rather than refusing, because a feed that shows something honest beats a feed that
   * shows nothing.
   */
  directVideo: (region: Region | null, transitionMs: number, resetMs: number) => void;
  /**
   * A live frame with the resting framing held through director zooms. The caller closes the frame.
   * Null when there is no camera; restingGeometry is null until a resting shot has been located.
   */
  grabVideoFrame: (size: number, timestampUs: number, durationUs: number)
    => { frame: VideoFrame; restingGeometry: BoardGeometry | null } | null;
  /** Whether the board has been located since the camera started, so a region can be placed at all. */
  readonly located: boolean;
  /**
   * Black out everything outside the board in the published feed.
   *
   * It changes only what is *sent*. Inference reads the `<video>` element and never this canvas, so
   * a masked feed scores identically to an unmasked one — which is the first thing anybody reading
   * this will want to know.
   */
  setBoardMask: (on: boolean) => void;
  /** Keep a copy of each inference's input square, for the frozen calibration frame. */
  setKeepInputFrame: (on: boolean) => void;
  /** Paint that copy into a 2D context; false when no frame has been kept yet. */
  drawInputFrame: (targetCtx: CanvasRenderingContext2D, size: number) => boolean;
}

export const MODELS: Record<string, { url: string; inputSize: number }> = {
  s_960: { url: '/models/s_960.tflite', inputSize: 960 },
  s_1280: { url: '/models/s_1280.tflite', inputSize: 1280 },
};

export function createVisionRuntime({ video, backgroundInference = false, recoverLostBoard = false, onTips, trainingFrames, onStatus = () => {}, onUncertain = () => {}, onFrame = () => {}, onTipDetector = () => {}, onReport, onTiles }: VisionRuntimeOptions): VisionRuntime {
  const camera = createCamera({ video });
  const detector = new TipDetectorSelection(state => {
    onTipDetector(state);
    scheduleDetectorCheck();
  });
  let model: ModelRunner | null = null;
  let backgroundModel: ReturnType<typeof createBackgroundModel> | null = null;
  let modelKey = 's_960';
  let modelSwitchFrame: string | null = null;
  let lensCalibration = 0;
  let ownerPreview = false;
  let boardThreshold = DEFAULT_BOARD_THRESHOLD;
  let tipThreshold = DEFAULT_TIP_THRESHOLD;
  let confirmationFrames = DEFAULT_CONFIRMATION_FRAMES;
  let tipStability = new TipStability();
  let confirmationUntil = 0;
  let confirmationTimer: ReturnType<typeof setTimeout> | null = null;
  let boardSettled = false;
  let lastUncertainty = '';
  function reportUncertainty(info: RecognitionUncertainty | null) {
    const key = info ? `${info.reason}:${Math.round(info.confidence * 1000)}:${info.threshold}` : '';
    if (key === lastUncertainty) return;
    lastUncertainty = key;
    onUncertain(info);
  }
  let busy = false;
  let referenceCheck: { controller: AbortController; done: Promise<string | null> } | null = null;
  /**
   * The inference pass running now, and the camera session it is reading. A still waits for it when
   * the board is not yet located — but only for one reading the camera the still is asked of.
   */
  let inferring: { session: number; modelKey: string; periodic: boolean; done: Promise<BoardTip[]> } | null = null;
  let forceCpuPreprocessing = false;
  let forceCpuInference = false;
  let modelNeedsReload = false;
  let periodicChecksEnabled = false;
  let awaitingBoardClear = false;
  let boardClear = new BoardClearCheck();
  let hasFreshBoardFit = false;
  let boardConfirmationPending = true;
  let periodicGeneration = 0;
  let nextPeriodicCheck = 0;
  let lastPeriodicFrame: { count: number; time: number } | null = null;
  let lastMotionState = '';
  let lastMotionLog = -Infinity;
  let periodicReports = new PeriodicBoardChecks();
  const periodicIntervalMs = 500;

  function finishConfirmation() {
    confirmationUntil = 0;
    if (confirmationTimer !== null) clearTimeout(confirmationTimer);
    confirmationTimer = null;
  }

  function expireConfirmation() {
    if (confirmationUntil > 0 && performance.now() >= confirmationUntil) {
      finishConfirmation();
      cancelPeriodicCheck();
      return true;
    }
    return false;
  }

  // A requested manual/cold-start observation also needs its confirmation when automatic motion
  // scanning is paused. This short-lived timer never becomes a permanent quiet-board poll.
  function scheduleConfirmation() {
    if (confirmationTimer !== null || confirmationUntil <= performance.now() || !camera.active) return;
    confirmationTimer = setTimeout(() => {
      confirmationTimer = null;
      expireConfirmation();
      if (!confirmationUntil || !camera.active || keepInputFrame || referenceCheck) return;
      if (busy || (motion.isArmed() && !boardSettled) || performance.now() < nextPeriodicCheck) {
        scheduleConfirmation();
        return;
      }
      void infer('periodic', periodicGeneration).finally(scheduleConfirmation);
    }, periodicIntervalMs);
  }

  function cancelPeriodicCheck() {
    periodicGeneration++;
    periodicReports.clearCandidate();
    tipStability.clearCandidate();
    boardClear.resetCandidate();
    nextPeriodicCheck = performance.now() + periodicIntervalMs;
  }

  let detectorCheckTimer: ReturnType<typeof setTimeout> | null = null;
  function scheduleDetectorCheck() {
    if (!camera.active || !detector.pending) {
      if (detectorCheckTimer !== null) clearTimeout(detectorCheckTimer);
      detectorCheckTimer = null;
      return;
    }
    if (detectorCheckTimer !== null) return;
    detectorCheckTimer = setTimeout(() => {
      detectorCheckTimer = null;
      if (!camera.active || !detector.pending) return;
      if (busy || keepInputFrame || referenceCheck || tipStability.hasCandidate) {
        scheduleDetectorCheck();
        return;
      }
      void infer('detector-switch-check', periodicGeneration).finally(scheduleDetectorCheck);
    }, periodicIntervalMs);
  }

  function checkSettledBoard(settled: boolean) {
    expireConfirmation();
    boardSettled = settled;
    // Movement invalidates pending counts even when the optional periodic mode is off. Keep the
    // bounded request alive so a cold-start scene can begin fresh confirmation after settling.
    if (!settled) {
      cancelPeriodicCheck();
      scheduleConfirmation();
      return;
    }
    if (keepInputFrame || referenceCheck) return;
    const recovering = recoverLostBoard && !hasFreshBoardFit;
    const confirming = performance.now() < confirmationUntil;
    if (!awaitingBoardClear && !periodicChecksEnabled && !recovering && !confirming) return;
    if (busy || performance.now() < nextPeriodicCheck) return;
    const frame = { count: video.getVideoPlaybackQuality?.().totalVideoFrames ?? 0, time: video.currentTime };
    if (frame.count === lastPeriodicFrame?.count && frame.time === lastPeriodicFrame.time) return;
    lastPeriodicFrame = frame;
    void infer('periodic', periodicGeneration);
  }

  // Lens calibration works on a frozen frame: the phone is hand-held while the slider is dragged,
  // and an overlay drawn over a live picture would move with every wobble. So the exact square the
  // model was fed is kept, drawn here rather than read back from the preprocessing canvas — the
  // WebGPU path never populates that (model.js:215).
  let keepInputFrame = false;
  let inputFrame: HTMLCanvasElement | null = null;
  let zoomedFrame: HTMLCanvasElement | null = null;
  let digitalZoom = 1;
  let cameraResolution: string | null = null;
  /**
   * The last fresh board fit, used to frame stills. On the iPad, the current frame can verify it
   * for scoring if too few parts of the board are visible to solve a new fit.
   */
  let lastBoardFit: { homography: Matrix3x3; width: number; height: number } | null = null;
  let pendingBoardFit: { homography: Matrix3x3; width: number; height: number; time: number } | null = null;
  let restingGeometry: BoardGeometry | null = null;
  const destinationCache = createVideoDestinationCache();
  let cameraSession = 0;
  // Keep the barrier across stop/start: a prior JPEG must finish before this shared surface is used.
  let stillWork: Promise<void> = Promise.resolve();

  /**
   * The live feed's framing. Holds only the animation — where the shot is going is re-resolved on
   * every frame by `videoDestination` below, which is what lets a feed that started before the board
   * was found slide onto it the moment it is.
   */
  const virtualCamera = createVirtualCamera();
  // Outgoing masking defaults on, matching the stored setting.
  const boardMask = createBoardMask();
  let maskEnabled = true;
  let videoRegion: Region | null = null;
  /** The pending return to the default shot. See `directVideo`. */
  let videoResetTimer: ReturnType<typeof setTimeout> | null = null;

  function cancelVideoReset(): void {
    if (videoResetTimer) clearTimeout(videoResetTimer);
    videoResetTimer = null;
  }

  /**
   * Forget where the board was. Everything here described *that* camera session's frames, and a
   * phone picked up and re-aimed between sessions — or switched to another lens — would otherwise
   * frame a still, mask a picture or aim a shot at where the board used to be.
   */
  function forgetBoard(): void {
    tipStability = new TipStability();
    boardClear = new BoardClearCheck();
    finishConfirmation();
    boardSettled = false;
    reportUncertainty(null);
    periodicReports = new PeriodicBoardChecks();
    lastPeriodicFrame = null;
    cancelPeriodicCheck();
    lastBoardFit = null;
    pendingBoardFit = null;
    hasFreshBoardFit = false;
    boardConfirmationPending = true;
    restingGeometry = null;
    destinationCache.reset();
    // The *region* survives, because that is the director's instruction and it is about the board
    // rather than about any camera — but the timer that would release it must not, or it fires into
    // a camera session that knows nothing about the command that set it.
    virtualCamera.reset();
    boardMask.reset();
    cancelVideoReset();
  }

  /**
   * Where the feed should be pointed right now, in this camera's own pixels.
   *
   * Two answers, and the fallback is the point of it. With a homography, the region is placed on the
   * board exactly as a still's would be — same inverse, same lens, same bounding square. Without one,
   * the camera's own centre square: the square the model is fed, which needs no geometry at all and
   * is available the instant the camera is. So a feed never waits for the board and never lies about
   * where it is looking.
   */
  function videoDestination(
    crop: { cropX: number; cropY: number; cropSize: number },
    frame: { width: number; height: number },
  ): CropRect {
    return destinationCache.resolve({
      region: clampRegion(videoRegion ?? DEFAULT_REGION),
      homography: lastBoardFit?.homography ?? null,
      lensCalibration,
      crop,
      frame,
    });
  }

  function drawModelInput(canvas: HTMLCanvasElement, size: number, zoom: number) {
    if (canvas.width !== size || canvas.height !== size) canvas.width = canvas.height = size;
    const { cropX, cropY, cropSize } = getCenterSquareCrop(video, zoom);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Das Kamerabild konnte nicht zur Erkennung vorbereitet werden.');
    context.imageSmoothingQuality = 'high';
    context.drawImage(video, cropX, cropY, cropSize, cropSize, 0, 0, size, size);
    return canvas;
  }

  const inputSize = () => MODELS[modelKey].inputSize;

  let pendingModel: Promise<ModelRunner> | null = null;
  async function ensureModel() {
    if (pendingModel) return pendingModel;
    if (backgroundModel) return backgroundModel.ready;
    if (model && !modelNeedsReload) return model;
    pendingModel = traceCameraStep('vision.model', prepareModel, { model: modelKey, forceCpuInference: backgroundInference || forceCpuInference });
    try { return await pendingModel; } finally { pendingModel = null; }
  }

  function closeBackgroundModel(): void {
    backgroundModel?.close();
    backgroundModel = null;
  }

  async function prepareModel() {
    if (!backgroundInference && modelNeedsReload) {
      await unloadModel();
      model = null;
      modelNeedsReload = false;
    }
    onStatus({ stage: 'model', text: `loading ${modelKey}…` });
    const url = MODELS[modelKey].url;
    const worker = backgroundInference ? createBackgroundModel(url) : null;
    backgroundModel = worker;
    const runner = worker ? await worker.ready : await loadModel(url, forceCpuInference ? 'wasm' : 'webgpu');
    if (!worker) model = runner;
    if (!worker || backgroundModel === worker) onStatus({ stage: 'model', text: `model ${modelKey} on ${runner.accelerator || 'cpu'}` });
    return runner;
  }

  /** One inference pass over the current frame. Returns the board-plane tips it found. */
  async function infer(reason: ScanReason = 'manual', periodic?: number) {
    expireConfirmation();
    if (reason === 'motion') tipStability.clearCandidate();
    const scanId = cameraDiagnosticScanId();
    function skip(decision: string) {
      if (scanId) cameraDiagnostic('vision.scan-skipped', { scanId, reason, decision });
      return [];
    }
    // A manual scan or calibration can follow disarming immediately, while a quiet-board model
    // run is still using the interpreter. Give the requested scan the first fresh frame after it.
    const calibrating = keepInputFrame||reason==='remote-calibration';
    if (referenceCheck) return skip('reference-check');
    if (periodic === undefined && inferring && (inferring.periodic || calibrating || reason === 'training')) {
      const previous = inferring;
      if (reason !== 'training') cancelPeriodicCheck();
      await previous.done;
      if (previous.session !== cameraSession || (calibrating && !keepInputFrame)) return skip('camera-or-calibration-changed');
    }
    if (busy || !camera.active) return skip(busy ? 'inference-busy' : 'camera-inactive');
    busy = true;
    nextPeriodicCheck = performance.now() + periodicIntervalMs;
    if (periodic === undefined && !awaitingBoardClear && reason !== 'training') periodicReports.clearCandidate();
    const running = {
      session: cameraSession, modelKey, periodic: periodic !== undefined,
      done: inferFrame(cameraSession, calibrating, reason, scanId, periodic),
    };
    inferring = running;
    try {
      return await running.done;
    } finally {
      busy = false;
      if (inferring === running) inferring = null;
    }
  }

  async function inferFrame(session: number, calibrating: boolean, reason: ScanReason, scanId: string | undefined, periodic?: number): Promise<BoardTip[]> {
    const startedAt = performance.now();
    const waitingForClear = awaitingBoardClear;
    const elapsed = () => Math.round(performance.now() - startedAt);
    let tipDetectorQueried = false;
    function decision(value: string, tips: BoardTip[] = []) {
      if (scanId) cameraDiagnostic('vision.scan-decision', {
        scanId, decision: value, tips: tips.length, ms: elapsed(), model: modelKey,
        selectedTipDetector: detector.requested, tipDetector: detector.state.active, tipDetectorQueried,
        ...(value === 'publish' && { recognition: tips.slice(0, 3).flatMap(tip => tip.recognition ? [tip.recognition] : []) }),
      });
      return tips;
    }
    if (scanId) cameraDiagnostic('vision.scan-start', {
      scanId, reason, cameraSession: session, calibrating, waitingForClear, hasFreshBoardFit, model: modelKey,
      boardThreshold, tipThreshold, confirmationFrames, lensCalibration, digitalZoom, width: video.videoWidth, height: video.videoHeight,
      selectedTipDetector: detector.requested, tipDetector: detector.state.active,
      readyState: video.readyState, paused: video.paused, videoTime: video.currentTime,
    });
    try {
      const runner = await ensureModel();
      if (backgroundInference && session !== cameraSession) return decision('camera-changed');
      await waitForFreshCameraFrame(video);
      if (session !== cameraSession) return decision('camera-changed');
      const size = inputSize();
      detector.prepare();
      const prepareExternalInput = !calibrating && !keepInputFrame && detector.useExternal
        && reason !== 'detector-switch-check' && reason !== 'model-switch-check' && reason !== 'training';
      const validateExternal = !calibrating && !keepInputFrame && reason !== 'training' && detector.needsValidation;
      const selectedModel = modelKey === 's_1280' ? 's_1280' : 's_960';
      const calibratedLens = lensCalibration;
      const zoom = digitalZoom;
      const time = video.currentTime;
      const frameKey = `${time}:${video.getVideoPlaybackQuality?.().totalVideoFrames ?? 0}`;
      const { videoWidth: width, videoHeight: height } = video;
      const frozen = calibrating ? undefined : trainingFrames?.freeze(video, size, zoom, reason === 'training');
      let source: HTMLVideoElement | HTMLCanvasElement = frozen?.canvas ?? video;
      if (calibrating) {
        source = drawModelInput(inputFrame ??= document.createElement('canvas'), size, zoom);
      } else if (!frozen && (zoom !== 1 || prepareExternalInput || validateExternal)) {
        source = drawModelInput(zoomedFrame ??= document.createElement('canvas'), size, zoom);
      }
      const { outputs, preprocessMode } = await runner.run(source, size, { forceCpuPreprocessing });
      // The camera stopped or switched while this ran. The frame was the old session's, and so is
      // everything read from it: where the board was, and which darts were in it.
      if (session !== cameraSession) return decision('camera-changed');
      if (zoom !== digitalZoom || (!calibrating && calibratedLens !== lensCalibration)
        || width !== video.videoWidth || height !== video.videoHeight) {
        forgetBoard();
        return decision('camera-geometry-changed');
      }
      if (waitingForClear !== awaitingBoardClear) return decision('board-clear-state-changed');
      if (periodic !== undefined && periodic !== periodicGeneration) return decision('periodic-check-cancelled');
      if (!outputs || outputs.length < 2) {
        detector.observe(frameKey, false);
        if (!calibrating && !keepInputFrame) hasFreshBoardFit = false;
        pendingBoardFit = null;
        periodicReports.clearCandidate();
        tipStability.clearCandidate();
        boardClear.resetCandidate();
        return decision('model-outputs-missing');
      }

      // outputs[0] = single [1, 10, N], outputs[1] = multi [1, 3, N]
      const predictions = postprocess(outputs[0], outputs[1], size);
      const keypoints = predictions[0];

      // Threshold filter → dedup → undistort → homography → project tips to board space.
      let failure: BoardDetectionFailure | undefined;
      const previousHomography = recoverLostBoard && !calibrating && !keepInputFrame
        && lastBoardFit?.width === width && lastBoardFit.height === height ? lastBoardFit.homography : undefined;
      const result = processPredictions(keypoints, boardThreshold, tipThreshold, calibratedLens, {
        previousHomography, allowSupportedFit: recoverLostBoard, onFailure: scanId ? reason => { failure = reason; } : undefined,
      });
      let confirmed = true;
      if (!calibrating && !keepInputFrame) {
        if (result?.geometrySource === 'supported-frame') {
          const previous = pendingBoardFit;
          confirmed = Boolean(
            (previousHomography && sameBoardImage(previousHomography, result.homography))
            || (previous && previous.time !== time && previous.width === width && previous.height === height
              && sameBoardImage(previous.homography, result.homography)),
          );
          pendingBoardFit = confirmed ? null : { homography: result.homography, width, height, time };
        } else {
          pendingBoardFit = null;
        }
        hasFreshBoardFit = confirmed && result !== null && result.geometrySource !== 'verified-cache';
      }
      if (scanId) cameraDiagnostic('vision.scan-result', () => ({
        scanId, located: confirmed && result !== null, geometrySource: result?.geometrySource, geometryConfirmed: confirmed,
        failure, ms: elapsed(), accelerator: runner.accelerator, preprocessMode,
        confidentBoardPoints: boardKeypointsAtConfidence(keypoints, boardThreshold).length,
        keypoints, tipKeypointsAfterDedup: result?.tipKeypoints, projectedTips: result?.tips,
        emptyBoardVerified: result?.emptyBoardVerified,
      }));
      const confirmsBoard = boardConfirmationPending && !calibrating && !keepInputFrame && hasFreshBoardFit;
      if (confirmsBoard) boardConfirmationPending = false;
      onFrame({
        keypoints,
        result: confirmed ? result : null,
        ...(confirmsBoard && { confirmedLens: calibratedLens }),
        ms: performance.now() - startedAt,
        accelerator: runner.accelerator || 'cpu',
        preprocessMode,
      });
      // No homography means the board was not visible enough to say where anything is — which is
      // NOT an empty board. Reporting it as one would read as a takeout and submit the visit
      // while the darts are still in it, so nothing is published for such a frame.
      if (!result) {
        detector.observe(frameKey, false);
        periodicReports.clearCandidate();
        tipStability.clearCandidate();
        boardClear.resetCandidate();
        return decision('board-not-located');
      }
      if (!confirmed) {
        detector.observe(frameKey, false);
        periodicReports.clearCandidate();
        tipStability.clearCandidate();
        boardClear.resetCandidate();
        return decision('awaiting-board-fit-confirmation');
      }
      // Calibration frames are measurements and must never become throws or takeouts.
      if (calibrating || keepInputFrame) return decision('calibration');
      if (result.geometrySource !== 'verified-cache') lastBoardFit = { homography: result.homography, width, height };
      if (validateExternal && result.emptyBoardVerified && result.geometrySource !== 'verified-cache') {
        try { tipDetectorQueried = true; await detector.validate(source); }
        catch {
          if (session === cameraSession) detector.fail();
          return decision('tip-detector-validation-failed');
        }
        if (session !== cameraSession || zoom !== digitalZoom || calibratedLens !== lensCalibration
          || waitingForClear !== awaitingBoardClear || (periodic !== undefined && periodic !== periodicGeneration)) {
          return decision('camera-geometry-changed');
        }
      }
      if (reason !== 'training') {
        if (reason === 'model-switch-check') {
          if (result.emptyBoardVerified && result.geometrySource !== 'verified-cache') modelSwitchFrame = frameKey;
          return decision('model-switch-check');
        }
        const recoveringDetector = detector.recovering;
        detector.observe(frameKey, result.emptyBoardVerified && result.geometrySource !== 'verified-cache');
        if (reason === 'detector-switch-check') return decision('detector-switch-check');
        if (recoveringDetector && !result.tips.length) return decision('tip-detector-recovery');
      }

      const observed = result.tips;
      let frameDetector: TipDetectorKey = 'dartbrain';
      const rememberFrame = (images: PipelineResult['imageTips'], observed: BoardTip[]) => frozen && trainingFrames?.remember(frozen, {
        homography: result.homography.flat(), lensCalibration: calibratedLens, modelKey: selectedModel, modelSize: size,
        modelVersion: selectedModel === 's_960' ? 'sha256:8bc56422c81db6ae7e929b9624648bda0e1ba4a5738de2cabfbe921cc80faca6' : 'sha256:fbda0a67a728b8f7a7aea605238a7bd9713d3a466ad0400fe620f8fad74f3983',
        tipDetector: frameDetector,
        keypoints: keypoints.map(point=>[...point]),
      }, images, observed);
      if(reason==='training') { rememberFrame(result.imageTips, result.tips); return decision('training-only', result.tips); }

      // Review candidates come from the reference detector and do not cross the scoring threshold.
      const reviewTips = projectTipKeypoints(keypoints, Math.min(0.5, tipThreshold), calibratedLens, result.homography).tips;
      if (waitingForClear) {
        // A projected tip can confirm occupancy immediately. Re-arming requires two fresh
        // frames with sufficient landmarks and no unresolved model tips outside the projection.
        const occupancy = boardClear.observe(observed,
          reviewTips, tipStability.reobservedTips(reviewTips).filter(isOnScoringFace),
          result.boardVisibleForEmptyCheck && observed.length === result.tipKeypoints, frameKey);
        if (occupancy === null) return decision('awaiting-confirmation', observed);
        onTips(occupancy, undefined, scanId);
        return decision(occupancy.length ? 'darts-still-on-board' : 'publish', occupancy);
      }

      if (result.boardVisibleForEmptyCheck) boardClear.updateBackground(reviewTips, frameKey);
      const tipIndexes = observed.flatMap((tip, index) => boardClear.isBackground(tip) ? [] : [index]);
      const tips = tipIndexes.map(index => observed[index]);
      const emptyVerified = result.emptyBoardVerified || (result.boardVisibleForEmptyCheck
        && observed.length === result.tipKeypoints && tips.length === 0);
      if (!tips.length && (!emptyVerified || result.geometrySource === 'verified-cache')) {
        tipStability.clearCandidate();
        periodicReports.clearCandidate();
        return decision('insufficient-board-evidence-for-empty');
      }
      if (expireConfirmation() && periodic !== undefined) return decision('confirmation-expired');
      const observation = tipStability.observe(tips, reviewTips.filter(tip => !boardClear.isBackground(tip)), emptyVerified,
        periodic !== undefined ? Math.max(2, confirmationFrames) : confirmationFrames, tipThreshold, frameKey);
      reportUncertainty(observation.uncertainty);
      if (periodic === undefined && tipStability.hasCandidate) confirmationUntil = performance.now() + 3000;
      if (tipStability.hasCandidate) scheduleConfirmation();
      else finishConfirmation();
      const stableTips = observation.tips;
      if (!observation.ready) return decision('awaiting-confirmation', tips);
      if (periodic !== undefined && periodicReports.matchesReport(stableTips)) {
        return decision('same-as-last-report', stableTips);
      }
      // Confirmation and clear-board detection run at the native model's speed. An experimental
      // model only refines an already confirmed, visible report using this same camera frame.
      const additional = detector.requested !== 'dartbrain' ? detector.requested : undefined;
      let published: BoardTip[] = stableTips.map(tip => ({
        ...tip,
        recognition: { model: selectedModel, confidence: tip.confidence,
          ...(additional && { tipDetector: additional, tipDetectorQueried: false }) },
      }));
      let images = observation.imageIndexes?.map(index => result.imageTips[tipIndexes[index]]);
      if (prepareExternalInput && detector.useExternal && images?.length) {
        const key = detector.state.active;
        try {
          tipDetectorQueried = true;
          const points = await detector.detect(source, tipThreshold);
          if (session === cameraSession && detector.useExternal) {
            const projected = projectTipKeypoints(points, tipThreshold, calibratedLens, result.homography);
            published = stableTips.map(tip => ({
              ...tip,
              recognition: { model: selectedModel, confidence: tip.confidence,
                ...(key !== 'dartbrain' && { tipDetector: key, tipDetectorQueried: true }) },
            }));
            const refined = refineLiveTips({ tips: published, imageTips: images }, projected);
            published = refined.tips;
            images = refined.imageTips;
            frameDetector = key;
          }
        } catch {
          if (session === cameraSession) detector.fail();
        }
        if (session !== cameraSession) return decision('camera-changed');
        if (zoom !== digitalZoom || calibratedLens !== lensCalibration || width !== video.videoWidth || height !== video.videoHeight) {
          forgetBoard();
          return decision('camera-geometry-changed');
        }
        if (waitingForClear !== awaitingBoardClear) return decision('board-clear-state-changed');
      }
      // Invisible retained tips cannot provide a fresh evidence crop and are never new scores.
      const frameId = images && rememberFrame(images, published);
      decision('publish', published);
      onTips(published, frameId || undefined, scanId);
      periodicReports.recordReport(stableTips);
      return published;
    } catch (err) {
      if (scanId) cameraDiagnostic('vision.scan-error', () => ({ scanId, ms: elapsed(), ...cameraDiagnosticError(err) }));
      if (session !== cameraSession) return decision('camera-changed');
      hasFreshBoardFit = false;
      pendingBoardFit = null;
      periodicReports.clearCandidate();
      tipStability.clearCandidate();
      boardClear.resetCandidate();
      if (backgroundInference && (!backgroundModel || backgroundModel.failed)) motion.disarm();
      onStatus({ stage: 'error', text: err instanceof Error ? err.message : String(err) });
      return decision('error');
    }
  }

  const motion = createMotionDetector({
    preview: video,
    canArm: () => camera.active,
    canTrigger: () => camera.active,
    isTriggerBusy: () => busy,
    onTrigger: () => {
      void infer('motion');
    },
    onBoardSample: checkSettledBoard,
    onArmedChange: (armed) => {
      boardSettled = false;
      cancelPeriodicCheck();
      scheduleConfirmation();
      onStatus({ stage: 'motion', text: armed ? 'scanning automatically' : 'idle' });
    },
    onReport(report) {
      const state = `${report.armed}:${report.dot}:${report.mode}`;
      const now = performance.now();
      if (state !== lastMotionState || (report.armed && now - lastMotionLog >= 5000)) {
        lastMotionState = state;
        lastMotionLog = now;
        cameraDiagnostic('vision.motion', () => ({ ...report, busy, hasFreshBoardFit, waitingForClear: awaitingBoardClear,
          videoTime: video.currentTime, readyState: video.readyState }));
      }
      onReport?.(report);
    },
    onTiles,
  });

  return {
    listCameras,
    preferredCamera,
    camera,
    motion,
    infer,
    async scanBoard(reason = 'manual') {
      const session = cameraSession;
      await inferring?.done;
      if (session !== cameraSession) {
        cameraDiagnostic('vision.scan-skipped', { reason, decision: 'camera-changed' });
        return;
      }
      if (reason === 'manual' || reason === 'after-calibration') boardConfirmationPending = true;
      await infer(reason);
    },
    checkReferenceBoards() {
      if (referenceCheck) return referenceCheck.done;
      const controller = new AbortController();
      const done = (async () => {
        await inferring?.done;
        const runner = await ensureModel();
        const size = inputSize();
        return validateReferenceBoards(async board => {
          const photo = await readReferencePhoto(board, controller.signal);
          try {
            controller.signal.throwIfAborted();
            const result = await runner.run(photo, size, { forceCpuPreprocessing, framing: 'whole-square' });
            return referenceCounts(result, size);
          } finally {
            photo.close();
          }
        });
      })().finally(() => { referenceCheck = null; });
      referenceCheck = { controller, done };
      return done;
    },

    async start(deviceId) {
      const session = ++cameraSession;
      // Loading another interpreter disposes the old one. A camera-only switch can open
      // immediately: the session check above every publication discards the old observation.
      if (backgroundInference && (referenceCheck || inferring || backgroundModel?.failed)) {
        referenceCheck?.controller.abort();
        closeBackgroundModel();
      }
      if (referenceCheck) await referenceCheck.done;
      if (inferring && (backgroundInference || inferring.modelKey !== modelKey || modelNeedsReload)) await inferring.done;
      if (session !== cameraSession) throw new Error('Camera startup cancelled.');
      // A camera switch starts a new session without stopping the old one first.
      forgetBoard();
      detector.reset();
      if (!backgroundInference) await ensureModel();
      if (session !== cameraSession) throw new Error('Camera startup cancelled.');
      // iPad capture stays at the baseline profile when only the recognition model changes.
      const captureSize = backgroundInference ? MODELS.s_960.inputSize : inputSize();
      const info = await camera.start(deviceId, captureSize);
      if (session !== cameraSession) return info;
      const saved = camera.storedZoom();
      if (saved != null) await traceCameraStep('camera.restore-zoom', () => camera.applyZoom(saved), { zoom: saved }).catch(() => {});
      if (session !== cameraSession || !camera.active) return info;
      stillWork = stillWork.then(async () => {
        if (session !== cameraSession || !camera.active) return;
        const { crop } = frameGeometry(video, digitalZoom);
        // Exercise the real surface and JPEG path before the first dart, without needing a board.
        await traceCameraStep('vision.warm-still', () =>
          captureCrop(video, { x: crop.cropX, y: crop.cropY, size: crop.cropSize }, stillSize(), STILL.mime, STILL.quality));
      }).catch(() => { /* Warming is optional; a later real capture can retry. */ });
      await stillWork;
      if (session !== cameraSession || !camera.active) return info;
      motion.arm();
      cameraResolution = `${info.settings.width}×${info.settings.height}`;
      return info;
    },

    async stop() {
      cameraSession++;
      referenceCheck?.controller.abort();
      closeBackgroundModel();
      // The camera goes first. `motion.reset()` publishes what the controls should look like, and
      // what it publishes for `canArm` is "is there a camera" — so resetting first announced one
      // that was still open, and the automatic-scan button sat there live and green with nothing
      // left to scan.
      camera.stop();
      motion.reset();
      cameraResolution = null;
      forgetBoard();
      detector.reset();
      zoomedFrame = null;
      releaseCanvas();
    },

    get located() { return lastBoardFit !== null; },

    async captureStill(region: Region) {
      const session = cameraSession;
      const capture = stillWork.then(async () => {
        if (session !== cameraSession) return null;
        // A camera that has only just started has not located the board yet, but the inference that
        // will is usually already running — a restarted camera primes one straight away, and is asked
        // for a picture the moment it says it is on. Waiting for that one inference is the difference
        // between a picture and a refusal; waiting for any more would be guessing.
        if (!lastBoardFit && inferring?.session === session) await inferring.done;
        if (session !== cameraSession || !camera.active || !lastBoardFit ||
          lastBoardFit.width !== video.videoWidth || lastBoardFit.height !== video.videoHeight) return null;
        const zoom = digitalZoom;
        const { crop, frame } = frameGeometry(video, zoom);
        const input = { region: clampRegion(region), homography: lastBoardFit.homography, lensCalibration, crop, frame };
        const rect = regionToCrop(input);
        if (!rect) return null;
        const imageTip = pointInStill(region, input, rect);
        const result = await captureCrop(video, rect, stillSize(), STILL.mime, STILL.quality);
        return session === cameraSession && zoom === digitalZoom && result ? { ...result, imageTip } : null;
      });
      stillWork = capture.then(() => {}, () => {});
      return capture;
    },

    directVideo(region: Region | null, transitionMs: number, resetMs: number) {
      // Any command cancels the one before it, including a reset that has not fired yet. The move
      // itself departs from wherever the shot currently is, so interrupting a transition half way
      // through swings on from there rather than jumping back to start again.
      cancelVideoReset();
      videoRegion = region;
      virtualCamera.move(transitionMs);

      // A release needs no release of its own — it is already the resting shot.
      if (!region || resetMs <= 0) return;
      videoResetTimer = setTimeout(() => {
        videoResetTimer = null;
        videoRegion = null;
        // The same transition back out. A shot that eased in and snapped out reads as a glitch.
        virtualCamera.move(transitionMs);
      }, resetMs);
    },

    grabVideoFrame(size: number, timestampUs: number, durationUs: number) {
      if (!camera.active) return null;
      if (!video.videoWidth || !video.videoHeight) return null;

      if(ownerPreview){
        const source=keepInputFrame&&inputFrame?inputFrame:video;
        const crop=source===video?getCenterSquareCrop(video,digitalZoom):{cropX:0,cropY:0,cropSize:source.width};
        const frame=grabFrame(source,{x:crop.cropX,y:crop.cropY,size:crop.cropSize},size,timestampUs,durationUs);
        return frame?{frame,restingGeometry:null}:null;
      }
      // One reading of the frame, used by all three of the things that follow: where the shot should
      // point, where the mask's outline lands in it, and what the receiver is told about it. Asking
      // the video element again between them would be asking a moving thing the same question twice.
      const now = performance.now();
      const { crop, frame } = frameGeometry(video, digitalZoom);
      const shot = virtualCamera.shot(videoDestination(crop, frame), now);
      const outline = maskEnabled ? boardMask.outline(lastBoardFit?.homography ?? null, lensCalibration) : null;
      const grabbed = grabFrame(video, shot, size, timestampUs, durationUs, outline ? { outline, crop } : null);
      if (!grabbed) return null;

      // Hold the resting framing through zooms, so straightening does not cancel the camera move.
      // stop() clears it; publisher restarts and late joiners can always read the current state.
      const settled = videoRegion === null && !virtualCamera.moving(now);
      if (settled) {
        restingGeometry = lastBoardFit
          ? publishedBoardGeometry({ homography: lastBoardFit.homography, lensCalibration, crop, shot })
          : null;
      }
      return { frame: grabbed, restingGeometry };
    },

    async unload(previousUnload) {
      await this.stop();
      await Promise.allSettled([previousUnload, pendingModel, inferring?.done, referenceCheck?.done, motion.dispose()]);
      if (!backgroundInference) await unloadModel();
      model = null;
    },

    // Only the last camera observation is compared here. Visit tracking and assigning each tip
    // to a scored dart live on the server, so a second camera may join mid-visit.

    async setModel(key: string) {
      if (!MODELS[key] || key === modelKey) return;
      modelKey = key;
      model = null;
      forgetBoard();
      if (!backgroundInference || !camera.active) return;

      const session = ++cameraSession;
      motion.disarm();
      referenceCheck?.controller.abort();
      closeBackgroundModel();
      forgetBoard();
      await Promise.allSettled([pendingModel, inferring?.done, referenceCheck?.done]);
      if (session !== cameraSession || !camera.active) return;
      motion.arm();
      void infer('model-change');
    },
    async checkEmptyForModelSwitch() {
      const session = cameraSession;
      const clearFrame = async () => {
        await inferring?.done;
        if (session !== cameraSession || !camera.active) return null;
        modelSwitchFrame = null;
        await infer('model-switch-check');
        return modelSwitchFrame;
      };
      const first = await clearFrame();
      if (first === null) return false;
      const second = await clearFrame();
      return second !== null && second !== first && session === cameraSession;
    },
    setTipDetector(key) {
      detector.select(key);
      if (camera.active) detector.prepare();
    },
    tipModelFileAvailable(key) {
      detector.fileAvailable(key);
      if (camera.active) detector.prepare();
    },
    tipModelFileChanged(key, present) {
      detector.fileChanged(key, present);
      if (camera.active) detector.prepare();
    },
    get tipDetector() { return detector.state; },
    setPeriodicBoardChecks(enabled) {
      if (enabled === periodicChecksEnabled) return;
      periodicChecksEnabled = enabled;
      cancelPeriodicCheck();
    },
    setAwaitingBoardClear(waiting) {
      if (waiting === awaitingBoardClear) return;
      awaitingBoardClear = waiting;
      if (!waiting) {
        // The server (including an explicit manual clear) is authoritative about a new board.
        tipStability = new TipStability();
        finishConfirmation();
        reportUncertainty(null);
      }
      periodicReports = new PeriodicBoardChecks();
      lastPeriodicFrame = null;
      cancelPeriodicCheck();
    },
    setLensCalibration(value: number) {
      const next = Number(value) || 0;
      if (next === lensCalibration) return;
      lensCalibration = next;
      forgetBoard();
    },
    get lensCalibration() { return lensCalibration; },
    get digitalZoom() { return digitalZoom; },
    get inferenceBusy() { return busy||referenceCheck!==null; },
    setOwnerPreview(active:boolean) {ownerPreview=active;},
    setDigitalZoom(zoom) {
      const next = normalizeDigitalZoom(zoom);
      if (next === digitalZoom) return;
      digitalZoom = next;
      if (next === 1) zoomedFrame = null;
      forgetBoard();
    },
    setConfirmationFrames(frames) {
      const next = normalizeConfirmationFrames(frames);
      if (next === confirmationFrames) return;
      confirmationFrames = next;
      tipStability = new TipStability();
      finishConfirmation();
      reportUncertainty(null);
      cancelPeriodicCheck();
    },
    setThresholds({ board, tip }: { board?: number; tip?: number }) {
      if ((typeof board === 'number' && Number.isFinite(board) && board !== boardThreshold)
        || (typeof tip === 'number' && Number.isFinite(tip) && tip !== tipThreshold)) {
        tipStability = new TipStability();
        finishConfirmation();
        reportUncertainty(null);
        cancelPeriodicCheck();
      }
      if (typeof board === 'number' && Number.isFinite(board)) boardThreshold = board;
      if (typeof tip === 'number' && Number.isFinite(tip)) tipThreshold = tip;
    },
    setComputeOptions(options: VisionComputeOptions) {
      const nextCpuInference = Boolean(options.forceCpuInference);
      if (nextCpuInference !== forceCpuInference) modelNeedsReload = true;
      forceCpuInference = nextCpuInference;
      forceCpuPreprocessing = Boolean(options.forceCpuPreprocessing);
      motion.setForceCpu(backgroundInference || options.forceCpuMotion);
    },
    get modelKey() { return modelKey; },
    get inputSize() { return inputSize(); },
    get cameraResolution() { return cameraResolution; },

    setBoardMask(on: boolean) { maskEnabled = Boolean(on); },

    /** Keep a copy of each inference's input square (calibration only — it costs a full draw). */
    setKeepInputFrame(on: boolean) {
      const next = Boolean(on);
      if (next !== keepInputFrame) cancelPeriodicCheck();
      keepInputFrame = next;
      if (!keepInputFrame) inputFrame = null;
    },
    /** Paint the last kept input square into a 2D context. False when there is nothing to show. */
    drawInputFrame(targetCtx: CanvasRenderingContext2D, size: number) {
      if (!inputFrame) return false;
      targetCtx.drawImage(inputFrame, 0, 0, size, size);
      return true;
    },
  };
}
