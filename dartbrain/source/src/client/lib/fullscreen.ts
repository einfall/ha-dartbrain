/** DOM element fullscreen only. Never call a video's native-player fullscreen method. */
interface WebKitDocument extends Document {
  webkitFullscreenElement?: Element | null;
  webkitCurrentFullScreenElement?: Element | null;
  webkitIsFullScreen?: boolean;
  webkitFullscreenEnabled?: boolean;
  webkitExitFullscreen?: () => void | Promise<void>;
  webkitCancelFullScreen?: () => void | Promise<void>;
}
interface WebKitRoot extends HTMLElement {
  webkitRequestFullscreen?: () => void | Promise<void>;
}

export function nativeFullscreen(document: Document) {
  const doc = document as WebKitDocument;
  const root = doc.documentElement as WebKitRoot;
  const standardActive = Boolean(doc.fullscreenElement);
  const webkitActive = Boolean(doc.webkitFullscreenElement || doc.webkitCurrentFullScreenElement || doc.webkitIsFullScreen);
  const webkitExit = doc.webkitExitFullscreen ?? doc.webkitCancelFullScreen;
  const request = typeof root.requestFullscreen === 'function' && typeof doc.exitFullscreen === 'function' && doc.fullscreenEnabled !== false
    ? () => root.requestFullscreen({ navigationUI: 'hide' })
    : typeof root.webkitRequestFullscreen === 'function' && typeof webkitExit === 'function' && doc.webkitFullscreenEnabled !== false
      ? () => root.webkitRequestFullscreen!() : null;
  const exit = standardActive && typeof doc.exitFullscreen === 'function'
    ? () => doc.exitFullscreen()
    : webkitActive && typeof webkitExit === 'function' ? () => webkitExit.call(doc) : null;
  return { active: standardActive || webkitActive, request, exit };
}
