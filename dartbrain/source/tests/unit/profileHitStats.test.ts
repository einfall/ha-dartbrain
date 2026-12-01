import { expect, it } from 'vitest';
import { liveHitStats } from '../../src/shared/profileHitStats';
import type { DartDetection, DartThrow, Visit } from '../../src/shared/types';
import { makeDart, makeMatch } from '../helpers';

it('counts live and recorded throws from the selected player and only plots measured or confirmed positions', () => {
  const detection: DartDetection = { expectedScorers: 1, reportingScorers: 1, contributingScorers: 1,
    winningScorer: 'Camera', winningScorerId: 'camera', winningConfidence: .9 };
  const measured = { ...makeDart('T20', 500000, 730000), detection };
  const confirmed: DartThrow = { ...makeDart('S20', 500000, 840000), detection, corrected: true, tipConfirmed: true };
  const manual = makeDart('SB');
  const edited = { ...makeDart('T19'), detection, corrected: true };
  const syntheticMiss = makeDart('miss', 0, 0);
  const visit = (playerId: string, darts: DartThrow[]): Visit => ({ playerId, darts, voided: false, visitNumber: 1 });
  const match = makeMatch({
    legs: [{ winnerId: 'p1', visits: [
      { ...visit('p1', [confirmed]), recordedDarts: [measured, confirmed] },
      visit('p2', [measured]),
    ] }],
    visits: [visit('p1', [syntheticMiss, syntheticMiss, syntheticMiss]), visit('p1', [edited])],
    currentVisit: { playerId: 'p1', locked: false, darts: [manual, { ...syntheticMiss, unfilled: true }] },
  });
  expect(liveHitStats(match, 'p1')).toEqual({
    hits: { T20: 1, S20: 1, T19: 1, SB: 1 },
    positions: [[measured.x, measured.y], [confirmed.x, confirmed.y]],
  });
});
