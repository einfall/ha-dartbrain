import { APP_COLOR_SCHEME_STORAGE_KEYS, loadAppColorScheme } from '../../layout/appColorScheme';
import { APP_ZOOM_STORAGE_KEYS, loadAppZoom, parseAppZoom, type AppZoomTarget } from '../../layout/appZoom';
import {
  FRONTEND_BREAKPOINTS, LIVE_MATCH_LAYOUTS, MATCH_LAYOUT_PROFILES, MATCH_LAYOUT_STORAGE_KEY, MATCH_LAYOUT_VERSION,
  PORTRAIT_MATCH_LAYOUTS, SUMMARY_MATCH_BOARD_LAYOUTS,
  parseStoredMatchLayouts, type FrontendBreakpoint, type MatchLayoutProfile,
} from '../../layout/frontendLayout';
import { loadMediaEnabled, loadStraightenVideo, STRAIGHTEN_VIDEO_KEY } from '../../lib/mediaStorage';
import { GRACE_MINUTES, STANDBY_MINUTES } from '../../lib/scorerPower';
import { loadSettings } from '../../lib/scorerStorage';
import { DEFAULT_CONFIRMATION_FRAMES } from '../../../shared/vision/recognitionSettings';
import { defaultCallerSettings, validateCallerSettings } from '../../../shared/callerSettings';
import { callerSettings } from '../../effects/callerPreferences';

const MEDIA_KEY = 'dartbrain_media';
const SCORER_KEY = 'dartbrain_scorer_settings';
const APPS = ['frontend', 'scorer'] as const;
const CARDS = { 'match-live': LIVE_MATCH_LAYOUTS.lg!, 'match-portrait': PORTRAIT_MATCH_LAYOUTS.lg!, 'match-summary': SUMMARY_MATCH_BOARD_LAYOUTS.lg! };

function invalid(field: string): never {
  throw new Error(`Ungültige Geräteeinstellung in der Sicherung (${field}).`);
}

function record(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return invalid(field);
  return value as Record<string, unknown>;
}

function bool(value: unknown, field: string): boolean {
  return typeof value === 'boolean' ? value : invalid(field);
}

function number(value: unknown, min: number, max: number, field: string, integer = true): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max
      || (integer && !Number.isInteger(value))) return invalid(field);
  return value;
}

function appearance(value: unknown): { scheme: 'light' | 'dark'; zoom: number } {
  const { scheme, zoom } = record(value, 'Darstellung');
  if (scheme !== 'light' && scheme !== 'dark') return invalid('Farbschema');
  if (typeof zoom !== 'number' || parseAppZoom(String(zoom)) === null) return invalid('Zoom');
  return { scheme, zoom };
}

// Hardware diagnostics, camera selection, calibration and onboarding belong to the destination.
function scorer(value: unknown) {
  const input = record(value, 'Scorer');
  const { model, media } = input;
  if (model !== 's_960' && model !== 's_1280') return invalid('Erkennungsmodell');
  if (media !== 'disabled' && media !== 'stills' && media !== 'video') return invalid('Kameramedien');
  return {
    model, media,
    periodicBoardChecks: bool(input.periodicBoardChecks, 'periodicBoardChecks'),
    boardThreshold: number(input.boardThreshold, 0, 1, 'boardThreshold', false),
    tipThreshold: number(input.tipThreshold, 0, 1, 'tipThreshold', false),
    confirmationFrames: input.confirmationFrames === undefined ? DEFAULT_CONFIRMATION_FRAMES
      : number(input.confirmationFrames, 1, 3, 'confirmationFrames'),
    screensaver: bool(input.screensaver, 'screensaver'),
    cameraOffAfterMinutes: number(input.cameraOffAfterMinutes, GRACE_MINUTES.min, GRACE_MINUTES.max, 'cameraOffAfterMinutes'),
    standbyAfterMinutes: number(input.standbyAfterMinutes, STANDBY_MINUTES.min, STANDBY_MINUTES.max, 'standbyAfterMinutes'),
    boardMask: bool(input.boardMask, 'boardMask'),
    motionAnimations: bool(input.motionAnimations, 'motionAnimations'),
  };
}

function caller(value: unknown) {
  if (value === undefined) return { ...defaultCallerSettings };
  const input = record(value, 'Caller');
  // Old device/URL caller documents are retained as a disabled migration, never replayed remotely.
  if (input.source === 'device' || input.source === 'url') return { ...defaultCallerSettings };
  try { return validateCallerSettings(input); } catch { return invalid('Caller'); }
}

type ProfileMap<T> = Partial<Record<MatchLayoutProfile, Partial<Record<FrontendBreakpoint, T>>>>;

