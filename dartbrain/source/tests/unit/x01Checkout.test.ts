import { describe, expect, it } from 'vitest';
import { parseLabel } from '../../src/shared/scoring';
import { correctDartInMatch, viewOf } from '../../src/server/match';
import { checkoutRoute } from '../../src/server/modes/x01Checkout';
import { makeDart, makeMatch, throwDart } from '../helpers';

describe('x01 checkout routes', () => {
  it('offers only possible finishes at the top of each range', () => {
    expect(checkoutRoute(170, 3, false, true)).toEqual(['T20', 'T20', 'DB']);
    for (const bogey of [169, 168, 166, 165, 163, 162, 159]) {
      expect(checkoutRoute(bogey, 3, false, true)).toBeUndefined();
    }
    expect(checkoutRoute(180, 3, false, false)).toEqual(['T20', 'T20', 'T20']);
    expect(checkoutRoute(110, 2, false, true)).toEqual(['T20', 'DB']);
    expect(checkoutRoute(111, 2, false, true)).toBeUndefined();
    expect(checkoutRoute(1, 1, false, false)).toEqual(['S1']);
    expect(checkoutRoute(1, 3, false, true)).toBeUndefined();
    expect(checkoutRoute(25, 1, false, false)).toEqual(['SB']);
  });

  it('finds every legal score with the fewest available darts in each rule combination', () => {
    const sectors = Array.from({ length: 20 }, (_, i) => i + 1);
    const doubles = [...sectors.map(n => n * 2), 50];
    const points = [...new Set([...sectors, ...doubles, ...sectors.map(n => n * 3), 25])];
    for (const doubleIn of [false, true]) {
      for (const doubleOut of [false, true]) {
        const shortest = new Map<number, number>();
        for (let count = 1; count <= 3; count++) {
          let sums = new Set([0]);
          for (let i = 0; i < count; i++) {
            const mustDouble = (i === 0 && doubleIn) || (i === count - 1 && doubleOut);
            const fields = mustDouble ? doubles : points;
            const next = new Set<number>();
            for (const sum of sums) for (const value of fields) next.add(sum + value);
            sums = next;
          }
          for (const sum of sums) if (!shortest.has(sum)) shortest.set(sum, count);
          for (let score = 1; score <= 181; score++) {
            const route = checkoutRoute(score, count, doubleIn, doubleOut);
            expect(route?.length).toBe(shortest.get(score));
            if (!route) continue;
            const hits = route.map(parseLabel);
            expect(hits.reduce((sum, hit) => sum + hit.points, 0)).toBe(score);
            if (doubleIn) expect(hits[0].mult).toBe(2);
            if (doubleOut) expect(hits.at(-1)?.mult).toBe(2);
          }
        }
      }
    }
  });

  it('updates the live recommendation after a throw or a correction and removes it on bust or checkout', () => {
    const initial = makeMatch({ settings: { startScore: 40 } });
    expect(viewOf(initial).currentPlayerHint).toBe('Checkout · D20');
    const afterSingle = throwDart(initial, 'p1', 'S20').match;
    expect(viewOf(afterSingle).currentPlayerHint).toBe('Checkout · D10');
    const visit = afterSingle.currentVisit!;
    const edited = correctDartInMatch(afterSingle, visit.id!, visit.darts[0].id!, makeDart('D16'));
    if (!edited.success) throw new Error(edited.error);
    expect(viewOf(edited.match).currentPlayerHint).toBe('Checkout · D4');
    expect(viewOf(throwDart(edited.match, 'p1', 'D4').match).currentPlayerHint).toBeUndefined();
    expect(viewOf(throwDart(afterSingle, 'p1', 'T20').match).currentPlayerHint).toBeUndefined();
  });

  it('respects double-in immediately on the opening double and supports disabling the hint', () => {
    const initial = makeMatch({ settings: { startScore: 160, doubleIn: true } });
    expect(viewOf(initial).currentPlayerHint).toBe('Checkout · Bull → T20 → Bull');
    const missed = throwDart(initial, 'p1', 'S20').match;
    expect(viewOf(missed).currentPlayerHint).toBeUndefined();
    expect(viewOf(missed).notice).toBeDefined();
    const opened = throwDart(initial, 'p1', 'DB').match;
    expect(viewOf(opened).notice).toBeUndefined();
    expect(viewOf(opened).currentPlayerHint).toBe('Checkout · T20 → Bull');
    opened.settings.modeSettings.checkoutHelp = false;
    expect(viewOf(opened).currentPlayerHint).toBeUndefined();
  });
});
