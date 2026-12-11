import type { DatabaseSync } from 'node:sqlite';
import type { MatchState } from '../shared/types';
import { profileDatabase, recordProfileMatch } from './profiles';
import { restoreSeats, snapshotSeats, type SeatSnapshot } from './seats';

// Private server state. Global settings/profile exports deliberately omit this table and its seats.
let db: DatabaseSync | undefined;
const predecessors = new Map<string, string>();
// Owned serialized snapshots, never references to live darts/visits. This also detects callers
// editing historical evidence in place. Only changed/deleted visit rows reach SQLite afterwards.
const histories = new Map<string, Map<string,string>>();
const profileStates = new Map<string,string>();
const HISTORY_CHUNK_SIZE = 64;

function initializeStorage(): void {
  // WAL avoids rewriting/flushes of the rollback journal for every dart. Keep SQLite's FULL
  // synchronous setting: the success boundary still means a durable, ordered transaction.
  db!.exec(`PRAGMA journal_mode=WAL;
  CREATE TABLE IF NOT EXISTS local_matches (
    id TEXT PRIMARY KEY, predecessor TEXT NOT NULL, state TEXT NOT NULL, seats TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS local_match_visits (
    matchId TEXT NOT NULL, leg INTEGER NOT NULL, visit INTEGER NOT NULL, json TEXT NOT NULL,
    PRIMARY KEY(matchId,leg,visit)
  )`);
  const columns = db!.prepare('PRAGMA table_info(local_matches)').all();
  if (!columns.some(column => column.name === 'historyVersion')) db!.exec('ALTER TABLE local_matches ADD COLUMN historyVersion INTEGER NOT NULL DEFAULT 0');
  if (!columns.some(column => column.name === 'historyShape')) db!.exec('ALTER TABLE local_matches ADD COLUMN historyShape TEXT');
}

function restoreHistory(match:MatchState, shapeJson:unknown): Map<string,string> {
  const shape:unknown=JSON.parse(String(shapeJson));
  if (!Array.isArray(shape) || shape.length!==match.legs.length+1 || !shape.every(count=>Number.isSafeInteger(count)&&count>=0))
    throw new Error('Invalid local match history checkpoint');
  const saved=new Map<string,string>();
  const groups=[match.visits,...match.legs.map(leg=>leg.visits)];
  for(const row of db!.prepare('SELECT leg,visit,json FROM local_match_visits WHERE matchId=? ORDER BY leg,visit').iterate(match.id)) {
    const leg=Number(row.leg),visit=Number(row.visit),group=groups[leg+1];
    if(!group || visit!==group.length || visit>=shape[leg+1]) throw new Error('Incomplete local match history checkpoint');
    const json=String(row.json),visits:unknown=JSON.parse(json);
    if(!Array.isArray(visits)||!visits.length||visits.length>HISTORY_CHUNK_SIZE||group.length+visits.length>shape[leg+1])
      throw new Error('Invalid local match history chunk');
    group.push(...visits);saved.set(`${leg}/${visit}`,json);
  }
  if(groups.some((group,index)=>group.length!==shape[index])) throw new Error('Incomplete local match history checkpoint');
  return saved;
}

function validDarts(darts: unknown): boolean {
  return Array.isArray(darts) && darts.every(dart => dart && Number.isFinite(dart.x) && Number.isFinite(dart.y)
    && typeof dart.score?.label === 'string' && Number.isFinite(dart.score.points));
}

function validVisits(visits: unknown): boolean {
  return Array.isArray(visits) && visits.every(visit => visit && typeof visit.playerId === 'string' && validDarts(visit.darts)
    && (visit.recordedDarts === undefined || validDarts(visit.recordedDarts)));
}

function parseCheckpoint(id: unknown, state: unknown, seats: unknown) {
  const match = JSON.parse(String(state)) as MatchState | null;
  if (!match || typeof id !== 'string' || match.id !== id || match.localMatch !== true
    || !['in_progress', 'finished'].includes(match.status) || !Number.isFinite(match.createdAt)
    || !Number.isFinite(match.expiresAt) || !Array.isArray(match.players)
    || !match.players.every(player => player && typeof player.id === 'string' && typeof player.name === 'string')
    || !Number.isInteger(match.currentPlayerIndex) || match.currentPlayerIndex < 0 || !match.players[match.currentPlayerIndex]
    || !match.settings || typeof match.settings.mode !== 'string' || typeof match.settings.modeSettings !== 'object'
    || !match.settings.modeSettings || !Array.isArray(match.departed)
    || !match.rematchVotes || typeof match.rematchVotes !== 'object'
    || !Array.isArray(match.legs) || !match.legs.every(leg => leg && typeof leg.winnerId === 'string' && Array.isArray(leg.visits))
    || !Array.isArray(match.visits)
    || (match.currentVisit !== undefined && (!match.currentVisit || !validDarts(match.currentVisit.darts)))) {
    throw new Error('Invalid local match state');
  }
  const snapshot = JSON.parse(String(seats)) as SeatSnapshot;
  if (!Array.isArray(snapshot) || !snapshot.every(entry => Array.isArray(entry) && entry.length === 2
    && typeof entry[0] === 'string' && entry[0].length > 0 && entry[1] && typeof entry[1].sessionId === 'string'
    && typeof entry[1].host === 'boolean' && Array.isArray(entry[1].playerIds)
    && entry[1].playerIds.every(playerId => typeof playerId === 'string'))) {
    throw new Error('Invalid local match seats');
  }
  return { match, snapshot };
}

