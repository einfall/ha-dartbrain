export const CAMERA_DIAGNOSTIC_PATH = '/api/dartbrain/camera-debug';
export const CAMERA_DIAGNOSTIC_BATCH = 8;
export const CAMERA_DIAGNOSTIC_ENTRY_BYTES = 6 * 1024;

export interface CameraDiagnosticEntry {
  session: string;
  sequence: number;
  elapsedMs?: number;
  event: string;
  details?: Record<string, unknown>;
}
