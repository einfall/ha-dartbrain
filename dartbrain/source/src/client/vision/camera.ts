// Camera capture: opening one, remembering which, and holding its zoom.
//
// The constraints and the clamping were arrived at against real phones, so treat the numbers as
// measurements rather than preferences. A camera is remembered by **label** and not by deviceId,
// because deviceId is not stable across sessions.
//
// What is remembered lives in the scorer's settings rather than in keys of this module's own. The
// choice and its zoom are things a person made, sitting beside the lens calibration that is keyed
// the same way — and putting them there is what lets `resetSettings` clear them when somebody asks
// to set this phone up again.

import { cameraFrameRate } from '../lib/appConfig';
import { cameraDiagnostic, cameraDiagnosticError, traceCameraStep, watchCameraPreview } from '../lib/cameraDiagnostics';
import { loadSettings, saveSettings, setZoomForCamera, zoomForCamera } from '../lib/scorerStorage';

/** One camera the browser will let us open. */
export interface CameraChoice {
  deviceId: string;
  label: string;
}

/** What the platform will let us do with zoom, where it exposes it at all. */
export interface ZoomRange {
  min: number;
  max: number;
  step: number;
}

export interface Camera {
  start(deviceId: string, inputSize: number): Promise<{ label: string; settings: MediaTrackSettings }>;
  stop(): void;
  maximumShortSide(): number | null;
  zoomRange(): ZoomRange | null;
  applyZoom(value: number): Promise<number | null>;
  storedZoom(): number | null;
  readonly active: boolean;
  readonly label: string;
  readonly settings: MediaTrackSettings;
}

/**
 * Wait until an opened stream has produced a real picture.
 *
 * `play()` resolving only says playback started. Motion analysis and inference both need non-zero
 * frame dimensions, so letting camera startup finish before this point turns the first automatic
 * pass into a race against the device. The timeout makes a camera that opened but never delivers a
 * frame an actionable error instead of an indefinitely unprimed scorer.
 */
export function waitForCameraFrame(video: HTMLVideoElement, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(signal.reason);
  const hasFrame = () => video.videoWidth > 0 && video.videoHeight > 0 && video.readyState >= 2;
  if (hasFrame()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const events = ['loadeddata', 'canplay', 'playing', 'timeupdate'];
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('The camera opened but sent no picture.'));
    }, 5000);
    const done = () => {
      if (!hasFrame()) return;
      cleanup();
      resolve();
    };
    const abort = () => {
      cleanup();
      reject(signal?.reason);
    };
    const cleanup = () => {
      clearTimeout(timer);
      for (const event of events) video.removeEventListener(event, done);
      signal?.removeEventListener('abort', abort);
    };
    for (const event of events) video.addEventListener(event, done);
    signal?.addEventListener('abort', abort, { once: true });
  });
}

/** Require a newly decoded picture, not just readyState left over from a paused video. */
export function waitForFreshCameraFrame(video: HTMLVideoElement, timeoutMs = 2000): Promise<void> {
  const source = video.srcObject;
  const time = video.currentTime;
  const frames = video.getVideoPlaybackQuality?.().totalVideoFrames;
  return new Promise((resolve, reject) => {
    let callback: number | undefined;
    let settled = false;
    const ready = () => video.videoWidth > 0 && video.videoHeight > 0 && video.readyState >= 2;
    const cleanup = () => { settled = true; clearTimeout(deadline); clearInterval(poll); if (callback !== undefined) video.cancelVideoFrameCallback?.(callback); };
    const fail = (error: Error) => { cleanup(); reject(error); };
    const done = () => { cleanup(); resolve(); };
    const check = () => {
      if (settled) return;
      if (video.srcObject !== source || !source) { fail(new Error('Die Kameraverbindung hat sich geändert.')); return; }
      if (ready() && (video.currentTime > time || frames !== undefined && (video.getVideoPlaybackQuality?.().totalVideoFrames ?? frames) > frames)) done();
    };
    const deadline = setTimeout(() => fail(new Error('Kein aktuelles Kamerabild. Kamera starten oder Verbindung prüfen.')), timeoutMs);
    const poll = setInterval(check, 25);
    if (video.requestVideoFrameCallback) {
      const next = (_now: number, metadata: VideoFrameCallbackMetadata) => {
        if (settled) return;
        if (video.srcObject !== source) { check(); return; }
        if (ready() && metadata.mediaTime > time) done();
        else callback = video.requestVideoFrameCallback(next);
      };
      callback = video.requestVideoFrameCallback(next);
    }
    if (video.paused) void video.play().catch(() => fail(new Error('Die Kamerawiedergabe ist pausiert. Kamera erneut starten.')));
  });
}

