import { currentEffectAssetUrl } from '../shared/dartEffects';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { isAvatarId } from '../shared/avatarCatalog';
import { BOARD_MAX } from '../shared/boardGeometry';
import {
  boardBinding, MAX_BACKUP_BYTES, type BackupManifest, type BackupApplied, type BackupMqtt, type BackupPreview,
  type BackupPreviewProfile, type BackupProfile, type BackupSettings, type DartBrainBackup, type ProfileChoice,
} from '../shared/backup';
import type { EffectAsset } from '../shared/dartEffects';
import type { ProfileLegStats, ProfileMatchResult, ProfileSetResult } from '../shared/profiles';
import { dartbrainDataDir } from './dartbrainStorage';
import { describeEffectAsset, effectAssetDescriptor, existingEffectAsset, InputError, MAX_ASSET_BYTES, readEffectAssetForBackup, storeEffectAsset, type MediaKind } from './effectAssets';
import { readEffects, saveEffects, validateEffects } from './effectSettings';
import { brokerOptionsForRestore, exportBrokerSettings, mqttSettingsRevision, mqttBoardKey, saveMqttSettings } from './mqtt';
import { profileDatabase } from './profiles';
import { saveTrainingSettings, trainingRevision } from './trainingStore';
import { displayNames } from './displayNames';
import { sanitizeName } from './validation';

const invalid = (message: string): never => { throw new InputError(message); };
const record = (raw: unknown): Record<string, unknown> =>
  raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : invalid('Ungültige Sicherungsdatei.');
const integer = (raw: unknown): raw is number => typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const objectId = /^[a-z0-9_-]{1,128}$/i;

function allProfiles(): BackupProfile[] {
  const db = profileDatabase();
  const profiles = db.prepare('SELECT id,name,avatarId,modifiedAt FROM profiles ORDER BY id').all() as unknown as Omit<BackupProfile, 'matches'>[];
  const byId = new Map(profiles.map(p => [p.id, { ...p, matches: [] as ProfileMatchResult[] }]));
  for (const row of db.prepare('SELECT profileId,result FROM results ORDER BY profileId,finishedAt DESC,matchId').iterate()) {
    byId.get(String(row.profileId))?.matches.push(JSON.parse(String(row.result)) as ProfileMatchResult);
  }
  return [...byId.values()];
}

export function exportManifest(includesMedia: boolean): BackupManifest {
  const { rules } = readEffects();
  const assets = new Map<string, MediaKind>();
  for (const rule of rules) {
    if (rule.sound) assets.set(rule.sound.url, 'sound');
    if (rule.visual?.kind === 'asset') assets.set(rule.visual.url, 'visual');
  }
  const manifest: BackupManifest = { format: 'dartbrain-backup', version: 2, exportedAt: Date.now(),
    profiles: allProfiles(), settings: { effects: { rules }, mqtt: exportBrokerSettings(),
      training: { enabled: trainingRevision().enabled } }, includesMedia,
    assets: [...assets].map(([url, kind]) => ({ url, kind })) };
  if (Buffer.byteLength(JSON.stringify(manifest)) > MAX_BACKUP_BYTES) throw new InputError('Die Profildaten überschreiten 128 MiB.', 413);
  return manifest;
}

/** Retained for clients which still consume the version 1 JSON format. */
export function exportBackup(): DartBrainBackup {
  const { includesMedia, assets, ...fields } = exportManifest(true);
  let encodedSize = 0;
  const backup: DartBrainBackup = { ...fields, version: 1, assets: assets.map(({ url, kind }) => {
    const data = readEffectAssetForBackup(url, kind);
    encodedSize += 4 * Math.ceil(data.length / 3);
    if (encodedSize > MAX_BACKUP_BYTES) throw new InputError('Für diese Mediengröße bitte die ZIP-Sicherung verwenden.', 413);
    return { url, kind, data: data.toString('base64') };
  }) };
  if (Buffer.byteLength(JSON.stringify(backup)) > MAX_BACKUP_BYTES) throw new InputError('Für diese Sicherungsgröße bitte die ZIP-Sicherung verwenden.', 413);
  return backup;
}

