import { describe, expect, it } from 'vitest';
import { gameEffect, matchEffect } from '../../src/client/effects/playback';
import { validateEffects } from '../../src/server/effectSettings';
import type { EffectRule } from '../../src/shared/dartEffects';

const field: EffectRule = { id: 'triple', match: { kind: 'field', value: 'T6' }, sound: null, visual: null };
const points: EffectRule = { id: '18', match: { kind: 'points', value: 18 }, sound: null, visual: null };
const doubles: EffectRule = { id: 'doubles', match: { kind: 'ring', value: 'D' }, sound: null, visual: null };
const triples: EffectRule = { id: 'triples', match: { kind: 'ring', value: 'T' }, sound: null, visual: null };
const selection: EffectRule = {
  id: 'selection', match: { kind: 'fields', value: ['S20', 'D20', 'T6', 'DB'] },
  sound: null, visual: { kind: 'giphy', id: 'test' },
};

describe('per-dart effects', () => {
  it('prioritises a field match even when a points rule was added first', () => {
    expect(matchEffect([points, field], 'T6', 18)).toBe(field);
  });
  it('applies the points rule to all other fields with the same score', () => {
    expect(matchEffect([field, points], 'S18', 18)).toBe(points);
    expect(matchEffect([field, points], 'D9', 18)).toBe(points);
    expect(matchEffect([field, points], 'T18', 54)).toBeUndefined();
  });
  it('uses the ring as a fallback behind active field and points rules', () => {
    expect(matchEffect([triples, points, field], 'T6', 18)).toBe(field);
    expect(matchEffect([triples, { ...field, enabled: false }], 'T6', 18)).toBe(triples);
    expect(matchEffect([doubles, points], 'D9', 18)).toBe(points);
    expect(matchEffect([doubles, triples], 'T20', 60)).toBe(triples);
    expect(matchEffect([triples, doubles], 'D20', 40)).toBe(doubles);
    expect(matchEffect([doubles, triples], 'DB', 50)).toBe(doubles);
    expect(matchEffect([doubles, triples], 'SB', 25)).toBeUndefined();
    expect(matchEffect([doubles, { ...triples, enabled: false }], 'T20', 60)).toBeUndefined();
  });
  it('uses one effect for any of the selected fields before broader rules', () => {
    const rules = [points, doubles, triples, selection];
    expect(matchEffect(rules, 'D20', 40)).toBe(selection);
    expect(matchEffect(rules, 'S20', 20)).toBe(selection);
    expect(matchEffect(rules, 'T6', 18)).toBe(selection);
    expect(matchEffect(rules, 'DB', 50)).toBe(selection);
    expect(matchEffect(rules, 'T20', 60)).toBe(triples);
    expect(matchEffect([doubles, { ...selection, enabled: false }], 'DB', 50)).toBe(doubles);
  });
  it('rejects duplicate exact fields across legacy rules and selections', () => {
    const rules = [selection, { ...field, visual: selection.visual }];
    expect(() => validateEffects({ rules, giphyApiKey: '' })).toThrow(/eindeutig/);
  });
  it('validates multiple GIPHY identifiers without changing legacy one-GIF rules', () => {
    const visual = { kind: 'giphy', ids: ['GifA', 'GifB'] };
    const check = (entries: unknown[]) => validateEffects({ rules: entries, giphyApiKey: '' });
    const multiple = { ...selection, visual };
    expect(check([multiple]).rules[0].visual).toEqual(visual);
    expect(check([selection]).rules[0].visual).toEqual(selection.visual);
    for (const ids of [[], ['GifA', 'GifA'], ['GifA', 'https://example.com/image.gif']]) {
      expect(() => check([{ ...selection, visual: { kind: 'giphy', ids } }])).toThrow(/GIPHY-Auswahl/);
    }
  });
});

it('gives checkout and bust absolute priority and selects just one matching terminal rule', () => {
  const checkout: EffectRule = {...field, id:'checkout', match:{kind:'game',value:'checkout'}};
  const other: EffectRule = {...checkout,id:'checkout-2'};
  const leg: EffectRule = {...field, id:'leg', match:{kind:'game',value:'leg_won'}};
  const bust: EffectRule = {...field, id:'bust', match:{kind:'game',value:'bust'}};
  expect(gameEffect([leg,checkout,other], ['checkout','leg_won'],()=>0)).toBe(checkout);
  expect(gameEffect([leg,checkout,other], ['checkout','leg_won'],()=>.99)).toBe(other);
  expect(gameEffect([leg], ['checkout','leg_won'])).toBeUndefined();
  expect(gameEffect([leg,bust], ['bust','leg_won'])).toBe(bust);
});
