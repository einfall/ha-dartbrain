import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import { makeDart, makeMatch, playVisit } from '../helpers';
import type { MatchState, Visit } from '../../src/shared/types';
import { grantSeat, heldSeat } from '../../src/server/seats';
import { checkpointLocalMatch, forgetLocalMatch, recoverLocalMatches } from '../../src/server/localMatchStorage';
import { profileDatabase, profileHistory, closeProfileDatabase, saveProfile } from '../../src/server/profiles';
import { registerClient, removeClient, handleClientLeave } from '../../src/server/wsHandler';
import { getMatch, restoreLocalMatches, deleteMatch } from '../../src/server/store';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dartbrain-match-recovery-'));
  vi.stubEnv('DARTBRAIN_DATA_DIR', dir);
  restoreLocalMatches();
});
afterEach(() => {
  vi.restoreAllMocks();
  closeProfileDatabase();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

it('replays an unarchived winning result exactly once, then prunes expired summaries', () => {
  const profile = saveProfile({ name: 'Mara', avatarId: null });
  let match = makeMatch({ id: 'winning', localMatch: true, settings:{startScore:50} });
  match.players[0].profileId = profile.id;
  match=playVisit(match,'p1',['DB']);
  // Legacy crash window: checkpoint exists but no per-profile archive has been written.
  profileDatabase().prepare('INSERT INTO local_matches(id,predecessor,state,seats) VALUES (?,?,?,?)')
    .run(match.id,'old-lobby',JSON.stringify(match),'[]');
  expect(profileHistory(profile.id).matches).toHaveLength(0);
  recoverLocalMatches(new Map());
  recoverLocalMatches(new Map());
  expect(profileHistory(profile.id).matches).toHaveLength(1);
  expect(profileHistory(profile.id).matches[0]).toMatchObject({ matchId: match.id, won: true });
  checkpointLocalMatch({ ...match, expiresAt: 0 });
  const recovered = new Map();
  recoverLocalMatches(recovered);
  expect(recovered.size).toBe(0);
  expect(profileDatabase().prepare('SELECT id FROM local_matches').all()).toEqual([]);
  expect(profileHistory(profile.id).matches).toHaveLength(1);
});

it('keeps the game and its seat intact when leaving cannot be durably recorded', () => {
  const match = makeMatch({ id: 'open-game', localMatch: true });
  const token = grantSeat(match.id, 's1', { host: true, playerIds: ['p1', 'p2'] });
  checkpointLocalMatch(match, { predecessor: 'old-lobby' });
  restoreLocalMatches();
  const ws = { OPEN: 1, readyState: 1, send: () => undefined } as unknown as WebSocket;
  registerClient(ws, { sessionId: 's1', matchId: match.id, lobbyId: null, isSpectator: false, deviceId: null });
  try {
    profileDatabase().exec(`CREATE TRIGGER pause_writes BEFORE UPDATE ON local_matches
      BEGIN SELECT RAISE(ABORT, 'disk unavailable'); END`);
    expect(() => handleClientLeave(ws)).toThrow(/disk unavailable/);
    expect(getMatch(match.id)).toMatchObject({ status: 'in_progress', departed: [] });
    expect(heldSeat(match.id, 's1')?.token).toBe(token);
    profileDatabase().exec('DROP TRIGGER pause_writes');
    handleClientLeave(ws);
    expect(getMatch(match.id)).toMatchObject({ status: 'finished', winnerId: null });
    expect(heldSeat(match.id, 's1')).toBeNull();
    restoreLocalMatches();
    expect(heldSeat(match.id, 's1')).toBeNull();
  } finally {
    removeClient(ws);
    deleteMatch(match.id);
  }
});

const visits=(count:number):Visit[]=>Array.from({length:count},(_,index)=>({playerId:'p1',visitNumber:index+1,voided:false,darts:[{...makeDart('S20'),id:'dart-'+index}]}));
function recovered(id:string):MatchState {
  const restored=new Map<string,MatchState>();recoverLocalMatches(restored);return restored.get(id)!;
}

it('migrates original complete checkpoints and recovers chunks with exact evidence and seat data',()=>{
  const match=makeMatch({id:'legacy',localMatch:true,visits:visits(131),legs:[{winnerId:'p1',visits:visits(67)}]});
  match.legs[0].visits[66].darts[0].detection={expectedScorers:3,reportingScorers:2,contributingScorers:2,
    winningScorer:'Camera',winningScorerId:'public-camera',winningConfidence:0.91,originalTip:[510000,500000]};
  const token=grantSeat(match.id,'s1',{host:true,playerIds:['p1']});
  const database=profileDatabase();
  database.prepare('INSERT INTO local_matches(id,predecessor,state,seats) VALUES (?,?,?,?)')
    .run(match.id,'legacy-lobby',JSON.stringify(match),JSON.stringify([[token,{sessionId:'s1',host:true,playerIds:['p1']}]]));
  expect(recovered(match.id)).toEqual(match);
  checkpointLocalMatch(match);
  const row=database.prepare('SELECT state,historyVersion FROM local_matches WHERE id=?').get(match.id)!;
  expect(row.historyVersion).toBe(1);expect(JSON.parse(String(row.state)).visits).toEqual([]);
  expect(database.prepare('SELECT count(*) AS n FROM local_match_visits WHERE matchId=?').get(match.id)!.n).toBe(5);
  closeProfileDatabase();
  expect(recovered(match.id)).toEqual(match);expect(heldSeat(match.id,'s1')?.token).toBe(token);
});

it('updates only changed chunks, detects in-place historical edits and removes truncated history',()=>{
  const match=makeMatch({id:'incremental',localMatch:true,visits:visits(131),legs:[{winnerId:'p1',visits:visits(67)}]});
  checkpointLocalMatch(match,{predecessor:'lobby'});
  const database=profileDatabase();
  expect(database.prepare('PRAGMA journal_mode').get()!.journal_mode).toBe('wal');
  expect(database.prepare('PRAGMA synchronous').get()!.synchronous).toBe(2);
  database.exec(`CREATE TABLE changed_chunks (leg INTEGER, visit INTEGER);
    CREATE TRIGGER record_chunk_update AFTER UPDATE ON local_match_visits
    BEGIN INSERT INTO changed_chunks VALUES (new.leg,new.visit); END;`);
  checkpointLocalMatch({...match,expiresAt:match.expiresAt+1});
  expect(database.prepare('SELECT * FROM changed_chunks').all()).toEqual([]);
  // Evidence and score metadata may be edited by legacy callers without replacing a visit.
  match.legs[0].visits[66].darts[0].score=makeDart('T20').score;
  checkpointLocalMatch(match);
  expect(database.prepare('SELECT * FROM changed_chunks').all()).toEqual([{leg:0,visit:64}]);
  expect(recovered(match.id)).toEqual(match);
  const shorter={...match,visits:match.visits.slice(0,2),legs:[]};checkpointLocalMatch(shorter);
  expect(recovered(match.id)).toEqual(shorter);
  expect(database.prepare('SELECT leg,visit FROM local_match_visits WHERE matchId=?').all(match.id)).toEqual([{leg:-1,visit:0}]);
  forgetLocalMatch(match.id);
  expect(database.prepare('SELECT * FROM local_match_visits WHERE matchId=?').all(match.id)).toEqual([]);
});

it('rolls back both live state and history on a failed chunk write, then commits a retry in order',()=>{
  const match=makeMatch({id:'atomic-history',localMatch:true,visits:visits(65)});
  checkpointLocalMatch(match,{predecessor:'lobby'});
  const updated={...match,departed:['p1'],visits:[...match.visits,{...visits(1)[0],visitNumber:66}]};
  const database=profileDatabase();
  database.exec(`CREATE TRIGGER reject_chunk BEFORE UPDATE ON local_match_visits BEGIN SELECT RAISE(ABORT,'history disk failure'); END`);
  expect(()=>checkpointLocalMatch(updated)).toThrow(/history disk failure/);
  expect(recovered(match.id)).toEqual(match);
  database.exec('DROP TRIGGER reject_chunk');checkpointLocalMatch(updated);
  expect(recovered(match.id)).toEqual(updated);
});

it('retains broken saves and restores an intact game and its seat alongside them',()=>{
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const match=makeMatch({id:'missing-history',localMatch:true,visits:visits(65)});
  checkpointLocalMatch(match,{predecessor:'lobby'});
  const database = profileDatabase();
  database.prepare('DELETE FROM local_match_visits WHERE matchId=? AND visit=64').run(match.id);
  const write = database.prepare('INSERT INTO local_matches(id,predecessor,state,seats) VALUES (?,?,?,?)');
  write.run('malformed-state', 'lobby', '{', '[]');
  write.run('malformed-seats', 'lobby', JSON.stringify({ ...match, id: 'malformed-seats' }), '[["private-seat",null]]');
  const good = makeMatch({id:'intact-history',localMatch:true,visits:visits(65)});
  const seat = grantSeat(good.id, 'seat-holder', { host: true, playerIds: ['p1'] });
  checkpointLocalMatch(good,{ predecessor:'another-lobby' });
  const matches = new Map<string, MatchState>();
  recoverLocalMatches(matches);
  expect([...matches.values()]).toEqual([good]);
  expect(heldSeat(good.id, 'seat-holder')?.token).toBe(seat);
  expect(database.prepare('SELECT count(*) AS n FROM local_matches').get()!.n).toBe(4);
  expect(warning).toHaveBeenCalledTimes(3);
  expect(JSON.stringify(warning.mock.calls)).not.toContain('private-seat');
});