function parseSetResult(input: unknown, profileId: string, match: ProfileMatchResult): ProfileSetResult {
  const fail = (): never => invalid('Ungültiger Satzstand in der Sicherung.');
  const { setsToWinMatch, legsToWinSet, players: rawPlayers } = record(input);
  if (!integer(setsToWinMatch) || setsToWinMatch < 1 || setsToWinMatch > 10
    || !integer(legsToWinSet) || legsToWinSet < 1 || legsToWinSet > 10
    || !Array.isArray(rawPlayers) || rawPlayers.length === 0) return fail();
  const byProfile = new Set<string>();
  const players = rawPlayers.map((raw): ProfileSetResult['players'][number] => {
    const { profileId: id, guestName, legsBySet } = record(raw);
    if (!Array.isArray(legsBySet) || legsBySet.length > rawPlayers.length * (setsToWinMatch - 1) + 1
      || !legsBySet.every(n => integer(n) && n <= legsToWinSet)) return fail();
    if (typeof id === 'string' && uuid.test(id) && guestName === undefined && !byProfile.has(id)) {
      byProfile.add(id);
      return { profileId: id, legsBySet };
    }
    if (id === undefined && typeof guestName === 'string' && sanitizeName(guestName) === guestName) return { guestName, legsBySet };
    return fail();
  });
  const own = players.find(p => p.profileId === profileId);
  if (!own || players.some(p => p.legsBySet.length !== own.legsBySet.length)) return fail();
  const sum = (legs: number[]) => legs.reduce((a, b) => a + b, 0);
  if (sum(own.legsBySet) !== match.legsWon || players.reduce((n, p) => n + sum(p.legsBySet), 0) !== match.legs) return fail();
  const wins = new Map<typeof own, number>();
  for (let i = 0; i < own.legsBySet.length; i++) {
    const winners = players.filter(p => p.legsBySet[i] === legsToWinSet);
    const last = i === own.legsBySet.length - 1;
    if (winners.length > 1 || (!last && !winners.length) || players.every(p => p.legsBySet[i] === 0)) return fail();
    // A forfeit can close the match with an unfinished final set or before the first leg.
    if (winners.length === 1) {
      const winner = winners[0];
      const count = (wins.get(winner) ?? 0) + 1;
      wins.set(winner, count);
      if (count === setsToWinMatch && (!last || (winner === own) !== match.won)) return fail();
    }
  }
  return { setsToWinMatch, legsToWinSet, players };
}

function parseMatch(input: unknown, profileId: string): ProfileMatchResult {
  const m = record(input);
  if (typeof m.matchId !== 'string' || !objectId.test(m.matchId) || typeof m.mode !== 'string' || !objectId.test(m.mode)
    || !integer(m.finishedAt) || m.finishedAt > 8.64e15 || !(m.startScore === null || integer(m.startScore)) || typeof m.won !== 'boolean'
    || !integer(m.legs) || !integer(m.legsWon) || m.legsWon > m.legs || !integer(m.points) || !integer(m.darts)
    || !integer(m.bestVisit) || !integer(m.bestCheckout) || !integer(m.count180)) return invalid('Ungültiges Spielergebnis in der Sicherung.');
  const result: ProfileMatchResult = { matchId: m.matchId, mode: m.mode, finishedAt: m.finishedAt, startScore: m.startScore, won: m.won,
    legs: m.legs, legsWon: m.legsWon, points: m.points, darts: m.darts, bestVisit: m.bestVisit, bestCheckout: m.bestCheckout, count180: m.count180 };
  if (m.setResult !== undefined) result.setResult = parseSetResult(m.setResult, profileId, result);
  if (m.legStats !== undefined) {
    if (!Array.isArray(m.legStats) || m.legStats.length > result.legs) return invalid('Ungültige Leg-Statistik in der Sicherung.');
    result.legStats = m.legStats.map(parseLegStats);
  }
  return result;
}

