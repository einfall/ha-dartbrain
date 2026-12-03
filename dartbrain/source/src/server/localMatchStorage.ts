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

export function recoverLocalMatches(matches: Map<string, MatchState>): void {
  db = profileDatabase();
  initializeStorage();
  histories.clear();
  for (const row of db.prepare('SELECT * FROM local_matches').all()) {
    const match = JSON.parse(String(row.state)) as MatchState;
    // Version zero is the original complete-JSON schema and migrates on its next checkpoint.
    if (Number(row.historyVersion)===1) histories.set(match.id,restoreHistory(match,row.historyShape));
    else if (Number(row.historyVersion)!==0) throw new Error('Unsupported local match history checkpoint');
    // A crash can occur between saving the winning dart and archiving the result. The results
    // table is idempotent by (profileId, matchId), so replaying a finish cannot count it twice.
    if (match.status === 'finished') recordProfileMatch(match);
    if (match.expiresAt <= Date.now()) {
      forgetLocalMatch(match.id);
      continue;
    }
    matches.set(match.id, match);
    predecessors.set(match.id, String(row.predecessor));
    restoreSeats(match.id, JSON.parse(String(row.seats)) as SeatSnapshot);
  }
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
      db.exec('COMMIT');
    } catch(error) {db.exec('ROLLBACK');throw error;}
    histories.set(match.id,next);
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
  predecessors.delete(id);
}
