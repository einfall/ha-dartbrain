export interface PrivateCameraPreviewStart {
  type: 'camera_preview_start';
  deviceId: string;
  previewId: string;
}
export interface PrivateCameraPreviewStop {
  type: 'camera_preview_stop';
  deviceId: string;
  previewId: string;
}
export interface PrivateCameraPreviewSignal {
  type: 'camera_preview_signal';
  previewId: string;
  description?: { type: 'offer' | 'answer'; sdp: string };
  error?: string;
}
export interface PrivateCameraPreviewRequest {
  type: 'camera_preview_request';
  previewId: string;
  active: boolean;
}
export interface PrivateCameraPreviewRelay extends PrivateCameraPreviewSignal {
  deviceId: string;
}
export const PRIVATE_PREVIEW_LEASE_MS = 14000;
export function validPrivatePreviewId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value);
}
export function validPrivatePreviewSignal(value: unknown): value is PrivateCameraPreviewSignal {
  if (!value || typeof value !== 'object') return false;
  const s = value as PrivateCameraPreviewSignal;
  if (s.type !== 'camera_preview_signal' || !validPrivatePreviewId(s.previewId)) return false;
  if (s.error !== undefined)
    return typeof s.error === 'string' && s.error.length <= 200 && s.description === undefined;
  return (
    !!s.description &&
    ['offer', 'answer'].includes(s.description.type) &&
    typeof s.description.sdp === 'string' &&
    s.description.sdp.length > 0 &&
    s.description.sdp.length <= 12000
  );
}
