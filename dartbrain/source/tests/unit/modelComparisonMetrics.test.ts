import { expect, it } from 'vitest';
import { compareModelFrame, comparisonPercentile, type ComparisonPrediction } from '../../src/client/vision/modelComparisonMetrics';

const prediction = (x: number, field: string): ComparisonPrediction => ({ board: [x, 725_000], image: [0.5, 0.3], field, confidence: 0.9 });

it('matches neighbouring marked tips one-to-one and counts a misplaced duplicate separately', () => {
  const comparison = compareModelFrame([
    { field: 'T20', board: [500_000, 725_000] }, { field: 'T20', board: [507_000, 725_000] },
    { field: 'S1', board: [600_000, 725_000] },
  ], [prediction(507_100, 'T20'), prediction(500_100, 'S20'), prediction(520_001, 'T20')]);
  expect(comparison).toMatchObject({ correctFields: 1, missed: 1, extra: 1 });
  expect(comparison.errors).toHaveLength(2);
  expect(comparison.errors[0]).toBeCloseTo(0.0451);
});

it('checks field counts on references without claiming any positional measurements', () => {
  const comparison = compareModelFrame([{ field: 'T20' }, { field: 'T20' }, { field: 'S20' }],
    [prediction(500_000, 'T20'), prediction(507_000, 'S20'), prediction(510_000, 'S1')]);
  expect(comparison).toEqual({ correctFields: 2, missed: 0, extra: 0, errors: [] });
  expect(compareModelFrame([], [prediction(507_000, 'S20')])).toEqual({ correctFields: 0, missed: 0, extra: 1, errors: [] });
});

it('keeps timing percentiles reproducible on small sample sets', () => {
  expect(comparisonPercentile([35, 10, 20, 5], 0.5)).toBe(15);
  expect(comparisonPercentile([35, 10, 20, 5], 0.95)).toBe(35);
  expect(comparisonPercentile([], 0.95)).toBe(null);
});
