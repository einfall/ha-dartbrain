import type { TipDetectorKey, TipDetectorState } from '../../shared/vision/detectorSettings';
import type { BoardTip, Keypoint } from '../../shared/vision/types';
import { scoreFromBoardCoords } from '../../shared/scoring';
import { matchBoardTips } from '../../shared/vision/tipAssociation';

export interface ExternalTipDetector {
  detect(input: CanvasImageSource): Promise<Keypoint[]>;
  release(): void | Promise<void>;
}

/** Experimental live tips must agree with the reference at the same physical position. */
export function corroboratedTipIndexes(native: BoardTip[], external: BoardTip[]): number[] {
  return [...matchBoardTips(native, external)].flatMap(([reference, candidate]) => {
    const tip = external[candidate];
    const original = native[reference];
    const miss = scoreFromBoardCoords(tip.x, tip.y).label === 'miss';
    return miss && scoreFromBoardCoords(original.x, original.y).label !== 'miss' ? [] : [candidate];
  }).sort((a, b) => a - b);
}

/** A detector change takes effect after a fresh clear board, so model drift cannot replay a dart. */
export class TipDetectorSelection {
  private selected: TipDetectorKey = 'dartbrain';
  private active: TipDetectorKey = 'dartbrain';
  private runner: ExternalTipDetector | null = null;
  private validated = false;
  private loading = false;
  private failed = false;
  private generation = 0;
  private frame = '';
  private emptyFrames = 0;

  constructor(private readonly changed: (state: TipDetectorState) => void,
    private readonly load: () => Promise<ExternalTipDetector> = async () => (await import('./dartscribe')).loadDartscribe()) {}

  get state(): TipDetectorState {
    return { active: this.active, status: this.failed ? (this.active === 'dartbrain' ? 'fallback' : 'recovering')
      : this.loading ? 'loading' : this.active !== this.selected ? 'waiting-for-clear' : 'ready' };
  }

  get pending(): boolean {
    return this.state.status === 'waiting-for-clear' || this.state.status === 'recovering';
  }

  get useExternal(): boolean { return this.active === 'dartscribe' && !this.failed; }
  get needsValidation(): boolean {
    return this.active === 'dartbrain' && this.selected === 'dartscribe' && !!this.runner && !this.validated && !this.failed;
  }
  get recovering(): boolean { return this.active === 'dartscribe' && this.failed; }

  select(key: TipDetectorKey) {
    if (this.selected === key) return;
    this.selected = key;
    if (this.active === 'dartbrain') this.failed = false;
    this.emptyFrames = 0;
    this.changed(this.state);
  }

  prepare() {
    if (this.selected !== 'dartscribe' || this.runner || this.loading || this.failed) return;
    const generation = this.generation;
    this.loading = true;
    this.changed(this.state);
    void this.load().then(async runner => {
      if (this.generation !== generation) { await runner.release(); return; }
      this.runner = runner;
    }).catch(() => {
      if (this.generation === generation && this.selected === 'dartscribe') this.failed = true;
    }).finally(() => {
      if (this.generation !== generation) return;
      this.loading = false;
      this.changed(this.state);
    });
  }

  detect(input: CanvasImageSource): Promise<Keypoint[]> { return this.runner!.detect(input); }

  async validate(input: CanvasImageSource) {
    const generation = this.generation;
    await this.detect(input);
    if (this.generation === generation) this.validated = true;
  }

  fail() {
    this.failed = true;
    this.emptyFrames = 0;
    this.changed(this.state);
  }

  observe(frame: string, empty: boolean) {
    if (this.frame === frame) return;
    this.frame = frame;
    const next = this.recovering ? 'dartbrain' : this.selected;
    if (next === this.active || (next === 'dartscribe' && (!this.validated || this.failed))) {
      this.emptyFrames = 0;
      return;
    }
    this.emptyFrames = empty ? this.emptyFrames + 1 : 0;
    if (this.emptyFrames < 2) return;
    this.active = next;
    this.emptyFrames = 0;
    this.changed(this.state);
  }

  reset() {
    this.generation++;
    void Promise.resolve(this.runner?.release()).catch(() => {});
    this.runner = null;
    this.validated = false;
    this.selected = 'dartbrain';
    this.active = 'dartbrain';
    this.loading = this.failed = false;
    this.frame = '';
    this.emptyFrames = 0;
    this.changed(this.state);
  }
}
