import { randomUUID } from 'node:crypto';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isAvatarId } from '../shared/avatarCatalog';
import { matchWinnerOf, standingsOf } from '../shared/matchFormat';
import type { LocalProfile, ProfileHistory, ProfileMatchOpponent, ProfileMatchResult, ProfileScoring, ProfileSetResult } from '../shared/profiles';
import { boolOr, numberOr } from '../shared/settings';
import type { MatchState, Player } from '../shared/types';
import type { RecentLocalMatch } from '../shared/recentMatch';
import { archiveX01Leg, dartsThrown, visitPoints } from '../shared/x01Stats';
import { dartbrainDataDir } from './dartbrainPaths';
import { InputError } from './effectAssets';
import { checkoutRoute } from './modes/x01Checkout';
import { sanitizeName } from './validation';

let connection: { path: string; db: DatabaseSync } | undefined;

export function closeProfileDatabase(): void {
  connection?.db.close();
  connection = undefined;
}

export function profileDatabase(): DatabaseSync {
  const dir = dartbrainDataDir();
  const path = join(dir, 'profiles.sqlite');
  if (connection?.path === path) return connection.db;
  closeProfileDatabase();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  closeSync(openSync(path, 'a', 0o600));
  const db = new DatabaseSync(path);
  try {
    db.exec(`
      PRAGMA busy_timeout = 1500;
      CREATE TABLE IF NOT EXISTS profiles (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, nameKey TEXT NOT NULL UNIQUE, avatarId TEXT
      );
      CREATE TABLE IF NOT EXISTS results (
        profileId TEXT NOT NULL REFERENCES profiles(id), matchId TEXT NOT NULL,
        finishedAt INTEGER NOT NULL, result TEXT NOT NULL, PRIMARY KEY (profileId, matchId)
      );
      CREATE INDEX IF NOT EXISTS profile_history ON results(profileId, finishedAt DESC);
      CREATE INDEX IF NOT EXISTS match_participants ON results(matchId);
      CREATE TABLE IF NOT EXISTS recent_local_match (
        slot INTEGER PRIMARY KEY CHECK (slot = 1), finishedAt INTEGER NOT NULL, summary TEXT NOT NULL
      );
    `);
    if (!db.prepare('PRAGMA table_info(profiles)').all().some(column => column.name === 'modifiedAt')) {
      db.exec('ALTER TABLE profiles ADD COLUMN modifiedAt INTEGER');
    }
  } catch (error) {
    db.close();
    throw error;
  }
  connection = { path, db };
  return db;
}

export function listProfiles(): LocalProfile[] {
  return profileDatabase().prepare(`SELECT p.id, p.name, p.avatarId,
    (SELECT MAX(r.finishedAt) FROM results r WHERE r.profileId = p.id) AS lastPlayedAt
    FROM profiles p ORDER BY p.nameKey, p.id`).all() as unknown as LocalProfile[];
}

export function findProfile(id: unknown): LocalProfile | undefined {
  if (typeof id !== 'string' || id.length !== 36) return undefined;
  return profileDatabase().prepare(`SELECT p.id, p.name, p.avatarId,
    (SELECT MAX(r.finishedAt) FROM results r WHERE r.profileId = p.id) AS lastPlayedAt
    FROM profiles p WHERE p.id = ?`).get(id) as unknown as LocalProfile | undefined;
}

export function saveProfile(input: unknown, id?: string): LocalProfile {
  const values = input as { name?: unknown; avatarId?: unknown } | null;
  const name = sanitizeName(values?.name);
  if (!name) throw new InputError('Bitte einen Namen mit 1 bis 20 Zeichen angeben.');
  const avatarId = values?.avatarId ?? null;
  if (avatarId !== null && (typeof avatarId !== 'string' || !isAvatarId(avatarId))) {
    throw new InputError('Dieses Profilbild ist unbekannt.');
  }
  const db = profileDatabase();
  if (id !== undefined && !findProfile(id)) throw new InputError('Profil nicht gefunden.', 404);
  const profile = { id: id ?? randomUUID(), name, avatarId };
  const nameKey = name.toLowerCase();
  try {
    if (id === undefined) {
      db.prepare('INSERT INTO profiles(id, name, nameKey, avatarId, modifiedAt) VALUES (?, ?, ?, ?, ?)').run(profile.id, name, nameKey, avatarId, Date.now());
    } else {
      db.prepare('UPDATE profiles SET name = ?, nameKey = ?, avatarId = ?, modifiedAt=max(coalesce(modifiedAt, 0) + 1, ?) WHERE id = ? AND (name IS NOT ? OR avatarId IS NOT ?)').run(name, nameKey, avatarId, Date.now(), id, name, avatarId);
    }
  } catch (error) {
    if ((error as {errcode?: number}).errcode === 2067) throw new InputError('Ein Profil mit diesem Namen ist bereits vorhanden.', 409);
    throw error;
  }
  return { ...profile, lastPlayedAt: id ? findProfile(id)?.lastPlayedAt ?? null : null };
}

