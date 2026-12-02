import type { TrainingFrames } from '../vision/trainingFrames';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createVisionRuntime, MODELS } from '../vision/visionRuntime';
import type { CameraInfo, FrameInfo, VisionComputeOptions, VisionRuntime, VisionStatus } from '../vision/visionRuntime';
import type { MotionReport } from '../vision/motion';
import type { BoardTip } from '../../shared/vision/types';
import type { Region } from '../../shared/media';
import { enumerateCameras } from '../vision/camera';
import { normalizeDigitalZoom } from '../vision/frame';
import { cameraDiagnostic, cameraDiagnosticError, traceCameraStep } from '../lib/cameraDiagnostics';

/** How long changed tiles stay lit in the preview before fading out. */
const MOTION_TILE_MS = 450;
// One LiteRT interpreter is shared by scoring runtimes in this page. A remount must wait
// until the old runtime has finished its last inference and released the interpreter.
let previousRuntimeUnload = Promise.resolve();

import { lensForCamera, loadSettings, saveSettings, setLensForCamera, type ScorerSettings } from '../lib/scorerStorage';

interface Options {
  backgroundInference?: boolean;
  recoverLostBoard?: boolean;
  /** Receives board reports from the runtime. An empty array is the takeout signal. */
  onTips: (tips: BoardTip[], ms: number, frameId?: string, scanId?: string) => void;
  trainingFrames?: TrainingFrames;
  /**
   * Whether a camera is open, and why not when a start was attempted and failed. The reason travels
   * because the person who asked for the camera may be looking at a different screen entirely.
   */
  onCameraActive: (active: boolean, error?: string) => void;
}

import { e2eEnabled } from '../lib/e2e';

/**
 * Owns the vision runtime for the lifetime of the scoring page.
 *
 * The video ref comes back out rather than going in, because the runtime needs the element to read
 * pixels from and React owns when it exists. The motion gate's controls are ordinary React state:
 * it reports, this renders.
 *
 * The runtime is built once and never rebuilt on a settings change. It has setters for everything
 * that can change at runtime, and tearing it down would mean reloading the model and restarting
 * the camera for the sake of a slider.
 */
