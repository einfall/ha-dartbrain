import type { ExternalTipDetectorKey, LocalAlternativeModelKey, TipDetectorKey, TipDetectorState } from '../../shared/vision/detectorSettings';
import type { BoardTip, Keypoint, Point2D } from '../../shared/vision/types';
import { REPEAT_FILTER_RADIUS } from '../../shared/vision/constants';
import { scoreFromBoardCoords } from '../../shared/scoring';
import { matchBoardTips } from '../../shared/vision/tipAssociation';

const liveInferenceBudgetMs = 2_500;
const validationBudgetMs = 8_000;

interface ExternalTipDetector {
  detect(input: CanvasImageSource, threshold?: number): Promise<Keypoint[]>;
  release(): void | Promise<void>;
}

interface ProjectedTips {
  tips: BoardTip[];
  imageTips: Point2D[];
}

/** Limit positional changes to the same field and well inside the repeat suppression radius. */
export function refineLiveTips(native: ProjectedTips, external: ProjectedTips): ProjectedTips {
  const matches = matchBoardTips(native.tips, external.tips);
  const tips = [...native.tips];
  const imageTips = [...native.imageTips];
  for (const [index, candidate] of matches) {
    const original = native.tips[index];
    const proposed = external.tips[candidate];
    if (Math.hypot(original.x - proposed.x, original.y - proposed.y) > REPEAT_FILTER_RADIUS / 3) continue;
    if (scoreFromBoardCoords(original.x, original.y).label !== scoreFromBoardCoords(proposed.x, proposed.y).label) continue;
    tips[index] = {
      ...original, x: proposed.x, y: proposed.y,
      ...(original.recognition && { recognition: { ...original.recognition, tipConfidence: proposed.confidence } }),
    };
    imageTips[index] = external.imageTips[candidate];
  }
  return { tips, imageTips };
}

async function loadDetector(key: ExternalTipDetectorKey): Promise<ExternalTipDetector> {
  if (key === 'dartscribe') return (await import('./dartscribe')).loadDartscribe();
  return (await import('./localAlternativeModels')).loadLocalAlternativeModel(key);
}

/** Keep at most one external runner. Retire it on a clear board before warming another one. */
export class TipDetectorSelection {
  private selected: TipDetectorKey = 'dartbrain';
  private active: TipDetectorKey = 'dartbrain';
  private runner: ExternalTipDetector | null = null;
  private running = new WeakMap<ExternalTipDetector, Promise<Keypoint[]>>();
  private validated = false;
  private loading = false;
  private failed = false;
  private retryAfterRecovery = false;
  private generation = 0;
  private frame = '';
  private emptyFrames = 0;

  constructor(private readonly changed: (state: TipDetectorState) => void,
    private readonly load: (key: ExternalTipDetectorKey) => Promise<ExternalTipDetector> = loadDetector) {}

  get requested(): TipDetectorKey { return this.selected; }

  get state(): TipDetectorState {
    return { active: this.active, status: this.failed ? (this.active === 'dartbrain' ? 'fallback' : 'recovering')
      : this.loading ? 'loading' : this.active !== this.selected ? 'waiting-for-clear' : 'ready' };
  }

  get pending(): boolean {
    return this.state.status === 'waiting-for-clear' || this.state.status === 'recovering';
  }

  get useExternal(): boolean { return this.active !== 'dartbrain' && !this.failed; }
  get needsValidation(): boolean {
    return this.active === 'dartbrain' && this.runner !== null && !this.validated && !this.failed;
  }
  get recovering(): boolean { return this.active !== 'dartbrain' && this.failed; }

  select(key: TipDetectorKey) {
    if (this.selected === key) return;
    this.selected = key;
    if (this.active === 'dartbrain') {
      this.retireRunner();
      this.failed = false;
    }
    this.emptyFrames = 0;
    this.changed(this.state);
  }