export function profileHistory(id: string): ProfileHistory {
  const profile = findProfile(id);
  if (!profile) throw new InputError('Profil nicht gefunden.', 404);
  const db = profileDatabase();
  const rows = db.prepare('SELECT result FROM results WHERE profileId = ? ORDER BY finishedAt DESC, matchId').all(id);
  const matches = rows.map(row => {
    const result = JSON.parse(String(row.result)) as ProfileMatchResult;
    return { ...result, opponents: [] as ProfileMatchOpponent[] };
  });
  const byId = new Map(matches.map(match => [match.matchId, match]));
  const opponents = db.prepare(`
    SELECT mine.matchId, p.id, p.name, p.avatarId,
           json_extract(other.result, '$.won') AS won, json_extract(other.result, '$.legsWon') AS legsWon
      FROM results AS mine
      JOIN results AS other ON other.matchId = mine.matchId AND other.profileId <> mine.profileId
      JOIN profiles AS p ON p.id = other.profileId
     WHERE mine.profileId = ?
     ORDER BY p.nameKey, p.id
  `).all(id);
  for (const row of opponents) {
    byId.get(String(row.matchId))?.opponents.push({
      id: String(row.id), name: String(row.name), avatarId: row.avatarId === null ? null : String(row.avatarId),
      won: row.won === 1, legsWon: Number(row.legsWon),
    });
  }
  return { profile, matches };
}

