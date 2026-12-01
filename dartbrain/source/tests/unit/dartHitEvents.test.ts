import { describe, expect, it } from 'vitest';
import { addedDartHits, finalizedVisitEvent } from '../../src/shared/dartEvents';
import { correctDartInMatch } from '../../src/server/match';
import { makeDart, makeMatch, submitVisit, throwDart, undoDart } from '../helpers';

describe('one live event per newly accepted dart', () => {
  it('keeps all identical scores in a camera-sized batch and only the newly appended ones', () => {
    const empty = makeMatch();
    const first = throwDart(empty, 'p1', 'T20').match;
    const second = throwDart(first, 'p1', 'T20').match;
    const third = throwDart(second, 'p1', 'T20').match;
    const hits = addedDartHits(empty, third);
    expect(hits.map(hit => hit.dart_number)).toEqual([1, 2, 3]);
    expect(hits.map(hit => hit.points)).toEqual([60, 60, 60]);
    expect(new Set(hits.map(hit => hit.dart_id)).size).toBe(3);
    expect(addedDartHits(first, third)).toEqual(hits.slice(1));
    expect(addedDartHits(third, third)).toEqual([]);
    expect(addedDartHits(third, throwDart(third, 'p1', 'T20').match)).toEqual([]);
  });

  it('skips undo, synthetic misses and resubmission, but counts a corrected throw under its own ID', () => {
    const empty = makeMatch();
    const first = throwDart(empty, 'p1', 'T20').match;
    const undo = undoDart(first);
    expect(addedDartHits(first, undo)).toEqual([]);
    const corrected = throwDart(undo, 'p1', 'T20').match;
    expect(addedDartHits(undo, corrected)[0]?.dart_id).not.toBe(addedDartHits(empty, first)[0]?.dart_id);
    expect(addedDartHits(corrected, submitVisit(corrected))).toEqual([]);
    expect(addedDartHits(empty, submitVisit(empty))).toEqual([]);
  });
});

describe('one final event per submitted visit', () => {
  it('keeps throw order, corrections and zero-credit later throws when a checkout ends the match', () => {
    const start = makeMatch({ settings: { startScore: 40 } });
    const first = throwDart(start, 'p1', 'S5').match;
    const second = throwDart(first, 'p1', 'S5').match;
    const current = second.currentVisit!;
    const change = correctDartInMatch(second, current.id!, current.darts[0].id!, makeDart('D20'));
    if (!change.success) throw Error(change.error);
    expect(finalizedVisitEvent(second, change.match)).toBeUndefined();
    const done = submitVisit(change.match);
    const final = finalizedVisitEvent(change.match, done);
    expect(final).toMatchObject({ match_id: start.id, visit_id: current.id, player_name: 'Alice',
      leg_number: 1, visit_number: 1, total_points: 40, leg_finished: true, match_finished: true,
      darts: [
        { dart_id: current.darts[0].id, dart_number: 1, label: 'D20', corrected: true, credited_points: 40 },
        { dart_id: current.darts[1].id, dart_number: 2, label: 'S5', corrected: false, credited_points: 0 },
      ] });
    expect(finalizedVisitEvent(done, done)).toBeUndefined();
  });

  it('counts only darts at and after double-in and drops synthetic padding', () => {
    const first = throwDart(makeMatch({ settings: { doubleIn: true } }), 'p1', 'T20').match;
    const second = throwDart(first, 'p1', 'D16').match;
    const final = finalizedVisitEvent(second, submitVisit(second));
    expect(final).toMatchObject({ total_points: 32, voided: false,
      darts: [{ label: 'T20', credited_points: 0 }, { label: 'D16', credited_points: 32 }] });
  });

  it('retains the point value of a bust field and publishes zero for the turn', () => {
    const bust = throwDart(makeMatch({ settings: { startScore: 40 } }), 'p1', 'T20').match;
    expect(finalizedVisitEvent(bust, submitVisit(bust))).toMatchObject({
      voided: true, total_points: 0, darts: [{ label: 'T20', points: 60, credited_points: 0 }],
    });
    const empty = makeMatch();
    expect(finalizedVisitEvent(empty, submitVisit(empty))).toMatchObject({
      visit_id: 'test-match:1:1', darts: [], total_points: 0,
    });
  });
});
