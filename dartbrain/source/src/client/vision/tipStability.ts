import { THROW_WINDOW_DART_RADIUS } from '../../shared/vision/constants';
import { scoreFromBoardCoords } from '../../shared/scoring';
import type { BoardTip, RecognitionUncertainty } from '../../shared/vision/types';

interface TrackedTip { anchor: BoardTip; observed: BoardTip }
interface Candidate { tip: BoardTip; strong: number; observations: number; fieldConflict: boolean }
export interface StableObservation {
  tips: BoardTip[];
  ready: boolean;
  /** Indices in the current high-confidence input, or null for retained invisible tips. */
  imageIndexes: number[] | null;
  uncertainty: RecognitionUncertainty | null;
}

/** One-to-one associations preserve neighbouring darts; a prediction cannot consume two tracks. */
function associations(previous: BoardTip[], current: BoardTip[]): Map<number, number> {
  // Min-cost maximum matching, rather than prediction-order matching: the exact old tip must win
  // over a close new neighbour, without losing a valid second assignment in a crowded group.
  interface Edge { to: number; reverse: number; capacity: number; cost: number }
  const sink = previous.length + current.length + 1;
  const graph: Edge[][] = Array.from({ length: sink + 1 }, () => []);
  const connect = (from: number, to: number, cost: number): Edge => {
    const edge = { to, reverse: graph[to].length, capacity: 1, cost };
    graph[from].push(edge);
    graph[to].push({ to: from, reverse: graph[from].length - 1, capacity: 0, cost: -cost });
    return edge;
  };
  previous.forEach((_, old) => connect(0, old + 1, 0));
  current.forEach((_, index) => connect(previous.length + index + 1, sink, 0));
  const possible: { old: number; current: number; edge: Edge }[] = [];
  previous.forEach((old, i) => current.forEach((tip, j) => {
    const distance = Math.hypot(tip.x - old.x, tip.y - old.y);
    if (distance < THROW_WINDOW_DART_RADIUS) possible.push({ old: i, current: j,
      edge: connect(i + 1, previous.length + j + 1, distance) });
  }));
  while (true) {
    const distances = Array<number>(sink + 1).fill(Infinity);
    const paths: { node: number; edge: number }[] = [];
    distances[0] = 0;
    for (let pass = 0; pass <= sink; pass++) {
      let changed = false;
      graph.forEach((edges, node) => edges.forEach((edge, index) => {
        if (edge.capacity && distances[node] + edge.cost < distances[edge.to] - 1e-7) {
          distances[edge.to] = distances[node] + edge.cost;
          paths[edge.to] = { node, edge: index };
          changed = true;
        }
      }));
      if (!changed) break;
    }
    if (!paths[sink]) break;
    for (let node = sink; node !== 0;) {
      const path = paths[node];
      const edge = graph[path.node][path.edge];
      edge.capacity = 0;
      graph[node][edge.reverse].capacity = 1;
      node = path.node;
    }
  }
  return new Map(possible.filter(item => item.edge.capacity === 0).map(item => [item.old, item.current]));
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

  clearCandidate(): void {
    this.candidates = [];
    this.emptyFrames = 0;
    this.pending = false;
  }

  observe(strong: BoardTip[], all: BoardTip[], emptyVerified: boolean, frames: number, threshold: number, frame?: string | number): StableObservation {
    if (frame !== undefined && frame === this.lastFrame) return { tips: this.tracked.map(item => ({ ...item.anchor })), ready: false, imageIndexes: null, uncertainty: this.uncertainty };
    this.lastFrame = frame;
    const knownPositions = this.tracked.map(item => item.observed);
    const strongMatches = associations(knownPositions, strong);
    const matchedStrong = new Set(strongMatches.values());
    // Update private positions only from accepted-quality sightings, never move the scored anchor.
    for (const [old, current] of strongMatches) this.tracked[old].observed = strong[current];
    const allMatches = associations(this.tracked.map(item => item.observed), all);
    const matchedAll = new Set(allMatches.values());
    const newStrong = strong.filter((_, index) => !matchedStrong.has(index));
    const newAll = all.filter((_, index) => !matchedAll.has(index));
    const oldMatches = associations(this.candidates.map(item => item.tip), newAll);
    const previousByCurrent = new Map([...oldMatches].map(([old, current]) => [current, this.candidates[old]]));
    const newStrongMatches = new Set(associations(newAll, newStrong).keys());
    const coexist = strongMatches.size === this.tracked.length;
    this.candidates = newAll.map((tip, index) => {
      const previous = previousByCurrent.get(index);
      const acceptedQuality = newStrongMatches.has(index);
      // Nearby points can belong to different beds. The position association follows the
      // same dart candidate, while its score needs fresh observations of the same field.
      const fieldChanged = previous !== undefined && scoreFromBoardCoords(previous.tip.x, previous.tip.y).label
        !== scoreFromBoardCoords(tip.x, tip.y).label;
      return {
        tip,
        strong: acceptedQuality && (frames === 1 || coexist) ? (fieldChanged ? 0 : previous?.strong ?? 0) + 1 : 0,
        observations: (previous?.observations ?? 0) + 1,
        fieldConflict: Boolean(previous?.fieldConflict || (fieldChanged && previous?.strong && acceptedQuality)),
      };
    });
    let added = false;
    this.candidates = this.candidates.filter(candidate => {
      if (candidate.strong < frames) return true;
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
    const visible = associations(this.tracked.map(item => item.observed), strong);
    const visibleIndexes = [...visible.keys()].sort((a, b) => a - b);
    return {
      tips: visible.size ? visibleIndexes.map(index => ({ ...this.tracked[index].anchor })) : this.tracked.map(item => ({ ...item.anchor })),
      imageIndexes: visible.size ? visibleIndexes.map(index => visible.get(index)!) : confirmedEmpty ? [] : null,
      ready: confirmedEmpty || added || (!empty && this.tracked.length > 0 && newStrong.length === 0),
      uncertainty: this.uncertainty,
    };
  }
}