function parseLegStats(input: unknown): ProfileLegStats {
  const { points, darts, firstNinePoints, firstNineDarts, checkout, visits, hits, detail } = record(input);
  if (!integer(points) || !integer(darts) || !integer(firstNinePoints) || firstNinePoints > points
    || !integer(firstNineDarts) || firstNineDarts > Math.min(9, darts) || !(checkout === null || integer(checkout))
    || !Array.isArray(visits) || visits.length !== 4 || !visits.every(integer)) {
    return invalid('Ungültige Leg-Statistik in der Sicherung.');
  }
  const counts: Record<string, number> = {};
  for (const [field, count] of Object.entries(record(hits))) {
    if (!/^(?:miss|SB|DB|[SDT](?:[1-9]|1\d|20))$/.test(field) || !integer(count)) {
      return invalid('Ungültiges Trefferfeld in der Sicherung.');
    }
    counts[field] = count;
  }
  const stats: ProfileLegStats = { points, darts, firstNinePoints, firstNineDarts, checkout,
    visits: [visits[0], visits[1], visits[2], visits[3]], hits: counts };
  if (detail !== undefined) {
    const { positions, lowVisits, busts, checkoutVisits } = record(detail);
    if (!Array.isArray(positions) || positions.length > darts || !positions.every(point =>
      Array.isArray(point) && point.length === 2 && point.every(coord => integer(coord) && coord <= BOARD_MAX))
      || !Array.isArray(lowVisits) || lowVisits.length !== 2 || !lowVisits.every(integer)
      || !integer(busts) || !integer(checkoutVisits)) return invalid('Ungültige Trefferpositionen oder Aufnahmen in der Sicherung.');
    stats.detail = { positions, lowVisits: [lowVisits[0], lowVisits[1]], busts, checkoutVisits };
  }
  return stats;
}

function parseProfile(input: unknown): BackupProfile {
  const p = record(input);
  if (typeof p.id !== 'string' || !uuid.test(p.id) || typeof p.name !== 'string' || sanitizeName(p.name) !== p.name
    || !(p.avatarId === null || (typeof p.avatarId === 'string' && isAvatarId(p.avatarId)))
    || !(p.modifiedAt == null || (integer(p.modifiedAt) && p.modifiedAt <= 8.64e15)) || !Array.isArray(p.matches))
    return invalid('Ungültiges Spielerprofil in der Sicherung.');
  const profileId = p.id;
  const matches = p.matches.map(m => parseMatch(m, profileId));
  if (new Set(matches.map(m => m.matchId)).size !== matches.length) return invalid('Doppelte Spiel-ID innerhalb eines Profils.');
  return { id: p.id, name: p.name, avatarId: p.avatarId, modifiedAt: p.modifiedAt ?? null, matches };
}

interface ParsedAsset { kind: MediaKind; data?: Buffer; descriptor: EffectAsset }
interface Parsed { profiles: BackupProfile[]; settings: BackupSettings; assets: Map<string, ParsedAsset>; includesMedia: boolean; fileHash: string }

