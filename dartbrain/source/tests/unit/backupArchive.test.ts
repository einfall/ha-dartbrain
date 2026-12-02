import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { backupAssetRequestUrl, canonicalBackupAssetUrl, makeBackupArchive, openBackupArchive } from '../../src/client/components/dartbrain/backupArchive';
import { applyBackup, exportSelectedManifest, exportManifest, previewBackup } from '../../src/server/backup';
import { cleanUnusedEffects, readEffects, saveEffects } from '../../src/server/effectSettings';
import { EFFECT_ASSET_GRACE_MS, existingEffectAsset, readEffectAssetForBackup, storeEffectAsset } from '../../src/server/effectAssets';
import { closeProfileDatabase, findProfile, saveProfile } from '../../src/server/profiles';
import { closeTrainingDatabase, trainingRevision, saveTrainingSettings } from '../../src/server/trainingStore';
import { exportBrokerSettings, mqttBoardKey, saveMqttSettings } from '../../src/server/mqtt';

let dir: string;
const a = 'a'.repeat(64), b = 'b'.repeat(64);
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dart-zip-'));
  vi.stubEnv('DARTBRAIN_DATA_DIR', dir);
  saveMqttSettings({ ...exportBrokerSettings(), host: '', username: '', password: '', enabled: false }, '');
});
afterEach(() => { closeProfileDatabase(); closeTrainingDatabase(); vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); });

it('round-trips five distinct 20 MiB sounds as original binary ZIP entries on an empty server', async () => {
  const size = 20 * 1024 * 1024;
  const rules = Array.from({ length: 5 }, (_, index) => {
    const bytes = Buffer.alloc(size, index);
    bytes.write('ID3');
    return { id: 'r' + index, match: { kind: 'points', value: index }, visual: null, sound: storeEffectAsset(bytes, 'sound') };
  });
  saveEffects({ rules, giphyApiKey: 'local-giphy' });
  const profile = saveProfile({ name: 'Ben' });
  const backup = exportManifest(true);
  const zip = await makeBackupArchive(backup, async item => new Blob([Uint8Array.from(readEffectAssetForBackup(item.url, item.kind))]));
  expect(zip.size).toBeGreaterThan(5 * size);
  expect(zip.size).toBeLessThan(5 * size + 64 * 1024);
  const light = await makeBackupArchive(exportManifest(false), async () => { throw new Error('Should not read any media'); });
  expect(light.size).toBeLessThan(16 * 1024);
  const full = await openBackupArchive(zip), metadata = await openBackupArchive(light);
  rmSync(join(dir, 'assets'), { recursive: true, force: true });
  closeProfileDatabase();
  rmSync(join(dir, 'profiles.sqlite'));
  saveEffects({ rules: [{ id: 'local', match: { kind: 'field', value: 'T20' }, sound: null, visual: { kind: 'giphy', id: 'example' } }], giphyApiKey: 'destination' });
  const preview = previewBackup(metadata.backup, a);
  expect(preview.missingMedia).toBe(5);
  applyBackup({ backup: metadata.backup, revision: preview.revision, importSettings: true, choices: {} }, a);
  expect(readEffects().rules[0].id).toBe('local');
  expect(findProfile(profile.id)?.name).toBe('Ben');
  const plan = previewBackup(full.backup, a);
  expect(() => applyBackup({ backup: full.backup, revision: plan.revision, importSettings: true, choices: {} }, a)).toThrow(/Mediendatei/);
  for (const item of full.backup.assets) {
    const bytes = Buffer.from(await (await full.media!(item)).arrayBuffer());
    const hash = createHash('sha256').update(bytes).digest('hex');
    expect(item.url.endsWith(hash + '.mp3')).toBe(true);
    expect(storeEffectAsset(bytes, item.kind).url).toBe(item.url);
  }
  applyBackup({ backup: full.backup, revision: plan.revision, importSettings: true, choices: {} }, a);
  expect(readEffects()).toEqual({ rules, giphyApiKey: 'destination' });
}, 30_000);