export function useVisionRuntime({ onTips, onCameraActive, trainingFrames, backgroundInference = false, recoverLostBoard = false }: Options) {
  const video = useRef<HTMLVideoElement>(null);

  const runtimeRef = useRef<VisionRuntime | null>(null);
  const cameraOperation = useRef(0);
  const discovery = useRef<AbortController | null>(null);
  const [ready, setReady] = useState(false);
  const [cameras, setCameras] = useState<CameraInfo[]>([]);
  const [cameraLabel, setCameraLabel] = useState('');
  const [cameraDeviceId, setCameraDeviceId] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [status, setStatus] = useState<VisionStatus | null>(null);
  const [frame, setFrame] = useState<FrameInfo | null>(null);
  const [settings, setSettings] = useState<ScorerSettings>(() => loadSettings());
  const [zoomRange, setZoomRange] = useState<{ min: number; max: number; step: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [digitalZoom, setDigitalZoom] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [motion, setMotion] = useState<MotionReport>(
    { armed: false, canArm: false, canTrigger: false, dot: 'idle', fps: null, mode: 'cpu' },
  );
  const [cameraResolution, setCameraResolution] = useState<string | null>(null);
  const [activeTiles, setActiveTiles] = useState<Set<number>>(new Set());
  const tileTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Held in refs so the runtime, built once, always calls the current callbacks.
  const onTipsRef = useRef(onTips);
  onTipsRef.current = onTips;
  const onCameraActiveRef = useRef(onCameraActive);
  onCameraActiveRef.current = onCameraActive;
  /** Set by onFrame, which the runtime fires just before onTips. */
  const lastMs = useRef(0);
  /**
   * The last inference, readable synchronously. Calibration needs the keypoints immediately after
   * awaiting infer(), where the state update has not landed yet.
   */
  const frameRef = useRef<FrameInfo | null>(null);

  useEffect(() => {
    if (!video.current) return;

    const stored = loadSettings();
    let lastReportedError: string | undefined;
    const runtime = createVisionRuntime({
      video: video.current,
      backgroundInference,
      recoverLostBoard,
      trainingFrames,
      // Publishing happens HERE and nowhere else. onFrame also fires for frames that produced no
      // homography, and reporting one of those as an empty tip list would read as a takeout and
      // submit the visit while the darts are still in the board.
      onTips: (tips, frameId, scanId) => onTipsRef.current(tips, lastMs.current, frameId, scanId),
      onStatus: (next) => {
        setStatus(next);
        if (next.stage === 'model') cameraDiagnostic('vision.model-status', { text: next.text });
        if (next.stage === 'error') {
          if (next.text !== lastReportedError) {
            lastReportedError = next.text;
            cameraDiagnostic('vision.error', () => cameraDiagnosticError(new Error(next.text)));
          }
          setError(next.text);
        }
      },
      onFrame: (info) => {
        if (lastReportedError) {
          lastReportedError = undefined;
          setError(null);
        }
        lastMs.current = Math.round(info.ms);
        frameRef.current = info;
        setFrame(info);
      },
      onReport: setMotion,
      onTiles: (indices) => {
        // Static grid: each tile index maps to one pre-rendered cell. Adding to the set lights it
        // up (CSS handles the visual); a single timer clears all tiles after the last batch.
        if (indices.length === 0) {
          setActiveTiles(new Set());
          if (tileTimerRef.current) { clearTimeout(tileTimerRef.current); tileTimerRef.current = null; }
          return;
        }
        setActiveTiles((prev) => {
          const next = new Set(prev);
          for (const i of indices) next.add(i);
          return next;
        });
        if (tileTimerRef.current) clearTimeout(tileTimerRef.current);
        tileTimerRef.current = setTimeout(() => setActiveTiles(new Set()), MOTION_TILE_MS);
      },
    });
    void runtime.setModel(stored.model);
    runtime.setThresholds({ board: stored.boardThreshold, tip: stored.tipThreshold });
    runtime.setComputeOptions(stored);
    runtime.setBoardMask(stored.boardMask);
    trainingFrames?.setRefresh(async()=>{await runtime.infer('training');});
    runtimeRef.current = runtime;
    setReady(true);

    // The e2e seam. It replaces nothing in the pipeline — the model, the preprocessor, the
    // homography and the wire are all the real ones; a test just needs a way to ask for one
    // inference at a known moment instead of waiting on a motion gate it cannot control.
    if (e2eEnabled()) {
      (window as unknown as { __scorer?: VisionRuntime }).__scorer = runtime;
    }

    return () => {
      trainingFrames?.setRefresh(undefined);
      ++cameraOperation.current;
      discovery.current?.abort();
      runtimeRef.current = null;
      if (tileTimerRef.current) clearTimeout(tileTimerRef.current);
      delete (window as unknown as { __scorer?: VisionRuntime }).__scorer;
      previousRuntimeUnload = runtime.unload(previousRuntimeUnload).catch(() => {});
    };
  }, []);

  const syncZoom = useCallback(() => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    const range = runtime.camera.zoomRange();
    setZoomRange(range);
    if (!range) return;
    const live = (runtime.camera.settings as { zoom?: number }).zoom;
    setZoom(Number(live ?? runtime.camera.storedZoom() ?? range.min));
  }, []);

  /** Enumerating cameras is what prompts for permission, so it is always user-initiated. */
  const listCameras = useCallback(async (requestPermission = true): Promise<CameraInfo[]> => {
    const runtime = runtimeRef.current;
    if (!runtime) return [];
    const probe = requestPermission && !runtime.camera.active ? new AbortController() : null;
    if (probe) {
      discovery.current?.abort();
      discovery.current = probe;
    }
    try {
      const found = probe ? await runtime.listCameras(probe.signal) : await enumerateCameras();
      if (probe?.signal.aborted || runtime !== runtimeRef.current) return [];
      setCameras(found);
      setError(found.length === 0 ? 'No camera found — darts can still be entered by hand.' : null);
      return found;
    } catch (err) {
      if (!probe?.signal.aborted && runtime === runtimeRef.current) setError(err instanceof Error ? err.message : String(err));
      return [];
    } finally {
      if (probe && discovery.current === probe) discovery.current = null;
    }
  }, []);

  const start = useCallback(async (deviceId: string) => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    const current = ++cameraOperation.current;
    setError(null);
    try {
      await traceCameraStep('vision.wait-for-previous', () => previousRuntimeUnload);
      if (current !== cameraOperation.current) return;
      const info = await traceCameraStep('vision.start', () => runtime.start(deviceId));
      if (current !== cameraOperation.current || !runtime.camera.active) return;
      setCameraLabel(info.label);
      setCameraDeviceId(deviceId || info.settings.deviceId || '');
      setCameraResolution(runtime.cameraResolution);
      // The lens correction describes this particular lens, so it can only be applied once we know
      // which one opened.
      const saved = loadSettings();
      runtime.setLensCalibration(lensForCamera(saved, info.label));
      const zoom = recoverLostBoard ? normalizeDigitalZoom(saved.digitalZoomByCamera[info.label] ?? 1) : 1;
      runtime.setDigitalZoom(zoom);
      setDigitalZoom(zoom);
      setCameraActive(true);
      onCameraActiveRef.current(true);
      // Prime the complete pipeline once without waiting for motion. When the model runs in a
      // worker, the preview and camera controls can be ready while the first inference is pending.
      const firstInference = traceCameraStep('vision.first-inference', () => runtime.infer('initial'));
      if (!backgroundInference) await firstInference;
      if (current === cameraOperation.current) syncZoom();
    } catch (err) {
      if (current !== cameraOperation.current) return;
      setCameraActive(false);
      const message = err instanceof Error ? err.message : String(err);
      setError(message);
      onCameraActiveRef.current(false, message);
    }
  }, [backgroundInference, recoverLostBoard, syncZoom]);

  /**
   * Open whichever camera this device used last, without being told which.
   *
   * The single way in. The button, a match starting and the owner's remote switch all arrive here,
   * which is what stops them drifting into three slightly different ways to open a camera. Returns
   * whether one actually opened — a caller that told somebody else it would has to know.
   */
  const startPreferred = useCallback(async (): Promise<boolean> => {
    const runtime = runtimeRef.current;
    if (!runtime) return false;
    const current = cameraOperation.current;
    const found = await listCameras();
    if (current !== cameraOperation.current || runtime !== runtimeRef.current) return false;
    if (found.length === 0) {
      // listCameras has already put the reason in `error`; it still has to travel, because a start
      // nobody sees fail is a start that looks like it worked.
      onCameraActiveRef.current(false, 'No camera available');
      return false;
    }
    const preferred = runtime.preferredCamera(found) ?? found[0];
    await start(preferred.deviceId);
    return runtime.camera.active;
  }, [listCameras, start]);

  const stop = useCallback(async () => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    const current = ++cameraOperation.current;
    discovery.current?.abort();
    await runtime.stop();
    if (current !== cameraOperation.current) return;
    setZoomRange(null);
    setFrame(null);
    setCameraResolution(null);
    setCameraActive(false);
    onCameraActiveRef.current(false);
  }, []);

  const applyZoom = useCallback(async (value: number) => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    setZoom(value);
    const applied = await runtime.camera.applyZoom(value);
    if (applied != null) setZoom(applied);
  }, []);

  const updateDigitalZoom = useCallback((value: number) => {
    const runtime = runtimeRef.current;
    if (!runtime?.camera.active) return;
    const zoom = normalizeDigitalZoom(value);
    runtime.setDigitalZoom(zoom);
    setDigitalZoom(zoom);
    setFrame(null);
    frameRef.current = null;
    const saved = loadSettings();
    saveSettings({ digitalZoomByCamera: { ...saved.digitalZoomByCamera, [runtime.camera.label]: zoom } });
  }, []);

  /** Dedicated scorers request capture at the model size. The iPad keeps its active stream. */
  const setModel = useCallback(async (model: string) => {
    const runtime = runtimeRef.current;
    if (!runtime || !MODELS[model]) return;
    setSettings(saveSettings({ model }));
    if (backgroundInference) {
      setError(null);
      setFrame(null);
      frameRef.current = null;
    }
    await runtime.setModel(model);
    if (backgroundInference) return;
    if (!runtime.camera.active) return;
    const current = cameraDeviceId || cameras.find((c) => c.label === runtime.camera.label)?.deviceId;
    await stop();
    // `startPreferred` rather than nothing when the lookup misses. It matches the open camera by
    // label against a list only `listCameras()` fills, so a page that never enumerated — or a
    // browser where the track's label and the device's differ — used to stop the camera here and
    // never bring it back, leaving a scoring device dark because somebody changed the model.
    if (current) await start(current);
    else await startPreferred();
  }, [backgroundInference, cameraDeviceId, cameras, start, startPreferred, stop]);

  const setThresholds = useCallback((next: { board?: number; tip?: number }) => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    const stored = saveSettings({
      ...(next.board !== undefined ? { boardThreshold: next.board } : {}),
      ...(next.tip !== undefined ? { tipThreshold: next.tip } : {}),
    });
    setSettings(stored);
    runtime.setThresholds({ board: stored.boardThreshold, tip: stored.tipThreshold });
  }, []);

  const setComputeOptions = useCallback((patch: Partial<VisionComputeOptions>): ScorerSettings => {
    const stored = saveSettings(patch);
    setSettings(stored);
    runtimeRef.current?.setComputeOptions(stored);
    return stored;
  }, []);

  const setBoardMask = useCallback((on: boolean): ScorerSettings => {
    const stored = saveSettings({ boardMask: on });
    setSettings(stored);
    runtimeRef.current?.setBoardMask(on);
    return stored;
  }, []);

  const setPeriodicBoardChecks = useCallback((enabled: boolean) => {
    setSettings(saveSettings({ periodicBoardChecks: enabled }));
    runtimeRef.current?.setPeriodicBoardChecks(enabled);
  }, []);

  const setLens = useCallback((value: number) => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    setSettings(setLensForCamera(runtime.camera.label, value));
    runtime.setLensCalibration(value);
  }, []);

  return {
    refs: { video },
    motion,
    activeTiles,
    runtimeRef,
    frameRef,
    ready,
    cameras,
    cameraLabel,
    cameraDeviceId,
    cameraResolution,
    cameraActive,
    status,
    frame,
    settings,
    zoomRange,
    zoom,
    digitalZoom,
    error,
    listCameras,
    start,
    startPreferred,
    stop,
    applyZoom,
    updateDigitalZoom,
    setModel,
    setThresholds,
    setComputeOptions,
    setBoardMask,
    setPeriodicBoardChecks,
    setLens,
    /**
     * Photograph a square of the board. Read through the ref rather than bound, because a still
     * request can arrive at any moment and must reach whatever runtime is current.
     */
    captureStill: (region: Region) => runtimeRef.current?.captureStill(region) ?? Promise.resolve(null),
    /** Whether the board has been located since the camera started. Lets a failed capture say why. */
    located: () => runtimeRef.current?.located ?? false,
    /** Point the live feed at a square of the board. Read through the ref for the same reason. */
    directVideo: (region: Region | null, transitionMs: number, resetMs: number) =>
      runtimeRef.current?.directVideo(region, transitionMs, resetMs),
    /**
     * One frame of the live feed and where the board is in it. The caller closes the frame — see
     * VisionRuntime.grabVideoFrame.
     */
    grabVideoFrame: (size: number, timestampUs: number, durationUs: number) =>
      runtimeRef.current?.grabVideoFrame(size, timestampUs, durationUs) ?? null,
    /** The element the publisher paces against, where the platform lets it. */
    videoElement: () => video.current,
  };
}
