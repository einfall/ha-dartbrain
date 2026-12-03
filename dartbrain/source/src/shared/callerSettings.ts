/** Installation-wide caller preferences. Audio always comes from a locally installed package. */
export interface CallerSettings {
  enabled: boolean;
  activeCallerId: string;
  random: boolean;
  volume: number;
  everyDart: boolean;
  totals: boolean;
  checkouts: boolean;
  events: boolean;
  players: boolean;
}
export const defaultCallerSettings: CallerSettings = {
  enabled: false, activeCallerId: '', random: false, volume: 80,
  everyDart: false, totals: true, checkouts: true, events: true, players: false,
};
const flags = ['enabled', 'random', 'everyDart', 'totals', 'checkouts', 'events', 'players'] as const;
export function validateCallerSettings(value: unknown): CallerSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Ungültige Caller-Einstellungen.');
  const row = value as Record<string, unknown>;
  if (typeof row.activeCallerId !== 'string' || row.activeCallerId !== '' && !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(row.activeCallerId)
    || typeof row.volume !== 'number' || !Number.isFinite(row.volume) || row.volume < 0 || row.volume > 100
    || flags.some(key => typeof row[key] !== 'boolean')) throw new Error('Ungültige Caller-Einstellungen.');
  return { enabled: row.enabled as boolean, activeCallerId: row.activeCallerId, random: row.random as boolean, volume: row.volume,
    everyDart: row.everyDart as boolean, totals: row.totals as boolean, checkouts: row.checkouts as boolean,
    events: row.events as boolean, players: row.players as boolean };
}
/** Legacy browser settings cannot enable remote URL/device speech in the local-only caller. */
export function parseCallerSettings(input: unknown): CallerSettings {
  try { return validateCallerSettings(typeof input === 'string' ? JSON.parse(input) : input); }
  catch { return { ...defaultCallerSettings }; }
}
