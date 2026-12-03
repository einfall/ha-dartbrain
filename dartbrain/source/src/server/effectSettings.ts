import { dartbrainEnv } from './dartbrainPaths';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EffectRule, EffectSettings } from '../shared/dartEffects';
import { currentEffectAssetUrl, effectTriggerKeys, gameEffectTypes, giphySelection, MAX_GIPHY_SELECTION } from '../shared/dartEffects';
import { existingEffectAsset, InputError, renewEffectAsset, sweepEffectAssets } from './effectAssets';
import { dartbrainDataDir, writePrivateJson } from './dartbrainStorage';
import { parseMyinstantsSound } from './myinstants';
import { parseVoicySound } from './voicy';

function record(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InputError('Ungültige Effekt-Einstellungen.');
  return input as Record<string, unknown>;
}

function validField(value: unknown): value is string {
  return typeof value === 'string' && /^(?:miss|SB|DB|[SDT](?:[1-9]|1\d|20))$/.test(value);
}

function validGiphyId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9]{1,100}$/i.test(value);
}

function parseRule(input: unknown, asset: typeof existingEffectAsset): EffectRule {
  const row = record(input);
  if (typeof row.id !== 'string' || !/^[a-z0-9_-]{1,100}$/i.test(row.id)) throw new InputError('Ungültige Regel-ID.');
  const selector = record(row.match);
  let match: EffectRule['match'];
  if (selector.kind === 'field' && validField(selector.value)) {
    match = { kind: 'field', value: selector.value };
  } else if (selector.kind === 'fields' && Array.isArray(selector.value) && selector.value.length > 0 &&
      selector.value.length <= 63 && selector.value.every(validField)) {
    match = { kind: 'fields', value: selector.value };
  } else if (selector.kind === 'ring' && (selector.value === 'D' || selector.value === 'T')) {
    match = { kind: 'ring', value: selector.value };
  } else if (selector.kind === 'points' && Number.isInteger(selector.value) && (selector.value as number) >= 0 && (selector.value as number) <= 60) {
    match = { kind: 'points', value: selector.value as number };
  } else if (selector.kind === 'game' && gameEffectTypes.some(event => event === selector.value)) {
    match = { kind: 'game', value: selector.value as (typeof gameEffectTypes)[number] };
  } else throw new InputError('Ungültiger Auslöser.');
  if (row.enabled !== undefined && typeof row.enabled !== 'boolean') throw new InputError('Ungültiger Effektschalter.');
  const soundInput = row.sound === null ? null : record(row.sound);
  const visualInput = row.visual === null ? null : record(row.visual);
  if (!soundInput && !visualInput) throw new InputError('Bitte mindestens eine Bild- oder Tonquelle auswählen.');
  if (soundInput && soundInput.kind !== 'asset') throw new InputError('Ungültige Tonquelle.');
  if ([soundInput?.myinstants, soundInput?.voicy, soundInput?.caller].filter(source => source !== undefined).length > 1) throw new InputError('Mehrere Tonquellen hinterlegt.');
  let sound = soundInput && asset(soundInput.url, 'sound');
  if (sound && soundInput?.myinstants !== undefined) {
    const myinstants = parseMyinstantsSound(soundInput.myinstants);
    if (!myinstants) throw new InputError('Ungültige Myinstants-Quelle.');
    sound = { ...sound, myinstants };
  }
  if (sound && soundInput?.voicy !== undefined) {
    const voicy = parseVoicySound(soundInput.voicy);
    if (!voicy) throw new InputError('Ungültige Voicy-Quelle.');
    sound = { ...sound, voicy };
  }
  if (sound && soundInput?.caller !== undefined) {
    const caller = record(soundInput.caller);
    if (typeof caller.id !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(caller.id)
      || typeof caller.fileId !== 'string' || !/^[a-f0-9]{64}\.(?:mp3|wav)$/.test(caller.fileId)
      || typeof caller.name !== 'string' || !caller.name.trim() || caller.name.length > 120
      || typeof caller.fileName !== 'string' || !caller.fileName.trim() || caller.fileName.length > 250
      || /[\x00-\x1f]/.test(caller.name + caller.fileName)) throw new InputError('Ungültige Caller-Quelle.');
    sound = { ...sound, caller: { id: caller.id, name: caller.name.trim(), fileId: caller.fileId, fileName: caller.fileName.trim() } };
  }
  let visual: EffectRule['visual'] = null;
  if (visualInput?.kind === 'giphy') {
    const ids = 'ids' in visualInput ? visualInput.ids : [visualInput.id];
    if (!Array.isArray(ids) || !ids.length || ids.length > MAX_GIPHY_SELECTION ||
        !ids.every(validGiphyId) || new Set(ids).size !== ids.length) {
      throw new InputError('Ungültige GIPHY-Auswahl.');
    }
    visual = giphySelection(ids);
  } else if (visualInput?.kind === 'asset') visual = asset(visualInput.url, 'visual');
  else if (visualInput) throw new InputError('Ungültige Bildquelle.');
  return { id: row.id, match, sound, visual, ...(row.enabled === false && { enabled: false }) };
}

