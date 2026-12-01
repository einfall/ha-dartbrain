import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { applyBackup, exportBackup, finishBackupImport, previewBackup } from '../../src/server/backup';
import { closeProfileDatabase, findProfile, profileDatabase, profileHistory, saveProfile } from '../../src/server/profiles';
import { readEffects, saveEffects } from '../../src/server/effectSettings';
import { existingEffectAsset, storeEffectAsset } from '../../src/server/effectAssets';
import { exportBrokerSettings, saveMqttSettings } from '../../src/server/mqtt';
import { closeTrainingDatabase, saveTrainingSettings, trainingRevision } from '../../src/server/trainingStore';
import type { DartBrainBackup, ProfileChoice } from '../../src/shared/backup';
import type { ProfileMatchResult } from '../../src/shared/profiles';

const owner = 'a'.repeat(64);
const bobId = '00000000-2222-4444-aaaa-000000000000';
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dart-backup-'));
  vi.stubEnv('DARTBRAIN_DATA_DIR', dir);
  saveMqttSettings({ enabled: false, tls: false, host: '', port: 1883, username: '', password: '', topic: 'dart/wurf', visitTopic: 'dart/aufnahme' }, owner);
});
afterEach(() => { closeProfileDatabase(); closeTrainingDatabase(); vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); });
const score = (matchId: string): ProfileMatchResult => ({ matchId, finishedAt: 123, mode: 'x01', startScore: 301, won: true,
  legs: 1, legsWon: 1, points: 301, darts: 15, bestVisit: 85, bestCheckout: 16, count180: 0 });
function apply(backup: DartBrainBackup, choices: Record<string, ProfileChoice> = {}, importSettings = false) {
  return applyBackup({ backup, revision: previewBackup(backup).revision, choices, importSettings }, owner);
}

it('compares metadata timestamps and handles unknown, older, equal and stale previews without changing local data', () => {
  const { id } = saveProfile({ name: 'Ben', avatarId: '3' });
  const backup = exportBackup();
  const incoming = backup.profiles[0];
  const originalTime = incoming.modifiedAt!;
  incoming.name = 'Benjamin';
  for (const [time, status, suggested] of [
    [originalTime - 1, 'older', 'keep'], [null, 'different', 'keep'],
    [originalTime, 'different', 'keep'], [originalTime + 1, 'newer', 'import'],
  ] as const) {
    incoming.modifiedAt = time;
    expect(previewBackup(backup).profiles[0]).toMatchObject({ name: 'Benjamin', localName: 'Ben', status, suggested });
  }
  const stale = previewBackup(backup);
  saveProfile({ name: 'Ben neu', avatarId: '3' }, id);
  expect(() => applyBackup({ backup, revision: stale.revision, choices: {}, importSettings: false }, owner)).toThrow(/Vorschau/);
  expect(findProfile(id)?.name).toBe('Ben neu');
  apply(backup, { [id]: 'import' });
  expect(findProfile(id)?.name).toBe('Benjamin');
});

it('imports profile history from before the application rename', () => {
  const ben = saveProfile({ name: 'Ben' });
  const backup = exportBackup();
  backup.profiles[0].matches = [score('legacy-match')];
  const previous = { ...backup, format: 'dartcounter-backup' };
  const revision = previewBackup(previous).revision;
  expect(applyBackup({ backup: previous, revision, choices: {}, importSettings: false }, owner).importedMatches).toBe(1);
  expect(profileHistory(ben.id).matches[0].matchId).toBe('legacy-match');
});

it('imports complete histories once, keeps distinct people with colliding names, and respects skip for results too', () => {
  const ben = saveProfile({ name: 'Ben', avatarId: null });
  const backup = exportBackup();
  const detailed = { ...score('old-match'), legStats: [{ points: 301, darts: 15, firstNinePoints: 180,
    firstNineDarts: 9, checkout: 16, visits: [3, 0, 0, 0] as [number, number, number, number], hits: { T20: 3 },
    detail: { positions: [[500000, 764000]] as [number, number][], lowVisits: [1, 1] as [number, number], busts: 0, checkoutVisits: 1 } }] };
  backup.profiles[0].matches = [detailed];
  apply(backup, { [ben.id]: 'skip' });
  expect(profileHistory(ben.id).matches).toEqual([]);
  expect(apply(backup)).toMatchObject({ importedMatches: 1 });
  expect(apply(backup)).toMatchObject({ importedMatches: 0 });
  backup.profiles = [{ id: bobId, name: 'Ben', avatarId: '4', modifiedAt: null, matches: [score('second-match')] }];
  expect(previewBackup(backup).profiles[0]).toMatchObject({ status: 'name_conflict', suggested: 'skip' });
  apply(backup);
  expect(findProfile(bobId)).toBeUndefined();
  apply(backup, { [bobId]: 'import' });
  expect(findProfile(bobId)?.name).toBe('Ben (2)');
  expect(profileHistory(bobId).matches).toMatchObject([score('second-match')]);
  expect(profileHistory(ben.id).matches).toMatchObject([detailed]);
  apply(backup, { [bobId]: 'import' });
  expect(findProfile(bobId)?.name).toBe('Ben (2)');
});

