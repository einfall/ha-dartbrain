import { CAMERA_DIAGNOSTIC_BATCH, CAMERA_DIAGNOSTIC_ENTRY_BYTES, CAMERA_DIAGNOSTIC_PATH, type CameraDiagnosticEntry } from '../../shared/cameraDiagnostics';

type Details = Record<string, unknown>;
const sessionSinks = new Set<(event: string, details?: Details) => void>();
let sessionScanPrefix = '';
export function subscribeSessionCameraDiagnostics(sink: (event: string, details?: Details) => void): () => void {
  sessionSinks.add(sink);
  sessionScanPrefix ||= Array.from(crypto.getRandomValues(new Uint8Array(8)), byte => byte.toString(16).padStart(2, '0')).join('');
  return () => { sessionSinks.delete(sink); };
}

type Status = 'off' | 'connecting' | 'connected' | 'unreachable';

let key: string | undefined;
let session = '';
let sequence = 0;
let scans = 0;
let probed = false;
let status: Status = 'off';
const listeners = new Set<() => void>();
const TAB_DEBUG_KEY = 'dartbrain.cameraDebugKey';
const pending: string[] = [];
const MAX_PENDING_EVENTS = 2048;
let discarded = 0;
let flushTimer: number | undefined;
let sending = false;

export function cameraDiagnosticsStatus(): Status {
  return status;
}

export function subscribeCameraDiagnostics(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function setStatus(next: Status): void {
  if (status === next) return;
  status = next;
  listeners.forEach(listener => listener());
}

export function startCameraDiagnostics(): void {
  let requestedKey = new URLSearchParams(window.location.hash.slice(1)).get('kamera-debug');
  try {
    requestedKey ??= sessionStorage.getItem(TAB_DEBUG_KEY) ?? localStorage.getItem(TAB_DEBUG_KEY);
    if (requestedKey && /^[a-f0-9]{32}$/.test(requestedKey)) localStorage.setItem(TAB_DEBUG_KEY, requestedKey);
  } catch { /* The fragment still works when storage is unavailable. */ }
  if (requestedKey && /^[a-f0-9]{32}$/.test(requestedKey)) {
    key = requestedKey;
    enableCameraDiagnostics();
  } else if (!probed && !session) {
    probed = true;
    void fetch(CAMERA_DIAGNOSTIC_PATH + '/status', { method: 'POST', credentials: 'omit', redirect: 'error' })
      .then(response => { if (response.status === 204) enableCameraDiagnostics(); })
      .catch(() => { /* An explicit debug link can still enable logging. */ });
  }
}

function enableCameraDiagnostics(): void {
  if (session) return;
  session = Array.from(crypto.getRandomValues(new Uint8Array(8)), byte => byte.toString(16).padStart(2, '0')).join('');
  setStatus('connecting');
  const media = navigator.mediaDevices;
  cameraDiagnostic('page.open', {
    browser: navigator.userAgent.slice(0, 256),
    secureContext: window.isSecureContext,
    crossOriginIsolated: window.crossOriginIsolated,
    getUserMedia: typeof media?.getUserMedia === 'function',
    enumerateDevices: typeof media?.enumerateDevices === 'function',
    webGpu: !!navigator.gpu,
  });
  void Promise.resolve().then(() => navigator.permissions?.query({ name: 'camera' } as PermissionDescriptor)).then(
    status => cameraDiagnostic('permission.camera', { state: status?.state ?? 'unavailable' }),
    () => cameraDiagnostic('permission.query-unavailable'),
  );
  document.addEventListener('visibilitychange', () => {
    cameraDiagnostic('page.visibility', { state: document.visibilityState });
    flushDiagnostics();
  });
  window.addEventListener('pagehide', () => {
    cameraDiagnostic('page.hide');
    flushDiagnostics();
  });
  window.addEventListener('online', flushDiagnostics);
  window.addEventListener('error', event => cameraDiagnostic('page.error', { name: event.error?.name ?? 'Error' }));
  window.addEventListener('unhandledrejection', event => cameraDiagnostic('page.rejection', { name: event.reason?.name ?? 'Error' }));
}

export function cameraDiagnostic(event: string, details?: Details | (() => Details)): void {
  if (!session && !sessionSinks.size) return;
  try {
    const value = typeof details === 'function' ? details() : details;
    for (const sink of sessionSinks) { try { sink(event, value); } catch { /* Logging never stops recognition. */ } }
    if (!session) return;
    const entry: CameraDiagnosticEntry = {
      session, sequence: ++sequence, elapsedMs: Math.round(performance.now()), event,
      details: value,
    };
    const encoded = JSON.stringify(entry);
    pending.push(new Blob([encoded]).size <= CAMERA_DIAGNOSTIC_ENTRY_BYTES ? encoded
      : JSON.stringify({ ...entry, details: { truncated: true } }));
    if (pending.length > MAX_PENDING_EVENTS) {
      pending.shift();
      discarded++;
    }
    scheduleFlush(250);
  } catch { /* A diagnostic field may be unavailable in this browser. */ }
}

/** A scan carries the same identifier in the browser log and on the scorer socket. */
export function cameraDiagnosticScanId(): string | undefined {
  return session || sessionSinks.size ? `${session || sessionScanPrefix}/${++scans}` : undefined;
}

function scheduleFlush(delay: number): void {
  if (flushTimer !== undefined || sending) return;
  flushTimer = window.setTimeout(flushDiagnostics, delay);
}

function flushDiagnostics(): void {
  if (flushTimer !== undefined) window.clearTimeout(flushTimer);
  flushTimer = undefined;
  if (sending || !pending.length) return;
  sending = true;
  // Keep the in-flight batch separate from the queue so that overflow cannot change what was sent.
  const batch = pending.splice(0, CAMERA_DIAGNOSTIC_BATCH);
  let retryDelay = 0;
  void fetch(CAMERA_DIAGNOSTIC_PATH, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(key && { 'X-Camera-Debug-Key': key }) },
    body: '[' + batch.join(',') + ']',
    credentials: 'omit',
    keepalive: true,
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
  }).then(response => {
    if (response.status !== 204) throw new Error('Camera diagnostic delivery failed');
    setStatus('connected');
    if (discarded) {
      cameraDiagnostic('diagnostics.queue-overflow', { discarded });
      discarded = 0;
    }
  }).catch(() => {
    pending.unshift(...batch);
    setStatus('unreachable');
    retryDelay = 1500;
  }).finally(() => {
    sending = false;
    if (pending.length) scheduleFlush(retryDelay);
  });
}

