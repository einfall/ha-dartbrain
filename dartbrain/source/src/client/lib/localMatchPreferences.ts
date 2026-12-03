import type { MatchSettings } from '../../shared/types';
import type { ModeDescriptor, SettingsField, SettingsValue } from '../../shared/settings';
import { MATCH_FIELDS } from '../../shared/matchFormat';

export const LOCAL_MATCH_PREFERENCES_KEY = 'dartbrain_local_match_preferences_v1';

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validField(field: SettingsField, value: unknown): value is SettingsValue {
  if (field.kind === 'toggle') return typeof value === 'boolean';
  if (field.kind === 'select') return typeof value === 'string' && field.options.some(option => option.value === value);
  return typeof value === 'number' && Number.isInteger(value) && value >= field.min && value <= field.max;
}

/** Only declared, currently supported options belong in the device preference. */
export function sanitizeLocalMatchPreferences(raw: unknown, modes: readonly ModeDescriptor[]): MatchSettings | null {
  if (!record(raw) || typeof raw.mode !== 'string' || !record(raw.modeSettings)) return null;
  const mode = modes.find(candidate => candidate.id === raw.mode);
  if (!mode) return null;
  const format: Record<string, number> = {};
  for (const field of MATCH_FIELDS) {
    if (!validField(field, raw[field.key])) return null;
    format[field.key] = raw[field.key] as number;
  }
  const modeSettings: Record<string, SettingsValue> = {};
  for (const field of mode.fields) {
    if (validField(field, raw.modeSettings[field.key])) modeSettings[field.key] = raw.modeSettings[field.key] as SettingsValue;
  }
  return { mode: mode.id, modeSettings, legsToWinSet: format.legsToWinSet, setsToWinMatch: format.setsToWinMatch };
}

export function loadLocalMatchPreferences(modes: readonly ModeDescriptor[]): MatchSettings | null {
  try {
    const raw = localStorage.getItem(LOCAL_MATCH_PREFERENCES_KEY);
    if (!raw || raw.length > 8192) return null;
    const saved: unknown = JSON.parse(raw);
    if (!record(saved) || saved.version !== 1) return null;
    return sanitizeLocalMatchPreferences(saved.settings, modes);
  } catch { return null; }
}

export function saveLocalMatchPreferences(settings: MatchSettings): void {
  const { mode, modeSettings, legsToWinSet, setsToWinMatch } = settings;
  try { localStorage.setItem(LOCAL_MATCH_PREFERENCES_KEY, JSON.stringify({ version: 1,
    settings: { mode, modeSettings, legsToWinSet, setsToWinMatch } })); }
  catch { /* A storage restriction must not prevent starting a game. */ }
}

/** Merge rapid input changes before the server replies; a new mode gets its defaults server-side. */
export function patchLocalMatchPreferences(current: MatchSettings, patch: unknown, modes: readonly ModeDescriptor[]): MatchSettings | null {
  if (!record(patch)) return null;
  return sanitizeLocalMatchPreferences({
    ...current,
    ...patch,
    modeSettings: {
      ...(patch.mode && patch.mode !== current.mode ? {} : current.modeSettings),
      ...(record(patch.modeSettings) ? patch.modeSettings : {}),
    },
  }, modes);
}

/** An earlier reply must not overwrite an option the user has just changed again. */
export function acknowledgesLocalMatchPreferences(actual: MatchSettings, desired: MatchSettings): boolean {
  return actual.mode === desired.mode && actual.legsToWinSet === desired.legsToWinSet
    && actual.setsToWinMatch === desired.setsToWinMatch
    && Object.entries(desired.modeSettings).every(([key, value]) => actual.modeSettings[key] === value);
}