it('migrates real older profile databases with unknown dates and round-trips missing legacy timestamps', () => {
  const db = new DatabaseSync(join(dir, 'profiles.sqlite'));
  db.exec('CREATE TABLE profiles (id TEXT PRIMARY KEY,name TEXT NOT NULL,nameKey TEXT NOT NULL UNIQUE,avatarId TEXT)');
  db.prepare('INSERT INTO profiles VALUES (?,?,?,NULL)').run(bobId, 'Ben', 'ben'); db.close();
  const backup = exportBackup();
  expect(backup.profiles[0].modifiedAt).toBeNull();
  delete (backup.profiles[0] as {modifiedAt?: number | null}).modifiedAt;
  backup.profiles[0].name = 'Extern';
  expect(previewBackup(backup).profiles[0]).toMatchObject({ status: 'different', suggested: 'keep' });
  saveProfile({ name: 'Benjamin' }, bobId);
  expect(exportBackup().profiles[0].modifiedAt).toBeGreaterThan(0);
});

it('restores per-set scores, enriches matching legacy histories once, and rejects contradictory details', () => {
  const { id } = saveProfile({ name: 'Ben' });
  const backup = exportBackup();
  const result = score('final');
  backup.profiles[0].matches = [result];
  apply(backup);
  expect(profileHistory(id).matches[0].setResult).toBeUndefined();
  const setResult = { setsToWinMatch: 1, legsToWinSet: 1,
    players: [{ profileId: id, legsBySet: [1] }, { guestName: 'Gast', legsBySet: [0] }] };
  result.setResult = setResult;
  result.points++;
  apply(backup);
  expect(profileHistory(id).matches[0].setResult).toBeUndefined();
  result.points--;
  expect(apply(backup)).toMatchObject({ importedMatches: 0 });
  expect(exportBackup().profiles[0].matches[0].setResult).toEqual(setResult);
  expect(apply(backup)).toMatchObject({ importedMatches: 0 });
  expect(profileHistory(id).matches).toHaveLength(1);
  for (const invalid of [
    { ...setResult, setsToWinMatch: 0 },
    { ...setResult, players: [setResult.players[1]] },
    { ...setResult, players: [setResult.players[0], setResult.players[0]] },
    { ...setResult, players: [setResult.players[0], { guestName: 'Gast', legsBySet: [] }] },
    { ...setResult, players: [{ profileId: id, legsBySet: [0] }, setResult.players[1]] },
  ]) {
    result.setResult = invalid;
    expect(() => previewBackup(backup)).toThrow(/Satzstand/);
  }
  result.setResult = undefined;
  apply(backup);
  expect(profileHistory(id).matches[0].setResult).toEqual(setResult);
});

it('round-trips original GIF and sound bytes and strips secrets, then preserves local broker + GIPHY credentials', () => {
  const media = storeEffectAsset(Buffer.from('R0lGODlhAgACAIEAAAAA/wAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAKAAAACwAAAAAAgACAAAIBgABCAQQEAAh+QQBKAABACwAAAAAAgACAIEAgAAAAAAAAAAAAAAIBgABCAQQEAA7', 'base64'), 'visual');
  const sound = storeEffectAsset(Buffer.from('ID3-test-only-audio'), 'sound');
  saveEffects({ rules: [{ id: 'one', match: { kind: 'field', value: 'T20' }, visual: media, sound }], giphyApiKey: 'original-giphy-secret' });
  const mqtt = { ...exportBrokerSettings(), enabled: false, host: 'broker.local', username: 'owner', password: 'original-mqtt-secret' };
  saveMqttSettings(mqtt, owner);
  saveTrainingSettings({ enabled: true }, owner);
  const backup = exportBackup();
  expect(JSON.stringify(backup)).not.toMatch(/original-.*?-secret|boardKey|giphyApiKey/);
  expect(backup.assets).toHaveLength(2);
  saveEffects({ rules: [], giphyApiKey: 'current-giphy-secret' });
  saveMqttSettings({ ...mqtt, password: 'current-mqtt-secret' }, 'b'.repeat(64));
  saveTrainingSettings({ enabled: false }, owner);
  rmSync(join(dir, 'assets'), { recursive: true, force: true });
  expect(apply(backup, {}, true).settingsApplied).toBe(true);
  expect(existingEffectAsset(media.url, 'visual')).toEqual(media);
  expect(existingEffectAsset(sound.url, 'sound')).toEqual(sound);
  expect(readEffects()).toMatchObject({ giphyApiKey: 'current-giphy-secret', rules: [{ visual: media, sound }] });
  expect(JSON.parse(readFileSync(join(dir, 'mqtt.json'), 'utf8')).password).toBe('current-mqtt-secret');
  expect(trainingRevision()).toMatchObject({ enabled: true, boardKey: owner });
  backup.settings.mqtt.host = 'different.local';
  backup.settings.mqtt.enabled = true;
  apply(backup, {}, true);
  expect(JSON.parse(readFileSync(join(dir, 'mqtt.json'), 'utf8'))).toMatchObject({ enabled: false, host: 'different.local', password: '' });
});

