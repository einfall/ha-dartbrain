/** One installation page's media lane: previews, caller clips and effect sounds never overlap. */
let tail: Promise<unknown> = Promise.resolve();
let queued = 0;
export function queueAudio<T>(task: () => Promise<T>, signal: AbortSignal): Promise<T | undefined> {
  if (signal.aborted || queued >= 32) return Promise.resolve(undefined);
  const at = Date.now(); queued++;
  const next = tail.catch(() => {}).then(async () => {
    if (signal.aborted || Date.now() - at > 30_000) return;
    return task();
  }).finally(() => { queued--; });
  tail = next;
  return next;
}
