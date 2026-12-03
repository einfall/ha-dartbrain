export const CAMERA_PREVIEW_INTERVAL_MS = 100;

/** Static calibration images draw once per invalidation; live previews are capped at 10 fps. */
export function startCanvasPreview(source: HTMLCanvasElement, target: HTMLCanvasElement, live: boolean): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const paint = () => {
    clearTimeout(timer);
    if (stopped || document.hidden) return;
    if (source.width && source.height) {
      if (target.width !== source.width || target.height !== source.height) { target.width = source.width; target.height = source.height; }
      target.getContext('2d')?.drawImage(source, 0, 0);
    }
    if (live) timer = setTimeout(paint, CAMERA_PREVIEW_INTERVAL_MS);
  };
  document.addEventListener('visibilitychange', paint);
  paint();
  return () => { stopped = true; clearTimeout(timer); document.removeEventListener('visibilitychange', paint); };
}
