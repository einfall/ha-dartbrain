import { matchBoardTips } from '../../shared/vision/tipAssociation';
import { REPEAT_FILTER_RADIUS } from '../../shared/vision/constants';
import { scoreFromBoardCoords } from '../../shared/scoring';
import type { BoardTip, RecognitionUncertainty } from '../../shared/vision/types';

interface TrackedTip { anchor: BoardTip; observed: BoardTip }
interface Candidate {
  tip: BoardTip;
  strong: number;
  supported: number;
  alwaysStrong: boolean;
  observations: number;
  fieldConflict: boolean;
}

const field = ({ x, y }: BoardTip) => scoreFromBoardCoords(x, y).label;
export interface StableObservation {
  tips: BoardTip[];
  ready: boolean;
  /** Indices in the current high-confidence input, or null for retained invisible tips. */
  imageIndexes: number[] | null;
  uncertainty: RecognitionUncertainty | null;
}

/**
 * Camera-side confirmation, never a scoring or confidence override. Published coordinates stay
 * anchored until a verified takeout; only the private observation follows small localisation drift.
 * Weak points can keep an existing dart visible or request review, but cannot create a scored dart.
 */
export class TipStability {
  private tracked: TrackedTip[] = [];
  private candidates: Candidate[] = [];
  private emptyFrames = 0;
  private pending = false;
  private lastFrame: string | number | undefined;
  private uncertainty: RecognitionUncertainty | null = null;

  get hasCandidate(): boolean { return this.pending; }

  reobservedTips(tips: BoardTip[]): BoardTip[] {
    return [...matchBoardTips(this.tracked.map(item => item.observed), tips).values()].map(index => tips[index]);
  }

  clearCandidate(): void {
    this.candidates = [];
    this.emptyFrames = 0;
    this.pending = false;
  }

  observe(strong: BoardTip[], all: BoardTip[], emptyVerified: boolean, frames: number, threshold: number, frame?: string | number): StableObservation {
    if (frame !== undefined && frame === this.lastFrame) return { tips: this.tracked.map(item => ({ ...item.anchor })), ready: false, imageIndexes: null, uncertainty: this.uncertainty };
    this.lastFrame = frame;
    const knownPositions = this.tracked.map(item => item.observed);
    const strongMatches = matchBoardTips(knownPositions, strong);
    const matchedStrong = new Set(strongMatches.values());
    // Update private positions only from accepted-quality sightings, never move the scored anchor.
    for (const [old, current] of strongMatches) this.tracked[old].observed = strong[current];
    const allMatches = matchBoardTips(this.tracked.map(item => item.observed), all);
    const matchedAll = new Set(allMatches.values());
    const newStrong = strong.filter((_, index) => !matchedStrong.has(index));
    const newAll = all.filter((_, index) => !matchedAll.has(index));
    const oldMatches = matchBoardTips(this.candidates.map(item => item.tip), newAll);
    const previousByCurrent = new Map([...oldMatches].map(([old, current]) => [current, this.candidates[old]]));
    const newStrongMatches = new Set(matchBoardTips(newAll, newStrong).keys());
    const coexist = strongMatches.size === this.tracked.length;
    // Occlusion can lower the confidence of an older dart as a new one lands. A tight,
    // same-field re-sighting of that known tip independently confirms it is still there.
    const supportedCoexistence = this.tracked.every(({ observed }, index) => {
      const current = allMatches.get(index);
      if (current === undefined) return false;
      const tip = all[current];
      return tip.confidence >= threshold
        || (Math.hypot(tip.x - observed.x, tip.y - observed.y) < REPEAT_FILTER_RADIUS && field(tip) === field(observed));
    });
    this.candidates = newAll.map((tip, index) => {
      const previous = previousByCurrent.get(index);
      const acceptedQuality = newStrongMatches.has(index);
      const alwaysStrong = acceptedQuality && (previous?.alwaysStrong ?? true);
      // Nearby points can belong to different beds. The position association follows the
      // same dart candidate, while its score needs fresh observations of the same field.
      const fieldChanged = previous !== undefined && field(previous.tip) !== field(tip);
      return {
        tip,
        strong: acceptedQuality && (frames === 1 || coexist) ? (fieldChanged ? 0 : previous?.strong ?? 0) + 1 : 0,
        // A confidence swap cannot promote a previously weak candidate. A consistently
        // strong new tip needs an extra frame when the old darts are only weakly visible.
        supported: alwaysStrong && supportedCoexistence ? (fieldChanged ? 0 : previous?.supported ?? 0) + 1 : 0,
        alwaysStrong,
        observations: (previous?.observations ?? 0) + 1,
        fieldConflict: Boolean(previous?.fieldConflict || (fieldChanged && previous?.strong && acceptedQuality)),
      };
    });
    let added = false;
    this.candidates = this.candidates.filter(candidate => {
      if (candidate.strong < frames && candidate.supported < frames + 1) return true;
      this.tracked.push({ anchor: { ...candidate.tip }, observed: { ...candidate.tip } });
      added = true;
      return false;
    });
    // A weak re-sighting of a KNOWN dart prevents a false takeout during a confidence dip.
    // Unmatched background points must not hold the completed visit open indefinitely.
    const empty = strong.length === 0 && emptyVerified
      && (all.length === 0 || (this.tracked.length > 0 && allMatches.size === 0));
    this.emptyFrames = empty ? this.emptyFrames + 1 : 0;
    const confirmedEmpty = this.emptyFrames >= 2;
    if (confirmedEmpty) {
      this.tracked = [];
      this.candidates = [];
    }
    const unresolved = this.candidates.filter(candidate => candidate.observations >= Math.max(2, frames)
      && (candidate.tip.confidence < threshold || !coexist || candidate.fieldConflict));
    const warning = unresolved.sort((a, b) => b.tip.confidence - a.tip.confidence)[0];
    this.uncertainty = warning ? {
      confidence: warning.tip.confidence, threshold,
      reason: warning.tip.confidence < threshold ? 'low-confidence' : warning.fieldConflict ? 'field-conflict' : 'ambiguous',
    } : null;
    this.pending = !confirmedEmpty && (this.candidates.length > 0 || empty);
    const visible = matchBoardTips(this.tracked.map(item => item.observed), strong);
    const visibleIndexes = [...visible.keys()].sort((a, b) => a - b);
    return {
      tips: visible.size ? visibleIndexes.map(index => ({ ...this.tracked[index].anchor })) : this.tracked.map(item => ({ ...item.anchor })),
      imageIndexes: visible.size ? visibleIndexes.map(index => visible.get(index)!) : confirmedEmpty ? [] : null,
      ready: confirmedEmpty || added || (!empty && this.tracked.length > 0 && newStrong.length === 0),
      uncertainty: this.uncertainty,
    };
  }
}
