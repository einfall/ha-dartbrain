import { isRecognitionConfidence, sanitizeRecognitionDetails, sanitizeRecognitionModels, validTipDetector } from './vision/detectorSettings';

/** Safe camera telemetry for session logs; never accepts credentials, URLs or image data. */
export interface SessionDiagnosticEvent {
  event: string;
  sequence?: number;
  elapsedMs?: number;
  details?: Record<string, unknown>;
}
const events = new Set([
  'vision.scan-start', 'vision.scan-result', 'vision.scan-decision', 'vision.scan-error',
  'vision.scan-skipped', 'vision.model-status', 'vision.error', 'vision.motion-settled',
  'vision.tip-report', 'camera.track', 'camera.stop', 'camera.model-selected',
  'camera.calibration-confirmed', 'frame.dart-still', 'frame.dart-still.error',
  'capture.telemetry-dropped', 'video.resume-requested', 'effects.audio',
]);
const fields = new Set([
  'scanId', 'reason', 'decision', 'model', 'tipDetector', 'selectedTipDetector', 'activeTipDetector', 'tipDetectorQueried', 'tipConfidence', 'from', 'to', 'calibrating', 'waitingForClear',
  'hasFreshBoardFit', 'width', 'height', 'phase', 'audioState', 'audioClockMs', 'volume', 'readyState', 'paused', 'videoTime', 'cameraSession',
  'boardThreshold', 'tipThreshold', 'confirmationFrames', 'lensCalibration', 'digitalZoom', 'located',
  'geometrySource', 'geometryConfirmed', 'failure', 'ms', 'accelerator', 'preprocessMode',
  'confidentBoardPoints', 'emptyBoardVerified', 'name', 'constraint', 'status', 'tips',
  'rings', 'lens', 'dart', 'dartId', 'bytes', 'scoring', 'dropped', 'quietMs', 'quietFrames',
  'keypointsCount', 'keypointsOmitted', 'tipKeypointsCount', 'tipKeypointsOmitted', 'projectedTipsCount', 'projectedTipsOmitted',
]);
function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e12;
}
function vectors(value: unknown, length: number, max: number): number[][] | undefined {
  if (!Array.isArray(value)) return;
  return value.slice(0, max).filter((row): row is number[] =>
    Array.isArray(row) && row.length === length && row.every(finite));
}
export function sanitizeSessionDiagnostic(input: unknown): SessionDiagnosticEvent | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const row = input as Record<string, unknown>;
  if (typeof row.event !== 'string' || !events.has(row.event)) return null;
  const details: Record<string, unknown> = {};
  if (row.details && typeof row.details === 'object' && !Array.isArray(row.details)) {
    for (const [key, value] of Object.entries(row.details)) {
      if (key === 'confirmationFrames' && (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 3)) continue;
      if (key === 'phase' && !['state','unlock','started','skipped','error','recovery','finished'].includes(String(value))) continue;
      if (key === 'audioState' && !['running','suspended','closed','interrupted'].includes(String(value))) continue;
      if (key === 'audioClockMs' && (!finite(value) || value < 0)) continue;
      if (key === 'volume' && (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100)) continue;
      if ((key === 'tipDetector' || key === 'selectedTipDetector' || key === 'activeTipDetector') && !validTipDetector(value)) continue;
      if (key === 'tipDetectorQueried' && typeof value !== 'boolean') continue;
      if (key === 'tipConfidence' && !isRecognitionConfidence(value)) continue;
      if (key === 'recognition') {
        const models = sanitizeRecognitionDetails(value);
        if (models) details[key] = models;
      } else if (key === 'message' && typeof value === 'string') {
        details.message = value.slice(0, 400)
          .replace(/https?:\/\/[^\s]+|data:[^\s]+|(?:Bearer\s+|(?:token|password|api[_-]?key)\s*[=:]\s*)[^\s,;]+/gi, '[redacted]')
          .replace(/[a-z0-9+\/_-]{48,}/gi, '[redacted]').slice(0, 240);
      } else if (fields.has(key)) {
        if (typeof value === 'boolean' || finite(value)) details[key] = value;
        else if (typeof value === 'string' && value.length <= 120 && !/https?:|bearer\s|data:|[?&#=]/i.test(value)) details[key] = value;
      } else if (key === 'keypoints' || key === 'tipKeypointsAfterDedup') {
        const points = vectors(value, 4, key === 'keypoints' ? 16 : 6);
        if (points) {
          details[key] = points;
          const prefix = key === 'keypoints' ? 'keypoints' : 'tipKeypoints';
          details[prefix + 'Count'] = (value as unknown[]).length;
          details[prefix + 'Omitted'] = (value as unknown[]).length - points.length;
        }
      } else if (key === 'projectedTips' && Array.isArray(value)) {
        details.projectedTipsCount = value.length;
        const points = value.slice(0, 6).flatMap(point => {
          if (!point || typeof point !== 'object') return [];
          const { x, y, confidence, recognition } = point as Record<string, unknown>;
          const models = sanitizeRecognitionModels(recognition);
          return finite(x) && finite(y) && finite(confidence)
            ? [{ x, y, confidence, ...(models && { recognition: models }) }]
            : [];
        });
        details[key] = points;
        details.projectedTipsOmitted = value.length - points.length;
      }
    }
  }
  const event: SessionDiagnosticEvent = { event: row.event,
    ...(finite(row.sequence) && Number.isSafeInteger(row.sequence) && row.sequence >= 0 ? { sequence: row.sequence } : {}),
    ...(finite(row.elapsedMs) && row.elapsedMs >= 0 ? { elapsedMs: row.elapsedMs } : {}), details };
  return new TextEncoder().encode(JSON.stringify(event)).byteLength <= 3072 ? event : { ...event, details: { dropped: 1 } };
}
