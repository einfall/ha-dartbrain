import { useSyncExternalStore } from 'react';
import { validCallerId, type CallerManifest, type CallerLibraryEntry, type CallerLibraryState } from '../../shared/callerLibrary';
import { ACCESS_CHANGED_EVENT } from '../lib/visiblePolling';
import { errorText, settingsRequest } from '../components/dartbrain/settingsApi';

interface LibrarySnapshot extends CallerLibraryState { loading: boolean; error: string }
let snapshot: LibrarySnapshot = { callers: [], loading: true, error: '' };
const listeners = new Set<() => void>();
let current: { controller: AbortController; promise: Promise<void> } | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let failures = 0;
const manifests = new Map<string, CallerManifest>();
const manifestRequests = new Map<string, Promise<CallerManifest>>();

/** Large libraries are fetched on demand, once per revision, never in the progress poll. */
export function getCallerManifest(id: string, revision: string, mode: 'all' | 'playback' = 'all'): Promise<CallerManifest> {
  if (!validCallerId(id)) return Promise.reject(new Error('Ungültiges Stimmenpaket.'));
  const key = id + '/' + revision + '/' + mode;
  const saved = manifests.get(key);
  if (saved) return Promise.resolve(saved);
  const pending = manifestRequests.get(key);
  if (pending) return pending;
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout>;
  const deadline = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => {
      reject(new Error('Zeitüberschreitung beim Laden des Stimmenpakets. Bitte erneut versuchen.'));
      controller.abort();
    }, 10_000);
  });
  const download = settingsRequest<CallerManifest>('/callers/' + id + '/manifest' + (mode === 'playback' ? '?playback=1' : ''), {
    signal: controller.signal,
  });
  // Bound the shared request itself. A caller stopping only cancels its own wait, not a picker
  // that may also be using this same manifest request.
  const request = Promise.race([download, deadline]).then(({ data }) => {
    if (data.id !== id || data.revision !== revision) throw new Error('Das Stimmenpaket wurde inzwischen ersetzt. Bitte erneut auswählen.');
    manifests.set(key, data);
    while (manifests.size > 3) manifests.delete(manifests.keys().next().value!);
    return data;
  }).finally(() => { clearTimeout(timeout); manifestRequests.delete(key); });
  manifestRequests.set(key, request);
  return request;
}

function publish(next: LibrarySnapshot) { snapshot = next; for (const listener of listeners) listener(); }
function running() { return snapshot.callers.some(entry => entry.job?.status === 'queued' || entry.job?.status === 'running'); }
function schedule() {
  clearTimeout(timer);
  if (!listeners.size || document.hidden || !Number.isFinite(failures)) return;
  timer = setTimeout(() => void refreshCallerLibrary(), Math.min(60_000, (running() ? 750 : 5000) * 2 ** Math.min(failures, 4)));
}

/** Shared metadata cache. Audio files are read separately, only when an announcement plays. */
export function readCallerLibrary(): CallerLibraryEntry[] { return snapshot.callers; }
export function refreshCallerLibrary(): Promise<void> {
  clearTimeout(timer);
  if (current) return current.promise;
  const controller = new AbortController();
  const request = { controller, promise: Promise.resolve() };
  current = request;
  request.promise = settingsRequest<CallerLibraryState>('/callers', {
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
  }).then(({ data }) => {
    if (controller.signal.aborted) return;
    failures = 0;
    publish({ callers: data.callers, loading: false, error: '' });
  }).catch((error: unknown) => {
    if (controller.signal.aborted) return;
    const status = error && typeof error === 'object' && 'status' in error ? error.status : undefined;
    failures = status === 401 || status === 403 || status === 404 ? Infinity : failures + 1;
    publish({ ...snapshot, loading: false, error: errorText(error) });
  }).finally(() => {
    if (current !== request) return;
    current = undefined;
    schedule();
  });
  return request.promise;
}
function restart() { failures = 0; void refreshCallerLibrary(); }
function visibility() {
  if (document.hidden) { clearTimeout(timer); current?.controller.abort(); current = undefined; }
  else restart();
}
function subscribe(callback: () => void) {
  const first = listeners.size === 0;
  listeners.add(callback);
  if (first) {
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('online', restart);
    window.addEventListener(ACCESS_CHANGED_EVENT, restart);
    if (!document.hidden) restart();
  }
  return () => {
    listeners.delete(callback);
    if (!listeners.size) {
      clearTimeout(timer); current?.controller.abort(); current = undefined;
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('online', restart);
      window.removeEventListener(ACCESS_CHANGED_EVENT, restart);
    }
  };
}
const noopSubscribe = () => () => {};
export function useCallerLibrary(enabled = true) {
  const state = useSyncExternalStore(enabled ? subscribe : noopSubscribe, () => snapshot);
  return { ...state, refresh: refreshCallerLibrary };
}
