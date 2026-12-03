/** Camera-source samples. Payload bytes include DartBrain datachannel framing, not IP/TLS overhead. */
export interface CameraTransmissionSample {
  connected: boolean;
  mode: 'idle' | 'live' | 'stills' | 'calibration';
  sampledAt: number;
  windowMs: number;
  bytesPerSecond: number;
  fps: number | null;
  width: number | null;
  height: number | null;
}

export function validCameraTransmission(value: unknown): value is CameraTransmissionSample {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const sample = value as CameraTransmissionSample;
  const range = (n: unknown, min: number, max: number) => typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;
  const size = (n: unknown) => n === null || range(n, 1, 16_384);
  return typeof sample.connected === 'boolean' && ['idle', 'live', 'stills', 'calibration'].includes(sample.mode)
    && range(sample.sampledAt, 1, Number.MAX_SAFE_INTEGER) && range(sample.windowMs, 1, 10_000)
    && range(sample.bytesPerSecond, 0, 1_000_000_000) && size(sample.width) && size(sample.height)
    && (sample.mode === 'live' ? range(sample.fps, Number.MIN_VALUE, 1000) && sample.width !== null && sample.height !== null : sample.fps === null);
}

export function cameraTransmissionText(sample: CameraTransmissionSample): string {
  if (!sample.connected) return 'Nicht verbunden';
  if (sample.mode === 'idle') return 'Verbunden · kein Livestream';
  const rate = (sample.bytesPerSecond / 1_000_000).toLocaleString('de-DE', {
    minimumFractionDigits: 2, maximumFractionDigits: sample.bytesPerSecond > 0 && sample.bytesPerSecond < 10_000 ? 3 : 2,
  }) + ' MB/s';
  if (sample.mode === 'stills') return 'Nur Trefferfotos · ' + rate;
  if (sample.mode === 'calibration') return 'Kalibrierungsbild · ' + rate;
  return `Live · ${sample.width} × ${sample.height} · ${sample.fps!.toLocaleString('de-DE', { maximumFractionDigits: 1 })} FPS · ${rate}`;
}