it('keeps another display on import, shows an unassigned target, and moves each integration independently', () => {
  const backup = exportManifest(false);
  backup.settings.training.enabled = true;
  const restore = (bindings = {}) => applyBackup({ backup, revision: previewBackup(backup, b).revision, choices: {}, importSettings: true, bindings }, b);
  expect(previewBackup(backup, b).bindings).toEqual({ mqtt: 'unassigned', training: 'unassigned' });
  restore();
  expect(trainingRevision()).toEqual({ enabled: false, boardKey: null });
  expect(mqttBoardKey()).toBeNull();
  saveMqttSettings({ ...exportBrokerSettings(), password: '' }, a);
  saveTrainingSettings({ enabled: true }, a);
  expect(previewBackup(backup, b).bindings).toEqual({ mqtt: 'other', training: 'other' });
  restore();
  expect(trainingRevision().boardKey).toBe(a);
  expect(mqttBoardKey()).toBe(a);
  restore({ training: 'this' });
  expect(trainingRevision().boardKey).toBe(b);
  expect(mqttBoardKey()).toBe(a);
  expect(JSON.stringify(backup)).not.toMatch(/boardKey|giphyApiKey|password"|a{64}|b{64}/);
});

it('retains shared assets, grants a fresh grace period after final unlink or re-upload, and removes expired unused uploads', () => {
  const media = Buffer.from('ID3-shared-sound');
  const sound = storeEffectAsset(media, 'sound');
  const orphan = storeEffectAsset(Buffer.from('ID3-unused-sound'), 'sound');
  const rules = [1, 2].map(value => ({ id: String(value), match: { kind: 'points', value }, sound, visual: null }));
  const file = (url: string) => join(dir, 'assets', url.split('/').at(-1)!);
  const old = new Date(Date.now() - 2 * EFFECT_ASSET_GRACE_MS);
  saveEffects({ rules, giphyApiKey: '' });
  for (const { url } of [sound, orphan]) utimesSync(file(url), old, old);
  saveEffects({ rules: rules.slice(1), giphyApiKey: '' });
  expect(cleanUnusedEffects()).toBe(1);
  expect(readFileSync(file(sound.url))).toEqual(media);
  saveEffects({ rules: [], giphyApiKey: '' });
  expect(cleanUnusedEffects()).toBe(0);
  utimesSync(file(sound.url), old, old);
  storeEffectAsset(media, 'sound');
  expect(cleanUnusedEffects()).toBe(0);
  expect(cleanUnusedEffects(Date.now() + EFFECT_ASSET_GRACE_MS + 1000)).toBe(1);
  expect(() => existingEffectAsset(sound.url, 'sound')).toThrow(/gefunden/);
});


it('round-trips an effects-only version 3 ZIP with binary media and rejects malformed selection flags', async () => {
  const bytes = Buffer.from('ID3-selected-sound');
  const sound = storeEffectAsset(bytes, 'sound');
  saveEffects({ rules: [{ id: 'selected', match: { kind: 'field', value: 'T20' }, sound, visual: null }] });
  saveProfile({ name: 'Excluded' });
  const manifest = exportSelectedManifest({ profileIds: [], effects: true, settings: false, includeMedia: true });
  const zip = await makeBackupArchive(manifest, async () => new Blob([bytes]));
  const opened = await openBackupArchive(zip);
  expect(opened.backup).toEqual(manifest);
  expect(Buffer.from(await (await opened.media!(manifest.assets[0])).arrayBuffer())).toEqual(bytes);
  expect(opened.backup.profiles).toEqual([]);
  expect(opened.backup.settings.mqtt).toBeUndefined();
  const damaged = { ...manifest, sections: undefined };
  const invalid = await makeBackupArchive(damaged as unknown as typeof manifest, async () => new Blob([bytes]));
  await expect(openBackupArchive(invalid)).rejects.toThrow(/beschädigte/);
});


it('keeps archive media references portable while accepting trusted relative ingress upload URLs', () => {
  const name = 'a'.repeat(64) + '.mp3';
  const canonical = '/api/dartbrain/assets/' + name;
  expect(canonicalBackupAssetUrl('/api/ingress/dartbrain_app' + canonical)).toBe(canonical);
  expect(canonicalBackupAssetUrl('/api/dartcounter/assets/' + name)).toBe(canonical);
  expect(backupAssetRequestUrl(canonical)).toBe(canonical);
  expect(() => canonicalBackupAssetUrl('https://untrusted.test' + canonical)).toThrow();
  expect(() => canonicalBackupAssetUrl('/api/ingress/app/api/dartbrain/assets/../secret')).toThrow();
});
