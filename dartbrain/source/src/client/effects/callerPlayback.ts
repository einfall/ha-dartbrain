import type { CallerFile, CallerLibraryEntry, CallerManifest } from '../../shared/callerLibrary';
import { getCallerManifest } from '../hooks/useCallerLibrary';
import type { CallerAnnouncement, CallerSettings } from './callerModel';
import { queueAudio } from './audioQueue';
import { playLocalSound, unlockEffectSound } from './playback';

export type CallerPlaybackResult = { fallback: false; result: 'played' | 'blocked' | 'unavailable' | 'aborted' };
const voiceChoices = new Map<string, string>();

/** Local canonical URLs only, optionally below Home Assistant's same-origin Ingress prefix. */
export function localCallerUrl(value: string): string {
  if (!value.startsWith('/') || value.startsWith('//') || value.includes(String.fromCharCode(92))) throw new Error('Caller-Dateien müssen lokal gespeichert sein.');
  const origin = new URL(typeof location === 'undefined' ? 'https://dartbrain.invalid/' : location.href).origin;
  const url = new URL(value, origin);
  const pattern = new RegExp('^(?:/api/ingress/[A-Za-z0-9_-]+)?/api/dartbrain/callers/[a-z0-9][a-z0-9_-]{0,63}/files/[a-f0-9]{64}[.](?:mp3|wav)$');
  if (url.origin !== origin || url.username || url.password || !pattern.test(value) || !pattern.test(url.pathname) || url.hash || url.search) throw new Error('Ungültige lokale Caller-Datei.');
  return value;
}
/** Local clips reuse the existing Safari-unlocked WebAudio context and gain/recovery path. */
export function unlockCallerAudio(): void { void unlockEffectSound(); }
export function installAutomaticCallerAudio(isEnabled: () => boolean): () => void {
  const unlock = () => { if (isEnabled()) unlockCallerAudio(); };
  document.addEventListener('pointerdown', unlock, true); document.addEventListener('keydown', unlock, true);
  return () => { document.removeEventListener('pointerdown', unlock, true); document.removeEventListener('keydown', unlock, true); };
}
async function playClip(file: CallerFile, volume: number, signal: AbortSignal): Promise<CallerPlaybackResult['result']> {
  try { return await playLocalSound(localCallerUrl(file.url), volume, signal); }
  catch { return signal.aborted ? 'aborted' : 'unavailable'; }
}

function findFile(manifest: CallerManifest, alternatives: readonly string[]): CallerFile | undefined {
  for (const trigger of alternatives) {
    const id = manifest.triggers[trigger.toLowerCase()]?.[0];
    if (!id) continue;
    const file = manifest.files.find(file => file.id === id);
    if (file) return file;
  }
}
export function resolveCallerFiles(manifest: CallerManifest, announcement: CallerAnnouncement): CallerFile[] {
  const direct = findFile(manifest, announcement.files.slice(0, 1));
  if (direct) return [direct];
  if (announcement.parts?.length) {
    const parts = announcement.parts.map(alternatives => findFile(manifest, alternatives));
    if (parts.every((file): file is CallerFile => file !== undefined)) return parts;
  }
  const fallback = findFile(manifest, announcement.files.slice(1));
  return fallback ? [fallback] : [];
}
function chooseEntry(entries: readonly CallerLibraryEntry[], settings: CallerSettings, key: string): CallerLibraryEntry | undefined {
  const installed = entries.filter(entry => entry.manifest);
  if (!settings.random) return installed.find(entry => entry.source.id === settings.activeCallerId);
  const previous = voiceChoices.get(key);
  let selected = installed.find(entry => entry.source.id === previous);
  if (!selected) {
    selected = installed[Math.floor(Math.random() * installed.length)];
    if (selected) { voiceChoices.set(key, selected.source.id); if (voiceChoices.size > 128) voiceChoices.delete(voiceChoices.keys().next().value!); }
  }
  return selected;
}

/** Release the shared audio lane immediately on navigation, even if a manifest HTTP fetch stalls. */
function manifestForCaller(request: Promise<CallerManifest>, signal: AbortSignal): Promise<CallerManifest> {
  if (signal.aborted) return Promise.reject(new DOMException('Caller beendet.', 'AbortError'));
  return new Promise((resolve, reject) => {
    const abort = () => reject(new DOMException('Caller beendet.', 'AbortError'));
    signal.addEventListener('abort', abort, { once: true });
    request.then(manifest => { signal.removeEventListener('abort', abort); resolve(manifest); },
      error => { signal.removeEventListener('abort', abort); reject(error); });
  });
}
export function playCaller(announcement: CallerAnnouncement, settings: CallerSettings, signal: AbortSignal,
  library: readonly CallerLibraryEntry[] = []): Promise<CallerPlaybackResult> {
  return queueAudio(async () => {
    if (signal.aborted) return { fallback: false as const, result: 'aborted' as const };
    const entry = chooseEntry(library, settings, announcement.voiceKey ?? announcement.key);
    if (!entry?.manifest) return { fallback: false as const, result: 'unavailable' as const };
    try {
      const manifest = await manifestForCaller(getCallerManifest(entry.source.id, entry.manifest.revision, 'playback'), signal);
      if (signal.aborted) return { fallback: false as const, result: 'aborted' as const };
      const files = resolveCallerFiles(manifest, announcement);
      if (!files.length) return { fallback: false as const, result: 'unavailable' as const };
      for (const file of files) {
        const result = await playClip(file, settings.volume, signal);
        if (result !== 'played') return { fallback: false as const, result };
      }
      return { fallback: false as const, result: 'played' as const };
    } catch { return { fallback: false as const, result: signal.aborted ? 'aborted' as const : 'unavailable' as const }; }
  }, signal).then(result => result ?? { fallback: false, result: 'aborted' });
}
export function previewCallerFile(file: CallerFile, volume: number, signal: AbortSignal = new AbortController().signal): Promise<CallerPlaybackResult> {
  unlockCallerAudio();
  return queueAudio(async () => {
    return { fallback: false as const, result: await playClip(file, volume, signal) };
  }, signal).then(result => result ?? { fallback: false, result: 'aborted' });
}
export function playCallerPreview(packId: string, library: readonly CallerLibraryEntry[], volume: number, signal: AbortSignal): Promise<CallerPlaybackResult> {
  unlockCallerAudio();
  return playCaller({ key: 'preview', text: '180', files: ['180', 'gameon'] },
    { enabled: true, activeCallerId: packId, random: false, volume, everyDart: false, totals: true, checkouts: true, events: true, players: false }, signal, library);
}
export class CallerQueue {
  private controller = new AbortController();
  constructor(private readonly onResult: (result: CallerPlaybackResult) => void) {}
  enqueue(announcement: CallerAnnouncement, settings: CallerSettings, library: readonly CallerLibraryEntry[]): void {
    void playCaller(announcement, settings, this.controller.signal, library).then(result => {
      if (result.result !== 'aborted') this.onResult(result);
    });
  }
  stop(): void { this.controller.abort(); this.controller = new AbortController(); }
}
