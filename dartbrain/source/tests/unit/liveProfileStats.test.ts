import { describe, expect, it } from 'vitest';
import { correctDartInMatch, viewOf } from '../../src/server/match';
import type { MatchState } from '../../src/shared/types';
import { liveX01Stats } from '../../src/shared/x01Stats';
import { makeDart, makeMatch, submitVisit, throwDart, undoDart, type X01Over } from '../helpers';

function game(settings: X01Over) {
  const match = makeMatch({ settings });
  match.players[0].profileId = 'profile-a';
  return match;
}

function stats(match: MatchState, playerId = 'p1') {
  return liveX01Stats(match, playerId, viewOf(match).openScoring);
}

describe('live X01 profile statistics', () => {
  it('counts double-in attempts immediately and charges a full visit only on early submit', () => {
    let match = throwDart(game({ startScore: 301, doubleIn: true }), 'p1', 'S20').match;
    expect(stats(match)).toEqual({ remaining: 301, points: 0, darts: 1 });
    match = throwDart(match, 'p1', 'D20').match;
    expect(stats(match)).toEqual({ remaining: 261, points: 40, darts: 2 });
    expect(stats(match, 'p2')).toEqual({ remaining: 301, points: 0, darts: 0 });
    expect(stats(submitVisit(match))).toEqual({ remaining: 261, points: 40, darts: 3 });
  });

  it('reverses busts on undo, and a correction to checkout ignores throws that follow it', () => {
    let match = throwDart(game({ startScore: 40, legsToWinSet: 2 }), 'p1', 'T20').match;
    expect(stats(match)).toEqual({ remaining: 40, points: 0, darts: 3 });
    expect(stats(submitVisit(match))).toEqual(stats(match));
    match = undoDart(match);
    expect(stats(match)).toEqual({ remaining: 40, points: 0, darts: 0 });
    match = throwDart(match, 'p1', 'S1').match;
    match = throwDart(match, 'p1', 'S5').match;
    const visit = match.currentVisit!;
    const edit = correctDartInMatch(match, visit.id!, visit.darts[0].id!, makeDart('D20'));
    if (!edit.success) throw new Error(edit.error);
    expect(stats(edit.match)).toEqual({ remaining: 0, points: 40, darts: 1 });
    expect(stats(submitVisit(edit.match))).toEqual({ remaining: 40, points: 40, darts: 1 });
  });

  it('keeps every attempt in the average if the opening double and checkout share a visit', () => {
    let match = game({ startScore: 110, doubleIn: true, doubleOut: false });
    for (const label of ['miss', 'DB', 'T20']) match = throwDart(match, 'p1', label).match;
    expect(stats(match)).toEqual({ remaining: 0, points: 110, darts: 3 });
    const finished = submitVisit(match);
    expect(finished.status).toBe('finished');
    expect(stats(finished)).toMatchObject({ points: 110, darts: 3 });
  });
});