function readStoredEffects(): EffectSettings {
  try {
    const settings = JSON.parse(readFileSync(join(dartbrainDataDir(), 'effects.json'), 'utf8')) as EffectSettings;
    for (const { sound, visual } of settings.rules) {
      if (sound) sound.url = currentEffectAssetUrl(sound.url);
      if (visual?.kind === 'asset') visual.url = currentEffectAssetUrl(visual.url);
    }
    return settings;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { rules: [], giphyApiKey: '' };
    throw err;
  }
}

function withGiphyKey(settings: EffectSettings): EffectSettings {
  const configured = dartbrainEnv('GIPHY_API_KEY')?.trim();
  return configured ? { ...settings, giphyApiKey: configured } : settings;
}

export function readEffects(): EffectSettings {
  return withGiphyKey(readStoredEffects());
}

export function validateEffects(input: unknown, asset = existingEffectAsset): EffectSettings {
  const raw = record(input);
  if (!Array.isArray(raw.rules) || raw.rules.length > 128) throw new InputError('Maximal 128 Trefferregeln sind erlaubt.');
  if (typeof raw.giphyApiKey !== 'string' || !/^[\x21-\x7e]{0,256}$/.test(raw.giphyApiKey)) throw new InputError('Ungültiger GIPHY-App-Schlüssel.');
  const rules = raw.rules.map(rule => parseRule(rule, asset));
  for (const keys of [rules.map(r => r.id), rules.flatMap(r => effectTriggerKeys(r.match))]) {
    if (new Set(keys).size !== keys.length) throw new InputError('Regel-ID und Auslöser müssen eindeutig sein.');
  }
  return { rules, giphyApiKey: raw.giphyApiKey };
}

function effectUrls(rules: EffectRule[]): Set<string> {
  const urls = new Set<string>();
  for (const { sound, visual } of rules) {
    if (sound) urls.add(sound.url);
    if (visual?.kind === 'asset') urls.add(visual.url);
  }
  return urls;
}

export function cleanUnusedEffects(now = Date.now()): number {
  return sweepEffectAssets(effectUrls(readEffects().rules), now);
}

export function saveEffects(input: unknown): EffectSettings {
  const previous = readStoredEffects();
  const raw = record(input);
  const settings = validateEffects({ ...raw, giphyApiKey: raw.giphyApiKey ?? previous.giphyApiKey });
  const next = effectUrls(settings.rules);
  // Grace starts when the final saved reference is removed, including bulk import.
  for (const url of effectUrls(previous.rules)) if (!next.has(url)) renewEffectAsset(url);
  writePrivateJson('effects.json', settings);
  return withGiphyKey(settings);
}