function profileMap<T>(value: unknown, read: (cell: unknown, cardIds: string[]) => T): ProfileMap<T> {
  const profiles = record(value, 'Layouts');
  const result: ProfileMap<T> = {};
  for (const profile of MATCH_LAYOUT_PROFILES) {
    if (profiles[profile] === undefined) continue;
    const saved = record(profiles[profile], profile);
    const breakpoints: Partial<Record<FrontendBreakpoint, T>> = {};
    const ids = CARDS[profile].map(item => item.i);
    for (const breakpoint of FRONTEND_BREAKPOINTS) {
      if (saved[breakpoint] !== undefined) breakpoints[breakpoint] = read(saved[breakpoint], ids);
    }
    result[profile] = breakpoints;
  }
  return result;
}

function grid(value: unknown, ids: string[]) {
  if (!Array.isArray(value) || value.length > 100) return invalid('Layoutkarten');
  const seen = new Set<string>();
  return value.flatMap(raw => {
    const { i, x, y, w, h } = record(raw, 'Layoutkarte');
    if (typeof i !== 'string') return invalid('Layoutkarte');
    if (!ids.includes(i)) return []; // Cards retired in a newer version have no destination.
    if (seen.has(i)) return invalid('Doppelte Layoutkarte');
    seen.add(i);
    return [{ i, x: number(x, 0, 10_000, 'x'), y: number(y, 0, 10_000, 'y'),
      w: number(w, 1, 10_000, 'w'), h: number(h, 1, 10_000, 'h') }];
  });
}

function titles(value: unknown, ids: string[]) {
  const input = record(value, 'Titelleisten');
  return Object.fromEntries(ids.filter(id => Object.hasOwn(input, id)).map(id => [id, bool(input[id], id)]));
}

function layout(value: unknown) {
  if (value === null) return null;
  const data = record(value, 'Layout');
  if (data.version !== MATCH_LAYOUT_VERSION) return invalid('Layoutversion');
  return {
    version: MATCH_LAYOUT_VERSION, profiles: profileMap(data.profiles, grid),
    ...(data.inactive === undefined ? {} : { inactive: profileMap(data.inactive, grid) }),
    ...(data.titleBars === undefined ? {} : { titleBars: profileMap(data.titleBars, titles) }),
  };
}

export interface BrowserBackup {
  version: 1;
  appearance: Record<AppZoomTarget, ReturnType<typeof appearance>>;
  layout: ReturnType<typeof layout>;
  media: { enabled: boolean; straightenVideo: boolean };
  scorer: ReturnType<typeof scorer>;
  caller: ReturnType<typeof caller>;
}

export function parseBrowserBackup(value: unknown): BrowserBackup {
  const data = record(value, 'Geräteeinstellungen');
  if (data.version !== 1) return invalid('Version');
  const apps = record(data.appearance, 'Darstellung');
  const media = record(data.media, 'Medien');
  return {
    version: 1,
    appearance: { frontend: appearance(apps.frontend), scorer: appearance(apps.scorer) },
    layout: layout(data.layout),
    media: { enabled: bool(media.enabled, 'Medien'), straightenVideo: bool(media.straightenVideo, 'Video entzerren') },
    scorer: scorer(data.scorer),
    caller: caller(data.caller),
  };
}

export function readBrowserBackup(): BrowserBackup {
  const app = (target: AppZoomTarget) => ({ scheme: loadAppColorScheme(target), zoom: loadAppZoom(target) });
  const savedLayout = localStorage.getItem(MATCH_LAYOUT_STORAGE_KEY);
  return parseBrowserBackup({
    version: 1,
    appearance: { frontend: app('frontend'), scorer: app('scorer') },
    layout: parseStoredMatchLayouts(savedLayout),
    media: { enabled: loadMediaEnabled(), straightenVideo: loadStraightenVideo() },
    scorer: loadSettings(),
    caller: callerSettings(),
  });
}

// Apply only to storage. Existing matches, sockets, camera tracks and media permissions stay live.
export function applyBrowserBackup(parsed: BrowserBackup): void {
  const data = parseBrowserBackup(parsed);
  const writes = new Map<string, string | null>();
  for (const app of APPS) {
    writes.set(APP_COLOR_SCHEME_STORAGE_KEYS[app], data.appearance[app].scheme);
    writes.set(APP_ZOOM_STORAGE_KEYS[app], String(data.appearance[app].zoom));
  }
  writes.set(MEDIA_KEY, data.media.enabled ? '1' : '0');
  writes.set(STRAIGHTEN_VIDEO_KEY, data.media.straightenVideo ? '1' : '0');
  writes.set(MATCH_LAYOUT_STORAGE_KEY, data.layout === null ? null : JSON.stringify(data.layout));
  writes.set(SCORER_KEY, JSON.stringify({ ...loadSettings(), ...data.scorer }));
  // Caller is installation-wide. Only the authenticated server caller restore changes it;
  // restoring one browser's layout cannot overwrite settings for every other display.

  const previous = new Map<string, string | null>();
  const write = (key: string, value: string | null) => {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  };
  try {
    for (const [key, value] of writes) {
      const old = localStorage.getItem(key);
      if (old === value) continue;
      write(key, value);
      previous.set(key, old);
    }
  } catch (error) {
    for (const [key, old] of [...previous].reverse()) write(key, old);
    throw error;
  }
}
