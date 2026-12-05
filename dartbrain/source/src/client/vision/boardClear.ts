import { BOARD_CENTER, BOARD_MAX, NORMALIZED_RADII } from '../../shared/boardGeometry';
import { DEFAULT_TIP_THRESHOLD, REPEAT_FILTER_RADIUS } from '../../shared/vision/constants';
import type { BoardTip } from '../../shared/vision/types';

export const isOnScoringFace = (tip: BoardTip) =>
  Math.hypot(tip.x - BOARD_CENTER, tip.y - BOARD_CENTER) <= NORMALIZED_RADII.doubleOuter * BOARD_MAX;

const isWeakSurroundTip = (tip: BoardTip) => tip.confidence < DEFAULT_TIP_THRESHOLD && !isOnScoringFace(tip);

const nearby = (first: BoardTip, second: BoardTip) =>
  Math.hypot(first.x - second.x, first.y - second.y) < REPEAT_FILTER_RADIUS;

/** Use only the current frame to verify removal, independently of the scoring tracker. */
export class BoardClearCheck {
  private lastFrame = '';
  private clearFrames: BoardTip[][] = [];
  private background: { tip: BoardTip; absentFrames: number }[] = [];

  resetCandidate() {
    this.clearFrames = [];
  }

  observe(tips: BoardTip[], reviewTips: BoardTip[], knownOnFace: BoardTip[], visible: boolean, frame: string): BoardTip[] | null {
    if (frame === this.lastFrame) return null;
    this.lastFrame = frame;
    const strong = tips.filter(tip => !isWeakSurroundTip(tip));
    const occupied = strong.length ? strong : knownOnFace;
    if (occupied.length || !visible) {
      this.resetCandidate();
      return occupied.length ? occupied : null;
    }
    this.clearFrames = [...this.clearFrames.slice(-1), reviewTips.filter(isWeakSurroundTip)];
    if (this.clearFrames.length < 2) return null;
    // Keep only weak surround sightings present while the board was visibly clear. Without
    // this baseline the same stationary false tip could be scored as soon as the board re-arms.
    this.background = [];
    for (const tip of this.clearFrames.flat()) {
      if (!this.background.some(candidate => nearby(candidate.tip, tip))) this.background.push({ tip, absentFrames: 0 });
    }
    return [];
  }

  isBackground(tip: BoardTip): boolean {
    return isWeakSurroundTip(tip) && this.background.some(candidate => nearby(candidate.tip, tip));
  }

  updateBackground(tips: BoardTip[], frame: string) {
    if (frame === this.lastFrame) return;
    this.lastFrame = frame;
    this.background = this.background.filter(candidate => {
      candidate.absentFrames = tips.some(tip => nearby(candidate.tip, tip)) ? 0 : candidate.absentFrames + 1;
      return candidate.absentFrames < 2;
    });
  }
}
