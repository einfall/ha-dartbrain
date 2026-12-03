import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ModeDescriptor } from '../../src/shared/settings';
import { acknowledgesLocalMatchPreferences, LOCAL_MATCH_PREFERENCES_KEY, loadLocalMatchPreferences, patchLocalMatchPreferences, sanitizeLocalMatchPreferences, saveLocalMatchPreferences } from '../../src/client/lib/localMatchPreferences';

const modes: ModeDescriptor[] = [{ id: 'x01', label: 'X01', defaults: { startScore: 501, doubleOut: true },
  fields: [{ key: 'startScore', label: 'Score', kind: 'number', min: 101, max: 1001 }, { key: 'doubleOut', label: 'Out', kind: 'toggle' }],
  bansMedia: [], maxPlayers: null }, { id: 'practice', label: 'Training', defaults: { target: 'bull' },
  fields: [{ key: 'target', label: 'Target', kind: 'select', options: [{ value: 'bull', label: 'Bull' }] }], bansMedia: [], maxPlayers: 1 }];
const settings = { mode: 'x01', modeSettings: { startScore: 501, doubleOut: false }, legsToWinSet: 3, setsToWinMatch: 3 };

afterEach(() => vi.unstubAllGlobals());

describe('device-local match preferences', () => {
  it('stores only game options and restores 501, best of 5 legs and 3 winning sets', () => {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value) });
    saveLocalMatchPreferences({ ...settings, players: ['Alice'], token: 'not-an-option' } as typeof settings);
    expect(loadLocalMatchPreferences(modes)).toEqual(settings);
    expect(JSON.parse(data.get(LOCAL_MATCH_PREFERENCES_KEY)!)).toEqual({ version: 1, settings });
  });

  it('drops removed mode fields and rejects unknown modes, bad formats and broken storage', () => {
    expect(sanitizeLocalMatchPreferences({ ...settings, players: ['Alice'], modeSettings: { startScore: 500.5, doubleOut: 'yes', removed: true } }, modes))
      .toEqual({ ...settings, modeSettings: {} });
    for (const raw of [null, [], { ...settings, mode: 'removed' }, { ...settings, legsToWinSet: 0 }, { ...settings, setsToWinMatch: 1.5 }]) {
      expect(sanitizeLocalMatchPreferences(raw, modes)).toBeNull();
    }
    for (const value of ['{', JSON.stringify({ version: 2, settings }), 'x'.repeat(8193)]) {
      vi.stubGlobal('localStorage', { getItem: () => value });
      expect(loadLocalMatchPreferences(modes)).toBeNull();
    }
    vi.stubGlobal('localStorage', { getItem: () => { throw Error('blocked'); }, setItem: () => { throw Error('blocked'); } });
    expect(loadLocalMatchPreferences(modes)).toBeNull();
    expect(() => saveLocalMatchPreferences(settings)).not.toThrow();
  });

  it('merges rapid edits, clears another mode’s rules, and distinguishes stale acknowledgements', () => {
    const first = patchLocalMatchPreferences(settings, { legsToWinSet: 2 }, modes)!;
    const latest = patchLocalMatchPreferences(first, { setsToWinMatch: 5 }, modes)!;
    expect(latest).toEqual({ ...settings, legsToWinSet: 2, setsToWinMatch: 5 });
    expect(acknowledgesLocalMatchPreferences(first, latest)).toBe(false);
    expect(acknowledgesLocalMatchPreferences(latest, latest)).toBe(true);
    const changed = patchLocalMatchPreferences(latest, { mode: 'practice' }, modes)!;
    expect(changed).toEqual({ ...latest, mode: 'practice', modeSettings: {} });
    expect(acknowledgesLocalMatchPreferences({ ...changed, modeSettings: { target: 'bull' } }, changed)).toBe(true);
    expect(patchLocalMatchPreferences(changed, { modeSettings: { target: 'removed' } }, modes)?.modeSettings).toEqual({});
  });
});