function parseBackup(input: unknown): Parsed {
  const raw = record(input);
  if ((raw.format !== 'dartbrain-backup' && raw.format !== 'dartcounter-backup') ||
      (raw.version !== 1 && !(raw.version === 2 && typeof raw.includesMedia === 'boolean')) ||
      !integer(raw.exportedAt) || raw.exportedAt > 8.64e15 || !Array.isArray(raw.profiles) || !Array.isArray(raw.assets))
    return invalid('Diese Datei ist keine unterstützte DartBrain-Sicherung.');
  const profiles = raw.profiles.map(parseProfile);
  if (new Set(profiles.map(p => p.id)).size !== profiles.length || new Set(profiles.map(p => p.name.toLowerCase())).size !== profiles.length)
    return invalid('Die Sicherung enthält doppelte Profil-IDs oder Profilnamen.');
  const assets = new Map<string, ParsedAsset>();
  for (const entry of raw.assets) {
    const asset = record(entry);
    if (typeof asset.url !== 'string' || assets.has(asset.url) || (asset.kind !== 'sound' && asset.kind !== 'visual')) return invalid('Ungültiges Effektmedium in der Sicherung.');
    if (raw.version === 2) {
      const descriptor = effectAssetDescriptor(asset.url, asset.kind);
      assets.set(asset.url, { descriptor, kind: asset.kind });
      continue;
    }
    if (typeof asset.data !== 'string' || asset.data.length > 4 * Math.ceil(MAX_ASSET_BYTES / 3)) return invalid('Ungültige eingebettete Mediendaten.');
    const data = Buffer.from(asset.data, 'base64');
    if (data.toString('base64') !== asset.data) return invalid('Beschädigte Mediendaten in der Sicherung.');
    const { descriptor } = describeEffectAsset(data, asset.kind);
    if (descriptor.url !== currentEffectAssetUrl(asset.url)) return invalid('Die Prüfsumme eines Effektmediums stimmt nicht.');
    assets.set(asset.url, { descriptor, data, kind: asset.kind });
  }
  const settings = record(raw.settings);
  const effects = record(settings.effects);
  const referenced = new Set<string>();
  const { rules } = validateEffects({ rules: effects.rules, giphyApiKey: '' }, (url, kind) => {
    const asset = typeof url === 'string' ? assets.get(url) : undefined;
    if (!asset || asset.kind !== kind) return invalid('In der Sicherung fehlt ein benötigtes Effektmedium.');
    referenced.add(asset.descriptor.url);
    return asset.descriptor;
  });
  if (referenced.size !== assets.size) return invalid('Die Sicherung enthält Medien ohne zugehörige Trefferregel.');
  const { enabled } = record(settings.training);
  if (typeof enabled !== 'boolean') return invalid('Ungültige Einstellungen für Trainingsbilder.');
  const rawMqtt = record(settings.mqtt);
  const mqtt = rawMqtt as unknown as BackupMqtt;
  if (typeof mqtt.visitTopic !== 'string') return invalid('Ungültiges MQTT-Aufnahme-Topic.');
  let restored: ReturnType<typeof brokerOptionsForRestore>;
  try { restored = brokerOptionsForRestore(mqtt); } catch (e) { return invalid(e instanceof Error ? e.message : 'Ungültige Brokerdaten.'); }
  const { host, username, port, tls, topic, visitTopic, needsPassword } = mqtt;
  const cleaned: BackupSettings = { effects: { rules }, training: { enabled },
    mqtt: { enabled: mqtt.enabled, host, username, port, tls, topic, visitTopic, needsPassword,
      ...(restored.transport && { transport: restored.transport, path: restored.path }),
      ...(restored.automation && { automation: restored.automation }) } };
  const includesMedia = raw.version === 1 || raw.includesMedia === true;
  const fileHash = createHash('sha256').update(JSON.stringify([profiles, cleaned, includesMedia])).digest('hex');
  return { profiles, assets, settings: cleaned, includesMedia, fileHash };
}

function conflicts(data: Parsed, local: BackupProfile[], currentBoard: string | null): BackupPreview {
  const byId = new Map(local.map(p => [p.id, p]));
  const byName = new Map(local.map(p => [p.name.toLowerCase(), p]));
  const profiles = data.profiles.map((profile): BackupPreviewProfile => {
    const current = byId.get(profile.id);
    const owner = byName.get(profile.name.toLowerCase());
    let status: BackupPreviewProfile['status'];
    if (owner && owner.id !== profile.id) status = 'name_conflict';
    else if (!current) status = 'new';
    else if (profile.avatarId === current.avatarId && profile.name === current.name) status = 'same';
    else if (profile.modifiedAt === null || current.modifiedAt === null || profile.modifiedAt === current.modifiedAt) status = 'different';
    else status = profile.modifiedAt > current.modifiedAt ? 'newer' : 'older';
    return { id: profile.id, name: profile.name, modifiedAt: profile.modifiedAt, matches: profile.matches.length,
      hasLocalId: !!current, conflictingName: owner && owner.id !== profile.id ? owner.name : null,
      localName: current?.name ?? owner?.name ?? null, localModifiedAt: (current ?? owner)?.modifiedAt ?? null,
      status, suggested: status === 'new' || status === 'newer' ? 'import' : current ? 'keep' : 'skip' };
  });
  let missingMedia = 0;
  if (!data.includesMedia) for (const { descriptor, kind } of data.assets.values()) {
    try { existingEffectAsset(descriptor.url, kind); } catch { missingMedia++; }
  }
  const names = { mqtt: displayNames(mqttBoardKey(), currentBoard), training: displayNames(trainingRevision().boardKey, currentBoard) };
  const revision = createHash('sha256').update(JSON.stringify([data.fileHash, local, readEffects(), mqttSettingsRevision(), trainingRevision(), missingMedia, names.mqtt.owner, names.training.owner])).digest('hex');
  return { revision, profiles, settings: { mqtt: true, effects: !missingMedia, training: true },
    mediaCount: data.includesMedia ? data.assets.size : 0, missingMedia, names, bindings: {
      mqtt: boardBinding(mqttBoardKey(), currentBoard), training: boardBinding(trainingRevision().boardKey, currentBoard),
    } };
}