/** A browser fullscreen/visibility transition may pause the inference element while its mirror keeps playing. */
function keepCameraPlaying(video: HTMLVideoElement): () => void {
  if (typeof document === 'undefined') return () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  const resume = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (disposed || document.hidden || !video.srcObject || !video.paused) return;
      cameraDiagnostic('video.resume-requested', { paused: true, videoTime: video.currentTime });
      void video.play().catch(() => { /* The next scan reports an actionable fresh-frame error. */ });
    }, 100);
  };
  const events = ['pause', 'webkitendfullscreen'];
  for (const event of events) video.addEventListener(event, resume);
  document.addEventListener('visibilitychange', resume);
  document.addEventListener('fullscreenchange', resume);
  return () => { disposed = true; clearTimeout(timer); for (const event of events) video.removeEventListener(event, resume); document.removeEventListener('visibilitychange', resume); document.removeEventListener('fullscreenchange', resume); };
}

/**
 * Constraints the browser does not agree on.
 *
 * `resizeMode`, `focusMode` and `zoom` are all real and all useful — sharp, square, centre-cropped
 * frames are what the model wants — but none of them is in the standard `MediaTrackConstraintSet`,
 * so they are declared here rather than cast away at each use.
 */
interface ScorerVideoConstraints extends MediaTrackConstraints {
  resizeMode?: string;
  focusMode?: { ideal: string };
  deviceId?: { exact: string };
}

interface ScorerCapabilities extends MediaTrackCapabilities {
  zoom?: { min: number; max: number; step?: number };
}

/** Maximum usable square side advertised by a track, or unknown where the browser omits it. */
export function maximumCameraShortSide(capabilities: MediaTrackCapabilities | undefined): number | null {
  const caps = capabilities as (ScorerCapabilities & {
    width?: { max?: number };
    height?: { max?: number };
  }) | undefined;
  const width = Number(caps?.width?.max);
  const height = Number(caps?.height?.max);
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) return null;
  return Math.min(width, height);
}

/** Whether the platform knows a constraint at all — the same non-standard set as above. */
function supports(constraint: 'focusMode'): boolean {
  return constraint in (navigator.mediaDevices?.getSupportedConstraints?.() ?? {});
}

/**
 * Prefer square capture at the model's input size, at the configured frame rate, with continuous
 * autofocus where supported. These are ideals: cameras commonly return a landscape mode instead.
 * Every vision consumer therefore applies the same centre-square crop in software as the fallback.
 */
export function buildCameraConstraints(inputSize: number): MediaStreamConstraints {
  const video: ScorerVideoConstraints = {
      width: { ideal: inputSize },
      height: { ideal: inputSize },
      aspectRatio: { ideal: 1 },
      frameRate: { ideal: cameraFrameRate() },
      resizeMode: 'crop-and-scale',
      ...(supports('focusMode') ? { focusMode: { ideal: 'continuous' } } : {}),
  };
  return { video, audio: false };
}