export function deleteProfile(id: string): void {
  const db = profileDatabase();
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM results WHERE profileId = ?').run(id);
    const removed = db.prepare('DELETE FROM profiles WHERE id = ?').run(id);
    if (!removed.changes) throw new InputError('Profil nicht gefunden.', 404);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/** X01 scoring follows the match panel even when its display is disabled for this game. */
function matchResult(match: MatchState, player: Player, setResult: ProfileSetResult, completed: boolean): ProfileMatchResult {
  const isX01 = match.settings.mode === 'x01';
  const settings = match.settings.modeSettings;
  const startScore = numberOr(settings, 'startScore', 501);
  const doubleIn = boolOr(settings, 'doubleIn', false);
  const doubleOut = boolOr(settings, 'doubleOut', true);
  const wonLegs = match.legs.filter(leg => leg.winnerId === player.id);
  const scoring: ProfileScoring = { points: 0, darts: 0, bestVisit: 0, bestCheckout: 0, count180: 0 };
  if (isX01) {
    scoring.darts = dartsThrown(match, player.id);
    for (const visits of [...match.legs.map(leg => leg.visits), match.visits]) {
      for (const visit of visits) {
        if (visit.playerId !== player.id) continue;
        const points = visitPoints(visit);
        scoring.points += points;
        scoring.bestVisit = Math.max(scoring.bestVisit, points);
        if (points === 180) scoring.count180++;
      }
    }
    for (const leg of wonLegs) {
      const checkout = leg.visits.at(-1);
      if (checkout?.playerId === player.id) scoring.bestCheckout = Math.max(scoring.bestCheckout, visitPoints(checkout));
    }
  }
  return {
    matchId: match.id, finishedAt: completed ? match.finishedAt! : match.createdAt, mode: match.settings.mode,
    ...(!completed && { completed: false as const }),
    startScore: isX01 ? startScore : null,
    ...(isX01 && { legStats: match.legs.map(leg => archiveX01Leg(leg.visits, player.id, leg.winnerId, {
      startScore, doubleIn, canFinish: (remaining, needsDoubleIn) => !!checkoutRoute(remaining, 3, needsDoubleIn, doubleOut),
    })) }),
    ...(isX01 && match.visits.some(visit=>visit.playerId===player.id) && { openLegStats: archiveX01Leg(match.visits, player.id, null, {
      startScore, doubleIn, canFinish: (remaining, needsDoubleIn) => !!checkoutRoute(remaining, 3, needsDoubleIn, doubleOut),
    }) }),
    won: completed && match.winnerId === player.id, legs: match.legs.length, legsWon: wonLegs.length, setResult, ...scoring,
  };
}

type RecentMatchSnapshot = Omit<RecentLocalMatch, 'canRematch'>;

export function recentLocalMatch(): RecentLocalMatch | null {
  const row = profileDatabase().prepare('SELECT summary FROM recent_local_match WHERE slot = 1').get();
  if (!row) return null;
  const snapshot = JSON.parse(String(row.summary)) as RecentMatchSnapshot;
  let canRematch = true;
  const players = snapshot.players.map(player => {
    if (!player.profileId) return player;
    const profile = findProfile(player.profileId);
    if (profile) return { ...player, name: profile.name, avatarId: profile.avatarId };
    canRematch = false;
    return { ...player, name: 'Gelöschtes Profil', avatarId: null };
  });
  const distinctNames = new Set(players.map(player => player.name.toLowerCase()));
  return { ...snapshot, players, canRematch: canRematch && distinctNames.size === players.length };
}

/** Replace one match's scoring contribution, using stable profile/seat IDs rather than names.
 * Local checkpoints call this inside their own durable transaction. Partial games never award W/L.
 */
export function recordProfileMatch(match: MatchState, transaction = true): void {
  const players = match.players.filter((player): player is Player & { profileId: string } => !!player.profileId);
  if (!players.length && !match.localMatch) return;
  const standings = standingsOf(match.legs, match.settings);
  const { sets, setWins } = standings;
  const completed = match.status === 'finished' && match.finishedAt !== null && match.winnerId !== null
    && matchWinnerOf(standings, match.settings) === match.winnerId;
  const setResult: ProfileSetResult = {
    setsToWinMatch: match.settings.setsToWinMatch, legsToWinSet: match.settings.legsToWinSet,
    players: match.players.map(seat => ({
      ...(seat.profileId ? { profileId: seat.profileId } : { guestName: seat.name }),
      legsBySet: sets.map(set => set.legWins[seat.id] ?? 0),
    })),
  };
  const db = profileDatabase();
  // A household profile can be deleted while its match is still running.
  const insert = db.prepare(`INSERT INTO results(profileId, matchId, finishedAt, result)
    SELECT id, ?, ?, ? FROM profiles WHERE id = ?
    ON CONFLICT(profileId, matchId) DO UPDATE SET finishedAt = excluded.finishedAt, result = excluded.result
    WHERE results.result IS NOT excluded.result
      AND (json_extract(results.result, '$.completed') = 0
        OR (json_extract(excluded.result, '$.completed') IS NOT 0 AND excluded.finishedAt >= results.finishedAt))`);
  const removePartial = db.prepare("DELETE FROM results WHERE profileId=? AND matchId=? AND json_extract(result,'$.completed')=0");
  if (transaction) db.exec('BEGIN IMMEDIATE');
  try {
    if (match.localMatch && completed) {
      const summary: RecentMatchSnapshot = {
        id: match.id, finishedAt: match.finishedAt!, settings: match.settings,
        players: match.players.map(({ id, name, profileId, avatarId }) => ({
          id, name, profileId, avatarId,
          score: match.settings.setsToWinMatch > 1 ? setWins[id] ?? 0 : sets[0]?.legWins[id] ?? 0,
        })),
      };
      db.prepare(`INSERT INTO recent_local_match(slot, finishedAt, summary) VALUES (1, ?, ?)
        ON CONFLICT(slot) DO UPDATE SET finishedAt = excluded.finishedAt, summary = excluded.summary
        WHERE excluded.finishedAt >= recent_local_match.finishedAt`)
        .run(match.finishedAt!, JSON.stringify(summary));
    }
    for (const player of players) {
      // A seated player who has not thrown yet has no partial contribution. Completed legs still
      // count for every participant; natural results include the entire roster even at zero darts.
      if (!completed && !match.legs.length && !match.visits.some(visit=>visit.playerId===player.id)) {
        removePartial.run(player.profileId, match.id);
        continue;
      }
      const result = matchResult(match, player, setResult, completed);
      insert.run(match.id, result.finishedAt, JSON.stringify(result), player.profileId);
    }
    if (transaction) db.exec('COMMIT');
  } catch (error) {
    if (transaction) db.exec('ROLLBACK');
    throw error;
  }
}