export function previewBackup(raw: unknown, boardKey: string | null = null): BackupPreview {
  return conflicts(parseBackup(raw), allProfiles(), boardKey);
}

function availableName(name: string, profileId: string, requestedNames: ReadonlySet<string>): string {
  const query = profileDatabase().prepare('SELECT id FROM profiles WHERE nameKey=? AND id<>?');
  if (!query.get(name.toLowerCase(), profileId)) return name;
  for (let n = 2; ; n++) {
    const suffix = ' (' + n + ')';
    const candidate = name.slice(0, 20 - suffix.length).trimEnd() + suffix;
    const key = candidate.toLowerCase();
    if (!requestedNames.has(key) && !query.get(key, profileId)) return candidate;
  }
}

/** Roll forward portable settings after the SQL transaction. A restart can safely repeat the work. */
export function finishBackupImport(): boolean {
  if (!existsSync(join(dartbrainDataDir(), 'profiles.sqlite'))) return false;
  const db = profileDatabase();
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='backupRestore'").get()) return false;
  const row = db.prepare('SELECT settings,boardKey FROM backupRestore WHERE id=1').get();
  if (!row) return false;
  try {
    // Old journals used one board for both integrations. New entries record the two decisions at commit time.
    const settings = JSON.parse(String(row.settings)) as BackupSettings & {
      restore?: { mqttBoard: string; trainingBoard: string; effects: boolean };
    };
    const targets = settings.restore ?? { mqttBoard: mqttBoardKey() ?? String(row.boardKey), trainingBoard: trainingRevision().boardKey ?? String(row.boardKey), effects: true };
    if (targets.effects) saveEffects({ rules: settings.effects.rules });
    const mqtt = brokerOptionsForRestore(settings.mqtt);
    saveMqttSettings({ ...mqtt, enabled: !!targets.mqttBoard && mqtt.enabled }, targets.mqttBoard);
    saveTrainingSettings({ enabled: !!targets.trainingBoard && settings.training.enabled }, targets.trainingBoard);
    db.prepare('DELETE FROM backupRestore WHERE id=1').run();
  } catch {
    throw new InputError('Der Import ist vorgemerkt. Einstellungen konnten noch nicht gespeichert werden. Bitte Datenverzeichnis prüfen und erneut versuchen.', 503);
  }
  return true;
}

