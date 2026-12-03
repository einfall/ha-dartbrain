import type { CameraTransmissionSample } from '../../shared/cameraTransmission';

const WINDOW_MS = 3000;
type ImageKind = 'video' | 'native' | 'preview' | 'stills' | 'calibration';
interface Transfer { at: number; bytes: number; kind: ImageKind; width: number; height: number; frames: number }

/** One camera runtime owns this counter. Only accepted image sends enter its bounded window. */
export class CameraTransmission {
  private transfers: Transfer[] = [];
  private connected = false;
  private camera: string | null = null;
  private startedAt: number;
  private epochId = 0;
  private listeners = new Set<() => void>();
  private snapshot: CameraTransmissionSample;
  constructor(private readonly now = () => performance.now(), private readonly epoch = () => Date.now()) {
    this.startedAt = now();
    this.snapshot = { connected: false, mode: 'idle', sampledAt: epoch(), windowMs: WINDOW_MS, bytesPerSecond: 0, fps: null, width: null, height: null };
  }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  getSnapshot = () => this.snapshot;
  start(): () => void {
    const timer = setInterval(() => this.sample(), 1000);
    return () => clearInterval(timer);
  }
  setConnected(connected: boolean): void {
    if (connected === this.connected) return;
    this.connected = connected;
    this.reset();
  }
  setCamera(identity: string | null): void {
    if (identity === this.camera) return;
    this.camera = identity;
    this.reset();
  }
  getEpoch = () => this.epochId;
  private reset() { this.epochId++; this.transfers = []; this.startedAt = this.now(); this.sample(); }
  record(kind: ImageKind, bytes: number, width: number, height: number, epoch = this.epochId, frames = 1): void {
    if (!Number.isSafeInteger(frames) || frames < (kind==='native'?0:1) || frames > 1000 || epoch !== this.epochId || !this.connected || !Number.isSafeInteger(bytes) || bytes <= 0 || bytes > 128 * 1024 * 1024
      || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0 || width > 16_384 || height > 16_384) return;
    const at = this.now();
    this.transfers = this.transfers.filter(item => at - item.at < WINDOW_MS);
    // At 240 fps this holds over sixteen seconds; the time window normally limits it first.
    if (this.transfers.length >= 4096) this.transfers.shift();
    this.transfers.push({ at, bytes, kind, width, height, frames });
  }
  /** Native RTP statistics are cumulative, so one sample may represent many actual frames. */
  recordNativeVideo(bytes: number, frames: number, width: number, height: number, epoch = this.epochId): void {
    this.record('native', bytes, width, height, epoch, frames);
  }
  /** Shared sample for local display and private owner snapshots; receivers never recalculate it. */
  sample(): CameraTransmissionSample {
    const now = this.now();
    this.transfers = this.transfers.filter(item => now - item.at < WINDOW_MS);
    // A reset can happen immediately before the one-second sampler fires. Pad that first
    // subsecond window with idle time instead of reporting a synthetic multi-thousand FPS spike.
    const windowMs = Math.max(1000, Math.min(WINDOW_MS, now - this.startedAt));
    const seconds = windowMs / 1000;
    const video = this.transfers.filter(item => item.kind === 'video');
    const native = this.transfers.filter(item => item.kind === 'native');
    const nativeFrames = native.reduce((sum,item)=>sum+item.frames,0);
    const live = nativeFrames > 0 ? native : video.length ? video : this.transfers.filter(item => item.kind === 'preview');
    const calibration = this.transfers.filter(item => item.kind === 'calibration');
    const mode = live.length ? 'live' : calibration.length ? 'calibration' : this.transfers.some(item=>item.kind==='stills') ? 'stills' : 'idle';
    const frame = live.at(-1) ?? calibration.at(-1) ?? this.transfers.at(-1);
    this.snapshot = { connected: this.connected, mode, sampledAt: this.epoch(), windowMs,
      bytesPerSecond: this.transfers.reduce((sum, item) => sum + item.bytes, 0) / seconds,
      fps: live.length ? live.reduce((sum,item)=>sum+item.frames,0) / seconds : null, width: frame?.width ?? null, height: frame?.height ?? null };
    for (const listener of this.listeners) listener();
    return this.snapshot;
  }
}