/** Read the currently visible inputs without opening a second camera on an active iPad. */
export async function enumerateCameras(): Promise<CameraChoice[]> {
  const devices = await traceCameraStep('devices.enumerate', () => navigator.mediaDevices.enumerateDevices());
  const inputs = devices.filter(device => device.kind === 'videoinput');
  cameraDiagnostic('devices.inputs', () => ({
    count: inputs.length,
    inputs: inputs.slice(0, 12).map(device => ({ label: device.label.slice(0, 80), hasDeviceId: !!device.deviceId })),
  }));
  return inputs.map((device, index) => ({ deviceId: device.deviceId, label: device.label || `Camera ${index + 1}` }));
}

export async function listCameras(signal?: AbortSignal): Promise<CameraChoice[]> {
  const controller = new AbortController();
  const cancel = () => controller.abort(new DOMException('Camera discovery cancelled.', 'AbortError'));
  if (signal?.aborted) cancel();
  signal?.addEventListener('abort', cancel, { once: true });
  const deadline = setTimeout(() => controller.abort(new Error('The camera did not respond.')), 20000);
  let probe: MediaStream | undefined;
  const release = () => {
    probe?.getTracks().forEach(track => track.stop());
    probe = undefined;
  };
  try {
    controller.signal.throwIfAborted();
    probe = await traceCameraStep('devices.probe', () => requestCamera({ video: true, audio: false }, controller.signal));
    controller.signal.throwIfAborted();
    cameraDiagnostic('devices.probe-track', () => ({ label: probe?.getVideoTracks()[0]?.label.slice(0, 80) }));
    controller.signal.addEventListener('abort', release, { once: true });
    // Safari can hide external inputs/labels again when the last track stops.
    return await cameraOperation(enumerateCameras, controller.signal);
  } finally {
    clearTimeout(deadline);
    signal?.removeEventListener('abort', cancel);
    controller.signal.removeEventListener('abort', release);
    release();
  }
}

/**
 * How a phone names the camera on its back. Both spellings are in the wild: iOS says "Back Camera",
 * Android's `camera2` labels say "facing back", and some desktop and tablet firmware says "rear".
 */
const BACK_CAMERA = /\b(back|rear)\b/i;

/**
 * The camera to open, matched by label — see `ScorerSettings.camera` for why not by deviceId.
 *
 * A stored choice always wins. With none, the back camera is the better guess than the first in the
 * list: a phone on a mount is pointed at the board with its back, and the browser tends to enumerate
 * the selfie camera first. **Only when exactly one camera says so** — a handset that reports a wide
 * and an ultra-wide rear lens is asking a question this cannot answer, so it falls through to the
 * first and lets somebody pick in setup.
 */
export function preferredCamera(cameras: CameraChoice[]): CameraChoice | null {
  const chosen = loadSettings().camera;
  const stored = cameras.find((c) => c.label === chosen);
  if (stored) return stored;

  const backs = cameras.filter((c) => BACK_CAMERA.test(c.label));
  return (backs.length === 1 ? backs[0] : null) ?? cameras[0] ?? null;
}

function cameraOperation<T>(run: () => Promise<T>, signal: AbortSignal, discard?: (result: T) => void): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    void run().then(result => {
      signal.removeEventListener('abort', abort);
      if (signal.aborted) discard?.(result);
      else resolve(result);
    }, error => {
      signal.removeEventListener('abort', abort);
      reject(error);
    });
  });
}

/** getUserMedia cannot be cancelled. Hand back control and close any stream delivered late. */
function requestCamera(constraints: MediaStreamConstraints, signal: AbortSignal): Promise<MediaStream> {
  return cameraOperation(() => navigator.mediaDevices.getUserMedia(constraints), signal,
    stream => stream.getTracks().forEach(track => track.stop()));
}