export function applyBackup(input: unknown, boardKey: string): BackupApplied {
  finishBackupImport();
  const body = record(input);
  if (typeof body.revision !== 'string' || typeof body.importSettings !== 'boolean') return invalid('Bitte zuerst die Importvorschau abrufen.');
  const data = parseBackup(body.backup);
  const choices = record(body.choices);
  const ids = new Set(data.profiles.map(p => p.id));
  for (const [id, choice] of Object.entries(choices))
    if (!ids.has(id) || !['keep', 'import', 'skip'].includes(String(choice))) return invalid('Ungültige Auswahl im Profilimport.');
  const db = profileDatabase();
  db.exec('BEGIN IMMEDIATE');
  let importedProfiles = 0, importedMatches = 0;
  try {
    const local = allProfiles();
    const plan = conflicts(data, local, boardKey);
    if (body.revision !== plan.revision) throw new InputError('Daten oder Sicherung wurden geändert. Bitte die Vorschau neu laden.', 409);
    const known = new Map(local.map(p => [p.id, p]));
    const decisions = new Map(plan.profiles.map(p => [p.id, (choices[p.id] ?? p.suggested) as ProfileChoice]));
    const imported = data.profiles.filter(p => decisions.get(p.id) === 'import');
    const requestedNames = new Set(imported.map(p => p.name.toLowerCase()));
    // All selected renames are one transaction. Release their old keys together so cycles
    // work and a generated suffix can never take a name requested by another selected row.
    const releaseName = db.prepare("UPDATE profiles SET nameKey = 'import:' || id WHERE id = ? AND nameKey <> ?");
    for (const p of imported) releaseName.run(p.id, p.name.toLowerCase());

    const rememberTime = db.prepare('UPDATE profiles SET modifiedAt=? WHERE id=?');
    const put = db.prepare(`INSERT INTO profiles(id,name,nameKey,avatarId,modifiedAt) VALUES (?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,nameKey=excluded.nameKey,avatarId=excluded.avatarId,modifiedAt=excluded.modifiedAt`);
    const add = db.prepare('INSERT INTO results(profileId,matchId,finishedAt,result) VALUES (?,?,?,?) ON CONFLICT(profileId,matchId) DO NOTHING');
    const enrich = db.prepare("UPDATE results SET result = json_set(result, '$.setResult', json(?)) WHERE profileId=? AND matchId=?");
    for (const p of data.profiles) {
      const choice = decisions.get(p.id);
      const existing = known.get(p.id);
      if (choice === 'skip' || (choice === 'keep' && !existing)) continue;
      if (choice === 'import') {
        const name = availableName(p.name, p.id, requestedNames);
        const sameFields = existing && existing.name === name && existing.avatarId === p.avatarId;
        const timestamp = sameFields && (existing.modifiedAt ?? -1) > (p.modifiedAt ?? -1) ? existing.modifiedAt : p.modifiedAt;
        put.run(p.id, name, name.toLowerCase(), p.avatarId, timestamp);
        importedProfiles++;
      } else if (existing && existing.name === p.name && existing.avatarId === p.avatarId &&
          p.modifiedAt !== null && p.modifiedAt > (existing.modifiedAt ?? -1)) {
        rememberTime.run(p.modifiedAt, p.id);
      }
      const stored = new Map(existing?.matches.map(m => [m.matchId, m]));
      for (const m of p.matches) {
        const previous = stored.get(m.matchId);
        if (!previous) importedMatches += Number(add.run(p.id, m.matchId, m.finishedAt, JSON.stringify(m)).changes);
        // Only fill a legacy gap when every recorded scalar agrees; conflicting or richer local results win.
        else if (!previous.setResult && m.setResult && Object.entries(previous).every(([key, value]) => Reflect.get(m, key) === value))
          enrich.run(JSON.stringify(m.setResult), p.id, m.matchId);
      }
    }
    if (body.importSettings) {
      const binding = body.bindings === undefined ? {} : record(body.bindings);
      if (Object.entries(binding).some(([key, value]) => !['mqtt', 'training'].includes(key) || !['this', 'keep'].includes(String(value)))) return invalid('Ungültige Zuordnung der Spielanzeige.');
      if (plan.settings.effects) for (const asset of data.assets.values()) {
        if (asset.data) storeEffectAsset(asset.data, asset.kind);
        else existingEffectAsset(asset.descriptor.url, asset.kind);
      }
      const restore = { mqttBoard: binding.mqtt === 'this' ? boardKey : mqttBoardKey() ?? '',
        trainingBoard: binding.training === 'this' ? boardKey : trainingRevision().boardKey ?? '', effects: plan.settings.effects };
      db.exec('CREATE TABLE IF NOT EXISTS backupRestore(id INTEGER PRIMARY KEY, settings TEXT NOT NULL, boardKey TEXT NOT NULL)');
      db.prepare('INSERT OR REPLACE INTO backupRestore VALUES (1,?,?)').run(JSON.stringify({ ...data.settings, restore }), '');
    }
    db.exec('COMMIT');
  } catch (err) { db.exec('ROLLBACK'); throw err; }
  if (body.importSettings) finishBackupImport();
  return { importedProfiles, importedMatches, settingsApplied: body.importSettings };
}
