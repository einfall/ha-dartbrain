import { BOARD_MAX, MM_TO_NORMALIZED } from '../../shared/boardGeometry';
import { matchBoardTips } from '../../shared/vision/tipAssociation';
import type { Point2D } from '../../shared/vision/types';

export interface ComparisonTruth {
  field: string;
  board?: Point2D;
  image?: Point2D;
}

export interface ComparisonPrediction {
  field: string;
  image: Point2D;
  board: Point2D;
  confidence: number;
}

export function compareModelFrame(truth: readonly ComparisonTruth[], predictions: readonly ComparisonPrediction[]) {
  const located = truth.flatMap((tip, index) => tip.board ? [{ index, board: tip.board }] : []);
  const positions = (points: readonly { board: Point2D }[]) => points.map(({ board: [x, y] }) => ({ x, y }));
  const pairing = matchBoardTips(positions(located), positions(predictions));
  const used = new Set(pairing.values());
  const errors: number[] = [];
  let correctFields = 0;
  for (const [source, target] of pairing) {
    const expected = truth[located[source].index];
    const prediction = predictions[target];
    if (expected.field === prediction.field) correctFields++;
    const [x, y] = located[source].board;
    errors.push(Math.hypot(x - prediction.board[0], y - prediction.board[1]) / (BOARD_MAX * MM_TO_NORMALIZED));
  }
  // Without a marked position, a known field can confirm a matching field, but no distance.
  let matchedByField = 0;
  for (const tip of truth) {
    if (tip.board) continue;
    const index = predictions.findIndex((prediction, index) => prediction.field === tip.field && !used.has(index));
    if (index >= 0) {
      used.add(index);
      matchedByField++;
    }
  }
  // Remaining field-only annotations establish count, not the identity of unmatched tips.
  const matchedByCount = Math.min(truth.length - located.length - matchedByField, predictions.length - used.size);
  const matched = used.size + matchedByCount;
  return { correctFields: correctFields + matchedByField, missed: truth.length - matched, extra: predictions.length - matched, errors };
}

export function comparisonPercentile(samples: readonly number[], proportion: number): number | null {
  if (!samples.length) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  if (proportion === 0.5 && sorted.length % 2 === 0) {
    const middle = sorted.length / 2;
    return (sorted[middle - 1] + sorted[middle]) / 2;
  }
  return sorted[Math.ceil(proportion * sorted.length) - 1];
}