export function createCamera({ video }: { video: HTMLVideoElement }): Camera {
  let stopKeepingPlayback: (() => void) | undefined;
  let stream: MediaStream | null = null;
  let track: MediaStreamTrack | null = null;
  let label = '';
  let generation = 0;
  let startup: AbortController | null = null;
  let stopWatchingPreview: (() => void) | undefined;

  async function start(deviceId: string, inputSize: number) {
    stop();
    const opening = generation;
    const constraints = buildCameraConstraints(inputSize);
    const videoConstraints = constraints.video as ScorerVideoConstraints;
    videoConstraints.deviceId = { exact: deviceId };
    const controller = new AbortController();
    startup = controller;
    const { signal } = controller;
    const deadline = setTimeout(() => controller.abort(new Error('The camera did not respond.')), 12000);
    try {
      const opened = await traceCameraStep('camera.get-user-media', () => requestCamera(constraints, signal), {
        inputSize, frameRate: videoConstraints.frameRate,
      });
      if (signal.aborted) {
        opened.getTracks().forEach(t => t.stop());
        throw signal.reason;
      }
      stream = opened;
      track = stream.getVideoTracks()[0] ?? null;
      // "detail" asks the encoder to favour sharpness over smoothness — dart tips are small.
      if (track) track.contentHint = 'detail';
      label = track?.label ?? '';
      cameraDiagnostic('camera.track', () => {
        const { width, height, frameRate, facingMode } = track?.getSettings?.() ?? {};
        return { label: label.slice(0, 80), width, height, frameRate, facingMode, muted: track?.muted };
      });
      video.muted = true; video.playsInline = true;
      video.setAttribute?.('webkit-playsinline', '');
      video.srcObject = stream;
      stopKeepingPlayback = keepCameraPlaying(video);
      stopWatchingPreview = watchCameraPreview(video, track);
      // A stalled play() promise must not keep the camera controls busy indefinitely.
      void traceCameraStep('video.play', () => video.play()).catch(() => { /* The preview may still fill in. */ });
      await traceCameraStep('video.dimensions', () => waitForCameraFrame(video, signal));
      if (signal.aborted) throw signal.reason;
      saveSettings({ camera: label });
      return { label, settings: track?.getSettings?.() ?? {} };
    } catch (error) {
      if (opening === generation && stream) {
        cameraDiagnostic('video.no-picture', () => ({ ...cameraDiagnosticError(error), readyState: video.readyState }));
      }
      if (opening === generation) stop();
      throw error;
    } finally {
      clearTimeout(deadline);
      if (startup === controller) startup = null;
    }
  }

  function stop() {
    generation++;
    stopKeepingPlayback?.(); stopKeepingPlayback = undefined;
    startup?.abort(new Error('Camera startup cancelled.'));
    startup = null;
    stopWatchingPreview?.();
    stopWatchingPreview = undefined;
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    track = null;
    video.srcObject = null;
  }

  /** Largest square the selected track advertises, independent of the currently requested mode. */
  function maximumShortSide(): number | null {
    return maximumCameraShortSide(track?.getCapabilities?.());
  }

  /** Zoom range if the platform exposes it (Android Chrome does; iOS Safari mostly does not). */
  function zoomRange(): ZoomRange | null {
    const caps = track?.getCapabilities?.() as ScorerCapabilities | undefined;
    if (!caps || !caps.zoom) return null;
    return { min: caps.zoom.min, max: caps.zoom.max, step: caps.zoom.step || 0.1 };
  }

  async function applyZoom(value: number): Promise<number | null> {
    const range = zoomRange();
    if (!range || !track) return null;
    const clamped = Math.min(Math.max(Number(value), range.min), range.max);
    await track.applyConstraints({ advanced: [{ zoom: clamped } as MediaTrackConstraintSet] });
    setZoomForCamera(label, clamped);
    return clamped;
  }

  function storedZoom(): number | null {
    return zoomForCamera(loadSettings(), label);
  }

  return {
    start,
    stop,
    maximumShortSide,
    zoomRange,
    applyZoom,
    storedZoom,
    get active() { return !!stream; },
    get label() { return label; },
    get settings() { return track?.getSettings?.() ?? {}; },
  };
}