  fileAvailable(key: LocalAlternativeModelKey) {
    if (this.active === 'dartbrain' && this.selected === key && this.failed) this.fileChanged(key, true);
  }

  fileChanged(key: LocalAlternativeModelKey, present: boolean) {
    if (this.active === key) {
      this.retryAfterRecovery = present;
      this.fail();
    }
    else if (this.active === 'dartbrain' && this.selected === key) {
      this.retireRunner();
      this.failed = !present;
      this.emptyFrames = 0;
      this.changed(this.state);
    }
  }

  prepare() {
    const key = this.selected;
    if (this.active !== 'dartbrain' || key === 'dartbrain' || this.runner || this.loading || this.failed) return;
    const generation = this.generation;
    this.loading = true;
    this.changed(this.state);
    void this.load(key).then(async runner => {
      if (this.generation !== generation) { await runner.release(); return; }
      this.runner = runner;
    }).catch(() => {
      if (this.generation === generation) this.failed = true;
    }).finally(() => {
      if (this.generation !== generation) return;
      this.loading = false;
      this.changed(this.state);
    });
  }

  private infer(input: CanvasImageSource, budgetMs: number, threshold?: number): Promise<Keypoint[]> {
    const runner = this.runner;
    if (!runner || this.running.has(runner)) throw new Error('Das Zusatzmodell ist noch nicht bereit.');
    const deadline = performance.now() + budgetMs;
    // The implementations consume the source synchronously in preprocessing and own their
    // input tensors. Keep the runner unavailable until the real task settles.
    const task = Promise.resolve().then(() => runner.detect(input, threshold));
    this.running.set(runner, task);
    return new Promise((resolve, reject) => {
      const timeout = () => reject(new Error('Das Zusatzmodell hat nicht rechtzeitig geantwortet.'));
      const timer = setTimeout(timeout, budgetMs);
      const finish = () => { this.running.delete(runner); clearTimeout(timer); };
      void task.then(points => {
        finish();
        if (performance.now() >= deadline) timeout();
        else resolve(points);
      }, error => {
        finish();
        reject(error);
      });
    });
  }

  detect(input: CanvasImageSource, threshold: number): Promise<Keypoint[]> {
    return this.infer(input, liveInferenceBudgetMs, threshold);
  }

  async validate(input: CanvasImageSource) {
    const generation = this.generation;
    try {
      await this.infer(input, validationBudgetMs);
      if (this.generation === generation) this.validated = true;
    } catch (error) {
      if (this.generation === generation) throw error;
    }
  }

  fail() {
    this.failed = true;
    this.emptyFrames = 0;
    this.changed(this.state);
  }

  observe(frame: string, empty: boolean) {
    if (this.frame === frame) return;
    this.frame = frame;
    const switching = this.active === 'dartbrain'
      ? this.selected !== 'dartbrain' && this.validated && !this.failed
      : this.active !== this.selected || this.failed;
    this.emptyFrames = switching && empty ? this.emptyFrames + 1 : 0;
    if (this.emptyFrames < 2) return;
    this.emptyFrames = 0;
    if (this.active === 'dartbrain') this.active = this.selected;
    else {
      this.failed = this.failed && this.active === this.selected && !this.retryAfterRecovery;
      this.retryAfterRecovery = false;
      this.active = 'dartbrain';
      this.retireRunner();
    }
    this.changed(this.state);
  }

  private retireRunner() {
    this.generation++;
    const runner = this.runner;
    this.runner = null;
    if (runner) {
      const release = async () => {
        try { await runner.release(); }
        catch { /* The failed interpreter is already retired. */ }
      };
      const running = this.running.get(runner);
      if (running) void running.then(release, release);
      else void release();
    }
    this.validated = this.loading = false;
  }

  reset() {
    this.retireRunner();
    this.selected = this.active = 'dartbrain';
    this.failed = this.retryAfterRecovery = false;
    this.frame = '';
    this.emptyFrames = 0;
    this.changed(this.state);
  }
}
