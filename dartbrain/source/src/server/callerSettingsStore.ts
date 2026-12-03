import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultCallerSettings, validateCallerSettings, type CallerSettings } from '../shared/callerSettings';
import type { CallerLibraryState } from '../shared/callerLibrary';
import { dartbrainDataDir, writePrivateJson } from './dartbrainStorage';
import { InputError } from './effectAssets';

let cached: { directory: string; settings: CallerSettings } | null = null;

/** Small installation-wide preferences, read once rather than touching disk for every dart. */
export function readCallerSettings(): CallerSettings {
  const directory = dartbrainDataDir();
  if (cached?.directory === directory) return { ...cached.settings };
  let settings = { ...defaultCallerSettings };
  try { settings = validateCallerSettings(JSON.parse(readFileSync(join(directory, 'caller-settings.json'), 'utf8'))); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      // Preserve a damaged/legacy document; an explicit settings save is needed to replace it.
      settings = { ...defaultCallerSettings };
    }
  }
  cached = { directory, settings };
  return { ...settings };
}

export function saveCallerSettings(input: unknown, library: CallerLibraryState): CallerSettings {
  let settings: CallerSettings;
  try { settings = validateCallerSettings(input); }
  catch (error) { throw new InputError(error instanceof Error ? error.message : 'Ungültige Caller-Einstellungen.'); }
  const installed = library.callers.filter(entry => entry.manifest && entry.manifest.fileCount > 0);
  if (settings.activeCallerId && !installed.some(entry => entry.source.id === settings.activeCallerId)) {
    throw new InputError('Die gewählte Caller-Stimme ist nicht lokal installiert.');
  }
  if (settings.enabled && (!installed.length || (!settings.random && !settings.activeCallerId))) {
    throw new InputError('Bitte zuerst eine lokale Caller-Stimme installieren und auswählen.');
  }
  writePrivateJson('caller-settings.json', settings);
  cached = { directory: dartbrainDataDir(), settings };
  return { ...settings };
}

/** Explicit deletion cannot leave a non-existent active voice enabled. */
export function reconcileCallerSettings(library: CallerLibraryState): CallerSettings {
  const settings = readCallerSettings();
  const installed = library.callers.filter(entry => entry.manifest && entry.manifest.fileCount > 0);
  const missing = settings.activeCallerId && !installed.some(entry => entry.source.id === settings.activeCallerId);
  if (!missing && (!settings.enabled || installed.length)) return settings;
  return saveCallerSettings({ ...settings, activeCallerId: missing ? '' : settings.activeCallerId,
    enabled: settings.enabled && settings.random && installed.length > 0 }, library);
}
