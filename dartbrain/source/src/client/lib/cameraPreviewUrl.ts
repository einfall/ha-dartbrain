// Keep this root a static API literal: the HA gateway rewrites JavaScript, but cannot rewrite a
// private preview URL arriving later in a native phone's WebSocket message.
const PREVIEW_ROOT = '/api/dartbrain/camera-preview/';
const RAW_PREVIEW = /^\/api\/dartbrain\/camera-preview\/([a-f0-9-]{36})$/;

export function cameraPreviewUrl(image: string): string {
  const raw = RAW_PREVIEW.exec(image);
  return raw ? PREVIEW_ROOT + raw[1] : image;
}
