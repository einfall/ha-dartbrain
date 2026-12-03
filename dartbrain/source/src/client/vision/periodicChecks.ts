import { REPEAT_FILTER_RADIUS } from '../../shared/vision/constants';
import type { BoardTip } from '../../shared/vision/types';

/** Compare observations in board coordinates. The model may return tips in a different order. */
function samePositions(previous: BoardTip[] | null, current: BoardTip[]): boolean {
  if (!previous || previous.length !== current.length) return false;
  // With tightly grouped darts, one observation can fit two old tips while its neighbour can fit
  // only one. Allow an earlier match to move rather than letting prediction order decide.
  const neighbours = current.map((tip) => previous.flatMap((old, index) =>
    Math.hypot(tip.x - old.x, tip.y - old.y) < REPEAT_FILTER_RADIUS ? [index] : []));
  const assigned = new Map<number, number>();
  function match(index: number, visited: Set<number>): boolean {
    for (const old of neighbours[index]) {
      if (visited.has(old)) continue;
      visited.add(old);
      const existing = assigned.get(old);
      if (existing === undefined || match(existing, visited)) {
        assigned.set(old, index);
        return true;
      }
    }
    return false;
  }
  return current.every((_, index) => match(index, new Set()));
}

/** Filter extra camera reports. Visit tracking and scoring still belong to the server. */
export class PeriodicBoardChecks {
  private reported: BoardTip[] | null = null;
  private candidate: BoardTip[] | null = null;

  matchesReport(tips: BoardTip[]): boolean { return samePositions(this.reported, tips); }

  get hasCandidate(): boolean { return this.candidate !== null; }

  clearCandidate(): void {
    this.candidate = null;
  }

  recordReport(tips: BoardTip[]): void {
    this.reported = tips;
    this.clearCandidate();
  }

  confirmsChange(tips: BoardTip[]): boolean {
    if (samePositions(this.reported, tips)) {
      this.clearCandidate();
      return false;
    }
    const confirmed = samePositions(this.candidate, tips);
    this.candidate = tips;
    return confirmed;
  }
}