export function recoverLocalMatches(matches: Map<string, MatchState>): void {
  db = profileDatabase();
  initializeStorage();
  histories.clear();
  profileStates.clear();
  for (const row of db.prepare('SELECT * FROM local_matches').all()) {
    try {
      const { match, snapshot } = parseCheckpoint(row.id, row.state, row.seats);
      // Version zero is the original complete-JSON schema and migrates on its next checkpoint.
      const version = Number(row.historyVersion);
      if (version !== 0 && version !== 1) throw new Error('Unsupported local match history checkpoint');
      const history = version === 1 ? restoreHistory(match, row.historyShape) : undefined;
      if (!validVisits(match.visits) || !match.legs.every(leg => validVisits(leg.visits))) {
        throw new Error('Invalid local match visits');
      }
      // A newer completed archive must not be downgraded by an older checkpoint.
      if (match.status === 'in_progress' && db.prepare("SELECT 1 FROM results WHERE matchId=? AND json_extract(result,'$.completed') IS NOT 0 LIMIT 1").get(match.id)) {
        forgetLocalMatch(match.id);
        continue;
      }
      // Recovery can backfill a result saved just before a crash, including for an expired game.
      // The profile archive replaces contributions by (profileId, matchId).
      const stats = profileState(match);
      recordProfileMatch(match);
      if (match.expiresAt <= Date.now()) {
        forgetLocalMatch(match.id);
        continue;
      }
      restoreSeats(match.id, snapshot);
      if (history) histories.set(match.id, history);
      profileStates.set(match.id, stats);
      predecessors.set(match.id, String(row.predecessor));
      matches.set(match.id, match);
    } catch {
      // Keep the checkpoint on disk for recovery. Parse errors may contain private seat data.
      const id = typeof row.id === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(row.id) ? row.id : 'unknown';
      console.warn('DartBrain: Local match checkpoint %s could not be restored; the saved data was kept.', id);
    }
  }
}

function profileState(match: MatchState): string {
  return JSON.stringify([match.status,match.winnerId,match.finishedAt,match.legs.map(leg=>leg.winnerId),match.players.map(player=>[player.id,player.profileId]),match.settings]);
}

export function checkpointLocalMatch(
  match: MatchState,
  { predecessor = predecessors.get(match.id), departingSession, revokeAllSeats = false }: { predecessor?: string; departingSession?: string; revokeAllSeats?: boolean } = {},
): void {
  if (!match.localMatch || !predecessor) return;
  if(db) {
    const previous=histories.get(match.id),next=new Map<string,string>();
    const groups=[match.visits,...match.legs.map(leg=>leg.visits)];
    const changed:Array<{leg:number;visit:number;json:string}>=[];
    // Chunks cap correction writes while avoiding thousands of tiny stringify/SQLite operations
    // for a long match. Comparing owned JSON also preserves legacy in-place metadata edits.
    for(let index=0;index<groups.length;index++) for(let visit=0;visit<groups[index].length;visit+=HISTORY_CHUNK_SIZE) {
      const leg=index-1,key=`${leg}/${visit}`,json=JSON.stringify(groups[index].slice(visit,visit+HISTORY_CHUNK_SIZE));
      next.set(key,json);
      if(previous?.get(key)!==json)changed.push({leg,visit,json});
    }
    const live={...match,visits:[],legs:match.legs.map(leg=>({...leg,visits:[]}))};
    const seats=JSON.stringify(revokeAllSeats ? [] : snapshotSeats(match.id).filter(([, seat]) => seat.sessionId !== departingSession));
    // Keep the existing synchronous durability boundary: no broadcast or later mutation can pass
    // this transaction. A failed write retains both the old rows and the old comparison snapshot.
    const statsState=profileState(match);
    const statsChanged=!previous || changed.length>0 || [...previous.keys()].some(key=>!next.has(key)) || profileStates.get(match.id)!==statsState;
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(`INSERT INTO local_matches(id,predecessor,state,seats,historyVersion,historyShape) VALUES (?,?,?,?,1,?)
        ON CONFLICT(id) DO UPDATE SET state=excluded.state,seats=excluded.seats,historyVersion=1,historyShape=excluded.historyShape`)
        .run(match.id,predecessor,JSON.stringify(live),seats,JSON.stringify(groups.map(group=>group.length)));
      if(!previous)db.prepare('DELETE FROM local_match_visits WHERE matchId=?').run(match.id);
      else {
        const remove=db.prepare('DELETE FROM local_match_visits WHERE matchId=? AND leg=? AND visit=?');
        for(const key of previous.keys()) if(!next.has(key)) {
          const [leg,visit]=key.split('/').map(Number);remove.run(match.id,leg,visit);
        }
      }
      const write=db.prepare(`INSERT INTO local_match_visits VALUES (?,?,?,?)
        ON CONFLICT(matchId,leg,visit) DO UPDATE SET json=excluded.json`);
      for(const row of changed)write.run(match.id,row.leg,row.visit,row.json);
      if(statsChanged)recordProfileMatch(match,false);
      db.exec('COMMIT');
    } catch(error) {db.exec('ROLLBACK');throw error;}
    histories.set(match.id,next);
    profileStates.set(match.id,statsState);
  }
  predecessors.set(match.id, predecessor);
}

export function localSuccessor(roomId: string): string | undefined {
  for (const [id, predecessor] of predecessors) if (predecessor === roomId) return id;
}

export function forgetLocalMatch(id: string, keepOnDisk = false): void {
  if (!keepOnDisk && db) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('DELETE FROM local_match_visits WHERE matchId=?').run(id);
      db.prepare('DELETE FROM local_matches WHERE id=?').run(id);
      db.exec('COMMIT');
    } catch(error) {db.exec('ROLLBACK');throw error;}
  }
  histories.delete(id);
  profileStates.delete(id);
  predecessors.delete(id);
}
