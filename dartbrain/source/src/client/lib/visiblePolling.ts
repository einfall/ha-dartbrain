export const ACCESS_CHANGED_EVENT = 'dartbrain-access-changed';

export interface VisiblePoll {
  refresh: () => Promise<void>;
  stop: () => void;
}

/** UI reads only. This never pauses a recorder, inference runtime, or a server job. */
export function startVisiblePolling(read: (signal: AbortSignal) => Promise<void>, interval: number): VisiblePoll {
  let stopped = false;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let current: { controller: AbortController; promise: Promise<void> } | undefined;

  const cancel = () => {
    clearTimeout(timer);
    current?.controller.abort();
    current = undefined;
  };
  const refresh = (): Promise<void> => {
    clearTimeout(timer);
    if (stopped || document.hidden) return Promise.resolve();
    if (current) return current.promise;
    const controller = new AbortController();
    const run = { controller, promise: Promise.resolve() };
    current = run;
    run.promise = Promise.resolve().then(() => read(AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)])))
      .then(() => { if (!controller.signal.aborted) failures = 0; })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const status = error && typeof error === 'object' && 'status' in error ? error.status : undefined;
        // A new seat, reconnect, explicit refresh, or visibility transition can restore access.
        // Repeating the same forbidden request every few seconds cannot.
        failures = status === 401 || status === 403 || status === 404 ? Infinity : failures + 1;
      }).finally(() => {
        if (current !== run) return;
        current = undefined;
        if (!stopped && !document.hidden && Number.isFinite(failures)) {
          timer = setTimeout(() => void refresh(), Math.min(60_000, interval * 2 ** Math.min(failures, 5)));
        }
      });
    return run.promise;
  };
  const restart = () => { cancel(); failures = 0; void refresh(); };
  const visibility = () => { if (document.hidden) cancel(); else restart(); };
  document.addEventListener('visibilitychange', visibility);
  window.addEventListener('online', restart);
  window.addEventListener(ACCESS_CHANGED_EVENT, restart);
  void refresh();
  return {
    refresh,
    stop: () => {
      stopped = true;
      cancel();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('online', restart);
      window.removeEventListener(ACCESS_CHANGED_EVENT, restart);
    },
  };
}
