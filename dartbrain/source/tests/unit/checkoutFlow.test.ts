import { describe, it, expect } from 'vitest';
import { makeMatch, throwDart } from '../helpers';
import { pendingBust, pendingCheckout, undoDartFromMatch, submitVisitToMatch, viewOf } from '../../src/server/match';
import { gameEffect, matchEffect, chooseEffectVisual } from '../../src/client/effects/playback';
import type { EffectRule } from '../../src/shared/dartEffects';

it('previews a valid checkout without committing a leg, changes after undo, and commits only explicitly', () => {
  let match = makeMatch({ localMatch: true, settings: { startScore: 110, legsToWinSet: 2, setsToWinMatch: 2 } });
  match = throwDart(match, 'p1', 'T20').match;
  expect(pendingCheckout(match)).toBeUndefined();
  match = throwDart(match, 'p1', 'DB').match;
  const checkout = pendingCheckout(match)!;
  expect(checkout).toMatchObject({ winnerId: 'p1', leg: 1, matchFinished: false, label: 'DB' });
  expect(viewOf(match).checkout?.key).toBe(checkout.key);
  expect(match.legs).toHaveLength(0);
  const undone = undoDartFromMatch(match); if (!undone.success) throw new Error(undone.error);
  expect(pendingCheckout(undone.match)).toBeUndefined();
  const next = submitVisitToMatch(match); if (!next.success) throw new Error(next.error);
  expect(next.match.legs).toHaveLength(1);
  expect(pendingCheckout(next.match)).toBeUndefined();
});
it('does not celebrate a double-out bust or an unrelated game phase', () => {
  let match = makeMatch({ localMatch: true, settings: { startScore: 20 } });
  match = throwDart(match, 'p1', 'S20').match;
  expect(pendingCheckout(match)).toBeUndefined();
  const { localMatch: _local, ...remote } = match;
  expect(pendingCheckout(remote)).toBeUndefined();
});
it('chooses one random applicable game rule and one GIF while preserving hit precedence', () => {
  const a: EffectRule = { id: 'a', match: { kind: 'game', value: 'checkout' }, sound: null, visual: { kind: 'giphy', ids: ['One', 'Two'] } };
  const b: EffectRule = { ...a, id: 'b', match: { kind: 'game', value: 'leg_won' } };
  expect(gameEffect([a, b], ['checkout', 'leg_won'], () => 0)).toBe(a);
  expect(gameEffect([a, b], ['checkout', 'leg_won'], () => .99)).toBe(a);
  expect(chooseEffectVisual(a.visual, () => .99)).toEqual({ kind: 'giphy', id: 'Two' });
  expect(gameEffect([{ ...a, enabled: false }], ['checkout'])).toBeUndefined();
  const field: EffectRule = { ...a, match: { kind: 'field', value: 'D20' } };
  expect(matchEffect([field, { ...field, id: 'second' }], 'D20', 40, () => .99)?.id).toBe('second');
});

it('recognises bust before Weiter and removes it when corrected or undone', () => {
  const match = throwDart(makeMatch({localMatch:true,settings:{startScore:20}}), 'p1', 'D20').match;
  expect(pendingBust(match)).toBe(true);
  const undone = undoDartFromMatch(match);
  expect(undone.success && pendingBust(undone.match)).toBe(false);
});