it('rejects malformed profile IDs/results, future formats, corrupt media and stale file content before making writes', () => {
  const saved = saveProfile({ name: 'Test' });
  const backup = exportBackup();
  for (const damaged of [
    { ...backup, version: 99 },
    { ...backup, profiles: [{ ...backup.profiles[0], id: '../bad' }] },
    { ...backup, profiles: [{ ...backup.profiles[0], matches: [{ ...score('m'), points: -2 }] }] },
    { ...backup, assets: [{ url: '/api/dartbrain/assets/bad.mp3', kind: 'sound', data: '8A@' }] },
  ]) expect(() => previewBackup(damaged)).toThrow();
  const preview = previewBackup(backup);
  backup.profiles[0].matches = [score('added-later')];
  expect(() => applyBackup({ backup, revision: preview.revision, choices: {}, importSettings: true }, owner)).toThrow(/Vorschau/);
  expect(profileHistory(saved.id).matches).toHaveLength(0);
});

it('recovers a committed settings import after an interrupted file write', () => {
  const backup = exportBackup();
  backup.settings.mqtt.topic = 'restored/hit';
  // Simulate a configuration I/O error after the transaction commits.
  unlinkSync(join(dir, 'mqtt.json'));
  const db = profileDatabase();
  db.exec('CREATE TABLE backupRestore(id INTEGER PRIMARY KEY,settings TEXT,boardKey TEXT)');
  db.prepare('INSERT INTO backupRestore VALUES (1,?,?)').run(JSON.stringify(backup.settings), owner);
  closeProfileDatabase();
  expect(finishBackupImport()).toBe(true);
  expect(existsSync(join(dir, 'mqtt.json'))).toBe(true);
  expect(exportBrokerSettings().topic).toBe('restored/hit');
  expect(finishBackupImport()).toBe(false);
});

it('distinguishes an incoming ID already on the server from a different profile holding the requested name', () => {
  const first = saveProfile({ name: 'Ben' });
  saveProfile({ name: 'Tom' });
  const backup = exportBackup();
  backup.profiles = backup.profiles.filter(p => p.id === first.id);
  backup.profiles[0].name = 'Tom';
  const info = previewBackup(backup).profiles[0];
  expect(info).toMatchObject({ status: 'name_conflict', hasLocalId: true, localName: 'Ben', conflictingName: 'Tom', suggested: 'keep' });
  apply(backup, { [first.id]: 'import' });
  expect(findProfile(first.id)?.name).toBe('Tom (2)');
});

it('reserves the original names of selected profiles before naming collisions, in either import order', () => {
  const local = saveProfile({ name: 'Ben' });
  const backup = exportBackup();
  const collision = { ...backup.profiles[0], id: bobId };
  const exact = { ...backup.profiles[0], id: '00000001-2222-4444-aaaa-000000000000', name: 'Ben (2)' };
  const choices = { [collision.id]: 'import', [exact.id]: 'import' } as const;
  backup.profiles = [collision, exact];
  expect(previewBackup(backup).profiles[1].status).toBe('new');
  apply(backup, choices);
  expect(findProfile(local.id)?.name).toBe('Ben');
  expect(findProfile(collision.id)?.name).toBe('Ben (3)');
  expect(findProfile(exact.id)?.name).toBe('Ben (2)');
  backup.profiles.reverse();
  apply(backup, choices);
  expect(findProfile(collision.id)?.name).toBe('Ben (3)');
  expect(findProfile(exact.id)?.name).toBe('Ben (2)');
});

it('restores swapped names with the same profile IDs when both renames are selected', () => {
  const ben = saveProfile({ name: 'Ben' });
  const tom = saveProfile({ name: 'Tom' });
  const backup = exportBackup();
  saveProfile({ name: 'Gast' }, ben.id);
  saveProfile({ name: 'Ben' }, tom.id);
  saveProfile({ name: 'Tom' }, ben.id);
  apply(backup, { [ben.id]: 'import', [tom.id]: 'skip' });
  expect(findProfile(ben.id)?.name).toBe('Ben (2)');
  expect(findProfile(tom.id)?.name).toBe('Ben');
  saveProfile({ name: 'Tom' }, ben.id);
  apply(backup, { [ben.id]: 'import', [tom.id]: 'import' });
  expect(findProfile(ben.id)?.name).toBe('Ben');
  expect(findProfile(tom.id)?.name).toBe('Tom');
});

it('keeps newer known metadata time for identical fields even when only merging career history', () => {
  saveProfile({ name: 'Ben' });
  const newer = exportBackup();
  const p = newer.profiles[0];
  const earlier = p.modifiedAt!;
  p.modifiedAt = earlier + 20;
  apply(newer);
  expect(exportBackup().profiles[0].modifiedAt).toBe(earlier + 20);
  p.name = 'Alter Name';
  p.modifiedAt = earlier + 10;
  expect(previewBackup(newer).profiles[0]).toMatchObject({ status: 'older', suggested: 'keep' });
});
