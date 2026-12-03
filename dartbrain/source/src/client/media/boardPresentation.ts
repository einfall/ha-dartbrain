import type { BoardReceiveMetrics } from './boardReceiveMetrics';

interface CanvasActivity { painted: number; bytes: Set<(count: number) => void> }
const canvases = new WeakMap<HTMLCanvasElement, CanvasActivity>();

/** Kept with the decoder-owned canvas; subscriptions exist only while that canvas is selected. */
export function registerVideoCanvas(canvas: HTMLCanvasElement) {
  const activity: CanvasActivity = { painted: 0, bytes: new Set() }; canvases.set(canvas, activity);
  return {
    received: (count: number) => { for (const listener of activity.bytes) listener(count); },
    painted: () => { activity.painted++; },
  };
}

function visible(element: HTMLElement): { showing: () => boolean; close: () => void } {
  let intersects = true;
  const observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
    intersects = entries[0]?.isIntersecting ?? false;
  }) : null;
  observer?.observe(element);
  return { showing: () => element.isConnected && !document.hidden && intersects,
    close: () => observer?.disconnect() };
}

/** Several decoder paints between compositor turns are one displayed picture, not several FPS. */
export function watchBoardCanvas(canvas: HTMLCanvasElement, metrics: BoardReceiveMetrics): () => void {
  const activity = canvases.get(canvas);
  if (!activity) return () => {};
  const visibility = visible(canvas);
  const received = (count: number) => metrics.receive(count);
  activity.bytes.add(received);
  // The held picture may belong to a prior selection or physical input. Only a subsequent paint
  // establishes a displayed frame in this new source window.
  let last = activity.painted;
  let raf = 0;
  const tick = () => {
    if (activity.painted > 0 && activity.painted !== last && visibility.showing()) metrics.present();
    last = activity.painted;
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => { activity.bytes.delete(received); cancelAnimationFrame(raf); visibility.close(); };
}

/** Count compositor-presented video frames, never a requested sensor or encoder frame rate. */
export function watchBoardVideo(video: HTMLVideoElement, metrics: BoardReceiveMetrics): () => void {
  const visibility = visible(video);
  let callback = 0;
  let last: number | undefined;
  let closed = false;
  const reset = () => { last = undefined; };
  document.addEventListener('visibilitychange', reset);
  if (typeof video.requestVideoFrameCallback === 'function') {
    const tick: VideoFrameRequestCallback = (_now, metadata) => {
      if (closed) return;
      const count = last === undefined ? 1 : metadata.presentedFrames - last;
      last = metadata.presentedFrames;
      if (visibility.showing()) metrics.present(count);
      callback = video.requestVideoFrameCallback(tick);
    };
    callback = video.requestVideoFrameCallback(tick);
    return () => { closed = true; video.cancelVideoFrameCallback?.(callback); visibility.close(); document.removeEventListener('visibilitychange', reset); };
  }
  // Older browsers expose presented frames as decoded minus dropped frames. With neither API,
  // retain the honest placeholder instead of treating a 60Hz animation loop as camera FPS.
  const tick = () => {
    const quality = video.getVideoPlaybackQuality?.();
    const count = quality ? quality.totalVideoFrames - quality.droppedVideoFrames : undefined;
    if (count !== undefined && last !== undefined && visibility.showing()) metrics.present(count - last);
    last = count; callback = requestAnimationFrame(tick);
  };
  callback = requestAnimationFrame(tick);
  return () => { closed = true; cancelAnimationFrame(callback); visibility.close(); document.removeEventListener('visibilitychange', reset); };
}
