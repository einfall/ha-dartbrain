import { describe, expect, it } from 'vitest';
import { PeriodicBoardChecks } from '../../src/client/vision/periodicChecks';
import { REPEAT_FILTER_RADIUS } from '../../src/shared/vision/constants';

const left = { x: 400_000, y: 650_000, confidence: 0.98 };
const right = { x: 630_000, y: 590_000, confidence: 0.95 };

describe('periodic board checks', () => {
  it('confirms two matching readings and then ignores reordering, confidence and small position changes', () => {
    const checks = new PeriodicBoardChecks();
    checks.recordReport([]);
    const observed = [{ ...right, x: right.x + 100 }, { ...left, confidence: 0.96 }];
    expect(checks.confirmsChange([left, right])).toBe(false);
    expect(checks.confirmsChange(observed)).toBe(true);
    checks.recordReport(observed);
    expect(checks.confirmsChange([left, right])).toBe(false);
    expect(checks.confirmsChange([left, right])).toBe(false);
  });

  it('requires a fresh confirmation of takeout after a visible dart or an interrupted reading', () => {
    const checks = new PeriodicBoardChecks();
    checks.recordReport([left]);
    expect(checks.confirmsChange([])).toBe(false);
    expect(checks.confirmsChange([left])).toBe(false);
    expect(checks.confirmsChange([])).toBe(false);
    checks.clearCandidate();
    expect(checks.confirmsChange([])).toBe(false);
    expect(checks.confirmsChange([])).toBe(true);
  });

  it('can confirm a newly visible tip even when the count is unchanged', () => {
    const checks = new PeriodicBoardChecks();
    checks.recordReport([left, right]);
    const closeToLeft = { ...left, x: left.x + REPEAT_FILTER_RADIUS / 2 };
    const observed = [left, closeToLeft];
    expect(checks.confirmsChange(observed)).toBe(false);
    expect(checks.confirmsChange(observed)).toBe(true);
  });

  it('finds a one-to-one match when two neighbouring tips can trade places in the result', () => {
    const checks = new PeriodicBoardChecks();
    const nearby = (radii: number) => ({ ...left, x: left.x + radii * REPEAT_FILTER_RADIUS });
    checks.recordReport([nearby(0), nearby(1.5)]);
    const observed = [nearby(0.6), nearby(0.05)];
    expect(checks.confirmsChange(observed)).toBe(false);
    expect(checks.confirmsChange(observed)).toBe(false);
  });
});
