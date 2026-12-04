import { describe, expect, it } from 'vitest';
import { TipStability } from '../../src/client/vision/tipStability';
import { scoreFromBoardCoords } from '../../src/shared/scoring';
const a = { x: 544154, y: 579630, confidence: 0.984 };
const b = { x: 503116, y: 596289, confidence: 0.848 };
const read = (memory: TipStability, strong = [a], all = strong, frames = 2, frame?: string) => memory.observe(strong, all, true, frames, 0.8, frame);

describe('camera tip confirmation and association', () => {
  it.each([
    ['S20', 'S5', { x: 453500, y: 800000 }, { x: 451500, y: 800000 }],
    ['T20', 'S20', { x: 500000, y: 735000 }, { x: 500000, y: 740000 }],
  ] as const)('requires the same field across fresh frames for %s and %s', (firstLabel, secondLabel, p, q) => {
    const first = { ...p, confidence: .98 };
    const second = { ...q, confidence: .99 };
    expect(scoreFromBoardCoords(first.x, first.y).label).toBe(firstLabel);
    expect(scoreFromBoardCoords(second.x, second.y).label).toBe(secondLabel);
    const memory = new TipStability();
    expect(read(memory, [first], [first], 2, '1').ready).toBe(false);
    const conflicting = read(memory, [second], [second], 2, '2');
    expect(conflicting.tips).toEqual([]);
    expect(conflicting.uncertainty?.reason).toBe('field-conflict');
    expect(read(memory, [second], [second], 2, '2').ready).toBe(false);
    const stable = read(memory, [second], [second], 2, '3');
    expect(stable.tips).toEqual([second]);
    expect(stable.uncertainty).toBeNull();
  });

  it('rejects the transient second tip from the logged motion scan rather than accepting two darts immediately', () => {
    const memory = new TipStability();
    expect(read(memory, [a, b]).ready).toBe(false);
    const confirmed = read(memory, [a], [a, { ...b, confidence: 0.793 }]);
    expect(confirmed.ready).toBe(true);
    expect(confirmed.tips).toEqual([a]);
    expect(read(memory, [a], [a, { ...b, confidence: 0.756 }]).tips).toEqual([a]);
    // Later intermittent threshold crossings in the same visit must not become a delayed ghost.
    for (const confidence of [0.769, 0.776, 0.807, 0.723, 0.668, 0.773, 0.805, 0.78]) {
      const point = { ...b, confidence };
      expect(read(memory, confidence >= 0.8 ? [a, point] : [a], [a, point]).tips).toEqual([a]);
    }
  });

  it('keeps 1 as immediate detection and supports 3 matching observations', () => {
    expect(read(new TipStability(), [a, b], [a, b], 1).tips).toHaveLength(2);
    const memory = new TipStability();
    expect(read(memory, [a], [a], 3).ready).toBe(false);
    expect(read(memory, [a], [a], 3).ready).toBe(false);
    expect(read(memory, [a], [a], 3).ready).toBe(true);
  });

  it('does not count the same paused video frame twice', () => {
    const memory = new TipStability();
    expect(read(memory, [a], [a], 2, '0.5:15').ready).toBe(false);
    expect(read(memory, [a], [a], 2, '0.5:15').ready).toBe(false);
    expect(read(memory, [a], [a], 2, '0.6:16').ready).toBe(true);
  });

  it('blocks a confidence swap between previously visible points from adding a second dart', () => {
    const memory = new TipStability();
    const first = { x: 292488, y: 288103, confidence: 0.805 };
    const other = { x: 240581, y: 294623, confidence: 0.782 };
    read(memory, [first], [first, other]);
    expect(read(memory, [first], [first, other]).tips).toEqual([first]);
    const swapped = { ...other, confidence: 0.871 };
    expect(read(memory, [swapped], [{ ...first, confidence: 0.75 }, swapped]).ready).toBe(false);
    const blocked = read(memory, [swapped], [{ ...first, confidence: 0.76 }, swapped]);
    expect(blocked.ready).toBe(false);
    expect(blocked.tips).toEqual([first]);
    expect(blocked.uncertainty).not.toBeNull();
    // Distinct tips are allowed when both remain confidently visible together.
    expect(read(memory, [first, swapped]).ready).toBe(false);
    expect(read(memory, [first, swapped]).tips).toEqual([first, swapped]);
  });

  it('retains the scored anchor while a known tip drifts and dips below threshold', () => {
    const memory = new TipStability();
    read(memory); read(memory);
    for (let step = 1; step <= 8; step++) {
      const observed = { ...a, x: a.x + step * 4000 };
      expect(read(memory, [observed]).tips).toEqual([a]);
    }
    const weak = { ...a, x: a.x + 32000, confidence: 0.6 };
    const held = read(memory, [], [weak]);
    expect(held.tips).toEqual([a]);
    expect(held.uncertainty).toBeNull();
    expect(read(memory, [], [weak]).uncertainty).toBeNull();
    expect(read(memory, [], [weak]).tips).toEqual([a]);
  });

  it('requires two verified empty frames even in immediate mode and releases old identities', () => {
    const memory = new TipStability();
    read(memory, [a], [a], 1);
    expect(read(memory, [], [], 1).ready).toBe(false);
    expect(read(memory, [], [], 1).tips).toEqual([]);
    expect(read(memory, [a], [a], 1).tips).toEqual([a]);
  });

  it('does not confirm takeout when an intermediate weak point or invalid observation remains', () => {
    const memory = new TipStability();
    read(memory); read(memory);
    expect(read(memory, [], []).ready).toBe(false);
    read(memory, [], [{ ...a, confidence: 0.6 }]);
    expect(read(memory, [], []).ready).toBe(false);
    memory.clearCandidate();
    expect(read(memory, [], []).ready).toBe(false);
    expect(read(memory, [], []).tips).toEqual([]);
  });

  it('notifies a repeated weak new point without lowering the threshold or scoring it', () => {
    const memory = new TipStability();
    const weak = { ...b, confidence: 0.59 };
    expect(read(memory, [], [weak]).uncertainty).toBeNull();
    const warning = read(memory, [], [{ ...weak, confidence: 0.60 }]);
    expect(warning.uncertainty).toEqual({ confidence: 0.60, threshold: 0.8, reason: 'low-confidence' });
    expect(warning.tips).toEqual([]);
    expect(warning.ready).toBe(false);
    expect(read(memory, [b]).ready).toBe(false);
    expect(read(memory, [b]).uncertainty).toBeNull();
  });

  it('preserves distinct close darts using a one-to-one assignment', () => {
    const memory = new TipStability();
    read(memory); read(memory);
    const neighbour = { ...a, x: a.x + 7000 };
    expect(read(memory, [a, neighbour]).ready).toBe(false);
    const confirmed = read(memory, [neighbour, a]);
    expect(confirmed.tips).toEqual([a, neighbour]);
    expect(confirmed.imageIndexes).toHaveLength(2);
    expect(new Set(confirmed.imageIndexes).size).toBe(2);
    expect(read(memory, [a, neighbour]).tips).toHaveLength(2);
  });

  it('does not let unrelated weak background points prevent takeout', () => {
    const memory = new TipStability();
    read(memory); read(memory);
    expect(read(memory, [], [{ ...b, confidence: 0.6 }]).ready).toBe(false);
    expect(read(memory, [], [{ ...b, confidence: 0.6 }]).tips).toEqual([]);
  });

  it('keeps current evidence indexes aligned when anchored positions drift and predictions reorder', () => {
    const memory = new TipStability();
    read(memory); read(memory);
    const moved = { ...a, x: a.x + 4000 };
    read(memory, [moved, b]);
    const confirmed = read(memory, [b, moved]);
    expect(confirmed.tips).toEqual([a, b]);
    expect(confirmed.imageIndexes).toEqual([1, 0]);
  });

  it('does not use candidate evidence from before a movement interruption', () => {
    const memory = new TipStability();
    read(memory);
    memory.clearCandidate();
    expect(read(memory).ready).toBe(false);
    expect(read(memory).ready).toBe(true);
  });
});
