export interface BoardReceiveSample { fps: number | null; bytesPerSecond: number | null; local: boolean }
const WINDOW_MS = 3000;
let nextMeterId = 0;

/** A viewer's short window. It deliberately knows nothing about a camera's send-side counters. */
export class BoardReceiveMetrics {
  readonly id = ++nextMeterId;
  private frames: { at: number; count: number }[] = [];
  private bytes: { at: number; count: number }[] = [];
  private sawFrame = false;
  private sawBytes = false;
  private started: number;
  readonly startedAtEpoch: number;
  private listeners = new Set<() => void>();
  private snapshot: BoardReceiveSample;
  constructor(readonly local: boolean, private now = () => performance.now(), epoch = () => Date.now()) {
    this.started = now(); this.startedAtEpoch = epoch();
    this.snapshot = { local, fps: null, bytesPerSecond: null };
  }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  getSnapshot = () => this.snapshot;
  present(count = 1): void {
    if (!Number.isSafeInteger(count) || count < 1 || count > 1000) return;
    this.sawFrame = true; this.frames.push({ at: this.now(), count });
    this.prune();
  }
  receive(count: number): void {
    if (this.local || !Number.isSafeInteger(count) || count < 1 || count > 128 * 1024 * 1024) return;
    this.sawBytes = true; this.bytes.push({ at: this.now(), count }); this.prune();
  }
  private prune(): void {
    const edge = this.now() - WINDOW_MS;
    this.frames = this.frames.filter(item => item.at > edge).slice(-4096);
    this.bytes = this.bytes.filter(item => item.at > edge).slice(-4096);
  }
  sample(): BoardReceiveSample {
    this.prune();
    // Pad the first second, so starting just before a sampling tick cannot manufacture a burst.
    const seconds = Math.max(1000, Math.min(WINDOW_MS, this.now() - this.started)) / 1000;
    this.snapshot = { local: this.local,
      fps: this.sawFrame ? this.frames.reduce((sum, item) => sum + item.count, 0) / seconds : null,
      bytesPerSecond: this.local ? this.sawFrame ? 0 : null
        : this.sawBytes ? this.bytes.reduce((sum, item) => sum + item.count, 0) / seconds : null };
    for (const listener of this.listeners) listener();
    return this.snapshot;
  }
}

export function boardReceiveLabels(sample: BoardReceiveSample): [string, string] {
  const fps = sample.fps === null ? '–' : sample.fps.toLocaleString('de-DE', {
    minimumFractionDigits: sample.fps < 10 ? 1 : 0, maximumFractionDigits: 1,
  }) + ' FPS';
  const rate = sample.bytesPerSecond === null ? '–' : sample.local ? 'Lokal · 0 MB/s'
    : (sample.bytesPerSecond / 1_000_000).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' MB/s';
  return [fps, rate];
}