export function cameraDiagnosticError(error: unknown): Details {
  if (!(error instanceof Error)) return { name: 'UnknownError' };
  const { name, message, constraint } = error as Error & { constraint?: string };
  return { name, message: message.replace(/https?:\/\/[^\s]+|[a-f0-9]{32,}/gi, '[redacted]').slice(0, 240), constraint };
}

/** Log a pending operation even when Safari never settles the promise. */
export function traceCameraStep<T>(stage: string, run: () => Promise<T>, details?: Details): Promise<T> {
  if (!session) return run();
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  cameraDiagnostic(`${stage}.start`, details);
  const timer = window.setTimeout(() => cameraDiagnostic(`${stage}.waiting`, { ms: elapsed() }), 5000);
  return (async () => {
    try {
      const result = await run();
      cameraDiagnostic(`${stage}.done`, { ms: elapsed() });
      return result;
    } catch (error) {
      cameraDiagnostic(`${stage}.error`, { ms: elapsed(), ...cameraDiagnosticError(error) });
      throw error;
    } finally {
      window.clearTimeout(timer);
    }
  })();
}

export function watchCameraPreview(video: HTMLVideoElement, track: MediaStreamTrack | null): (() => void) | undefined {
  if (!session) return;
  const state = () => ({
    width: video.videoWidth, height: video.videoHeight, readyState: video.readyState,
    paused: video.paused, muted: track?.muted, trackState: track?.readyState, mediaError: video.error?.code,
  });
  const reportVideo = (event: Event) => cameraDiagnostic(`video.${event.type}`, state);
  const reportTrack = (event: Event) => cameraDiagnostic(`track.${event.type}`, state);
  const videoEvents = ['loadedmetadata', 'playing', 'waiting', 'stalled', 'error'];
  const trackEvents = ['mute', 'unmute', 'ended'];
  for (const event of videoEvents) video.addEventListener(event, reportVideo);
  for (const event of trackEvents) track?.addEventListener(event, reportTrack);
  const timer = typeof video.requestVideoFrameCallback === 'function'
    ? window.setTimeout(() => cameraDiagnostic('video.first-frame.waiting', state), 5000)
    : undefined;
  let frame: number | undefined;
  try {
    frame = video.requestVideoFrameCallback?.(() => {
      window.clearTimeout(timer);
      cameraDiagnostic('video.first-frame.presented', state);
    });
  } catch {
    window.clearTimeout(timer);
    cameraDiagnostic('video.first-frame.unavailable');
  }
  return () => {
    for (const event of videoEvents) video.removeEventListener(event, reportVideo);
    for (const event of trackEvents) track?.removeEventListener(event, reportTrack);
    window.clearTimeout(timer);
    if (frame !== undefined) video.cancelVideoFrameCallback?.(frame);
  };
}
