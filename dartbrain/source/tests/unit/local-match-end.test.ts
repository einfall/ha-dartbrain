import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import type { MatchState } from '../../src/shared/types';
import type { ServerMessage } from '../../src/shared/protocol';
import type { Client } from '../../src/server/types';
import { makeMatch } from '../helpers';
import { handleDartBrain } from '../../src/server/dartbrainApi';
import { endLocalMatchFromHome, registerClient, removeClient } from '../../src/server/wsHandler';
import { getAllMatches, getMatch, deleteMatch, restoreLocalMatches } from '../../src/server/store';
import { checkpointLocalMatch, recoverLocalMatches } from '../../src/server/localMatchStorage';
import { grantSeat, heldSeat, seatForToken } from '../../src/server/seats';
import { closeProfileDatabase, profileDatabase, profileHistory, saveProfile } from '../../src/server/profiles';
import { closeSessionLog, sessionLogEvents } from '../../src/server/sessionLog';
import { getScoringSession, scoringSessionCount, resetScoringSessions } from '../../src/server/scoring/store';
import { unavailableLocalResumeIds, watchableMatches } from '../../src/server/watchableMatches';

let dir: string;
const sockets: WebSocket[] = [];
let server: Server | undefined;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dartbrain-end-local-'));
  vi.stubEnv('DARTBRAIN_DATA_DIR', dir);
  vi.stubEnv('DARTBRAIN_ADMIN_KEY', 'operator-key-for-isolated-test-only');
  restoreLocalMatches();
});
afterEach(async () => {
  if (server) { await new Promise<void>(resolve => server!.close(() => resolve())); server = undefined; }
  for (const ws of sockets.splice(0)) removeClient(ws);
  resetScoringSessions();
  for (const id of [...getAllMatches().keys()]) deleteMatch(id);
  closeSessionLog(); closeProfileDatabase();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});
function local(overrides: Partial<MatchState> = {}, predecessor = randomUUID()) {
  const match = makeMatch({ id: randomUUID(), localMatch: true, ...overrides });
  const token = grantSeat(match.id, match.players[0].sessionId!, { host: true, playerIds: match.players.map(player => player.id) });
  checkpointLocalMatch(match, { predecessor }); restoreLocalMatches();
  return { match: getMatch(match.id)!, token };
}
function connect(match: MatchState, spectator = false, client: Partial<Client> = {}) {
  const received: ServerMessage[] = [];
  const ws = { OPEN: 1, readyState: 1, bufferedAmount: 0, send: (raw: string) => received.push(JSON.parse(raw)) } as unknown as WebSocket;
  registerClient(ws, { sessionId: spectator ? randomUUID() : match.players[0].sessionId!, matchId: match.id, lobbyId: null, isSpectator: spectator, deviceId: null, ...client });
  sockets.push(ws);
  return { ws, received };
}
async function api(peer?: string) {
  server = createServer((req, res) => {
    if (peer) Object.defineProperty(req.socket, 'remoteAddress', { value: peer, configurable: true });
    void handleDartBrain(req, res);
  });
  await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve));
  return 'http://127.0.0.1:' + (server.address() as { port: number }).port;
}

it('cancels exactly one local game without winner, drops every seat and scoring session, and keeps its log durable', () => {
  const profile = saveProfile({ name: 'Alice', avatarId: null });
  const first = local({ players: [{ id: 'alice', name: 'Alice', sessionId: 'owner', profileId: profile.id }, { id: 'bob', name: 'Bob', sessionId: 'owner' }] });
  const other = local();
  // The helper reloads checkpoints like a process restart, replacing prior in-memory objects.
  first.match = getMatch(first.match.id)!;
  const owner = connect(first.match); const viewer = connect(first.match, true);
  getScoringSession(first.match.id, ['alice', 'bob'], () => undefined);
  getScoringSession(other.match.id, ['p1', 'p2'], () => undefined);
  expect(scoringSessionCount()).toBe(2);
  expect(endLocalMatchFromHome(first.match.id)).toEqual({ ended: true, matchId: first.match.id });
  expect(first.match).toMatchObject({ status: 'finished', winnerId: null, departed: ['alice', 'bob'], rematchVotes: { alice: 'declined', bob: 'declined' } });
  expect(profileHistory(profile.id).matches).toHaveLength(0);
  expect(heldSeat(first.match.id, 'owner')).toBeNull();
  expect(seatForToken(first.match.id, first.token)).toBeNull();
  expect(scoringSessionCount()).toBe(1);
  expect(getMatch(other.match.id)).toMatchObject({ status: 'in_progress', departed: [] });
  expect(seatForToken(other.match.id, other.token)).not.toBeNull();
  for (const client of [owner, viewer]) expect(client.received.find(message => message.type === 'match_finished')).toMatchObject({ match: { id: first.match.id, status: 'finished', winnerId: null } });
  expect(watchableMatches().some(match => match.id === first.match.id)).toBe(false);
  expect(unavailableLocalResumeIds([first.match.id, other.match.id])).toEqual([first.match.id]);
  endLocalMatchFromHome(first.match.id);
  expect(sessionLogEvents({ matchId: first.match.id, limit: 500 }).events.filter(event => event.type === 'match.ended-from-home')).toHaveLength(1);
  const recovered = new Map<string, MatchState>(); recoverLocalMatches(recovered);
  expect(recovered.get(first.match.id)).toMatchObject({ status: 'finished', winnerId: null, departed: ['alice', 'bob'] });
  expect(seatForToken(first.match.id, first.token)).toBeNull();
});

it('leaves state, original credentials and watcher discovery intact when the cancellation cannot be saved', () => {
  const { match, token } = local();
  connect(match);
  profileDatabase().exec(`CREATE TRIGGER blocked_end BEFORE UPDATE ON local_matches BEGIN SELECT RAISE(ABORT, 'isolated write failure'); END`);
  expect(() => endLocalMatchFromHome(match.id)).toThrow(/isolated write failure/);
  expect(match).toMatchObject({ status: 'in_progress', winnerId: null, departed: [] });
  expect(seatForToken(match.id, token)).not.toBeNull();
  expect(watchableMatches().some(candidate => candidate.id === match.id)).toBe(true);
  expect(sessionLogEvents({ matchId: match.id, limit: 500 }).events.filter(event => event.type === 'match.ended-from-home')).toHaveLength(0);
  profileDatabase().exec('DROP TRIGGER blocked_end');
  endLocalMatchFromHome(match.id);
  expect(seatForToken(match.id, token)).toBeNull();
});

it('preserves valid rematch redirects in the explicit resume-ID readback without publishing new IDs or credentials', () => {
  const old = randomUUID();
  const next = local({}, old);
  const finished = local({ status: 'finished', finishedAt: Date.now(), winnerId: 'p1' });
  const missing = randomUUID();
  expect(unavailableLocalResumeIds([old, next.match.id, finished.match.id, missing, missing])).toEqual([finished.match.id, missing]);
});

it('keeps operator authority, same origin and explicit JSON confirmation; refuses wrong game classes and methods', async () => {
  const { match, token } = local(); const base = await api(); const route = base + '/api/dartbrain/local-matches/' + match.id + '/end';
  const headers = { 'Content-Type': 'application/json', 'Authorization': 'Bearer operator-key-for-isolated-test-only' };
  const post = (body: object, extra: Record<string, string> = {}) => fetch(route, { method: 'POST', headers: { ...headers, ...extra }, body: JSON.stringify(body) });
  expect((await fetch(route, { method: 'POST', headers: { 'Content-Type': 'application/json', Host: 'untrusted.invalid', Origin: 'http://untrusted.invalid' }, body: '{"confirm":true}' })).status).toBe(401);
  expect((await fetch(route, { method: 'POST', headers: { 'Content-Type': 'application/json', Host: 'untrusted.invalid', Origin: 'http://untrusted.invalid', Authorization: 'Bearer ' + token }, body: '{"confirm":true}' })).status).toBe(401);
  expect((await post({ confirm: true }, { Origin: 'https://untrusted.invalid' })).status).toBe(403);
  expect((await post({ confirm: false })).status).toBe(400);
  expect((await fetch(route, { method: 'POST', headers: { Authorization: headers.Authorization, 'Content-Type': 'text/plain' }, body: '{"confirm":true}' })).status).toBe(415);
  expect((await fetch(route, { headers })).status).toBe(405);
  expect(match.status).toBe('in_progress');
  expect((await fetch(base + '/api/dartbrain/local-matches/invalid/end', { method: 'POST', headers, body: '{"confirm":true}' })).status).toBe(400);
  expect((await fetch(base + '/api/dartbrain/local-matches/' + randomUUID() + '/end', { method: 'POST', headers, body: '{"confirm":true}' })).status).toBe(404);
  const nonlocal = local(); delete nonlocal.match.localMatch;
  expect((await fetch(base + '/api/dartbrain/local-matches/' + nonlocal.match.id + '/end', { method: 'POST', headers, body: '{"confirm":true}' })).status).toBe(409);
  const managed = local(); managed.match.apiManaged = true;
  expect((await fetch(base + '/api/dartbrain/local-matches/' + managed.match.id + '/end', { method: 'POST', headers, body: '{"confirm":true}' })).status).toBe(409);
  const won = local({ status: 'finished', winnerId: 'p1', finishedAt: Date.now() });
  expect((await fetch(base + '/api/dartbrain/local-matches/' + won.match.id + '/end', { method: 'POST', headers, body: '{"confirm":true}' })).status).toBe(409);
  const response = await post({ confirm: true });
  expect(response.status).toBe(200); expect(await response.json()).toEqual({ ended: true, matchId: match.id });
});

it('lets another connected household display cancel only a confirmed local game without gaining settings access', async () => {
  const { match } = local();
  const cookie = 'a'.repeat(64);
  const boardKey = createHash('sha256').update(cookie).digest('hex');
  // This Home display owns no seat in the target game. Its LAN peer is not a trusted settings client.
  connect(match, false, { sessionId: randomUUID(), matchId: null, boardKey });
  const base = await api('192.0.2.24');
  const headers = { 'Content-Type': 'application/json', Cookie: 'dartbrain_board=' + cookie, Origin: base };
  const route = base + '/api/dartbrain/local-matches/' + match.id + '/end';
  expect((await fetch(base + '/api/dartbrain/board-name', { method: 'PUT', headers, body: '{"name":"Forbidden"}' })).status).toBe(401);
  expect((await fetch(route, { method: 'POST', headers, body: '{"confirm":false}' })).status).toBe(400);
  expect(match.status).toBe('in_progress');
  const response = await fetch(route, { method: 'POST', headers, body: '{"confirm":true}' });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ended: true, matchId: match.id });
  expect(match).toMatchObject({ status: 'finished', winnerId: null });
  expect((await fetch(base + '/api/dartbrain/board-name', { method: 'PUT', headers, body: '{"name":"Forbidden"}' })).status).toBe(401);
});

it('rejects cookie-only, closed, camera and spectator connections and rejects foreign origins or installation hosts', async () => {
  const { match } = local();
  const cookie = 'b'.repeat(64);
  const boardKey = createHash('sha256').update(cookie).digest('hex');
  const base = await api('192.0.2.24');
  const route = base + '/api/dartbrain/local-matches/' + match.id + '/end';
  const headers = { 'Content-Type': 'application/json', Cookie: 'dartbrain_board=' + cookie, Origin: base };
  const post = (extra: Record<string, string> = {}) => fetch(route, {
    method: 'POST', headers: { ...headers, ...extra }, body: '{"confirm":true}',
  });
  expect((await post()).status).toBe(401);
  const camera = connect(match, false, { sessionId: randomUUID(), matchId: null, boardKey, deviceId: 'camera' });
  expect((await post()).status).toBe(401);
  removeClient(camera.ws);
  const spectator = connect(match, true, { boardKey });
  expect((await post()).status).toBe(401);
  removeClient(spectator.ws);
  const display = connect(match, false, { sessionId: randomUUID(), matchId: null, boardKey });
  Object.assign(display.ws, { readyState: 3 });
  expect((await post()).status).toBe(401);
  Object.assign(display.ws, { readyState: 1 });
  expect((await post({ Cookie: 'dartbrain_board=' + 'c'.repeat(64) })).status).toBe(401);
  expect((await post({ Cookie: '' })).status).toBe(401);
  expect((await post({ Origin: 'https://untrusted.invalid' })).status).toBe(401);
  expect((await post({ Host: 'untrusted.invalid', Origin: 'http://untrusted.invalid' })).status).toBe(401);
  expect(match.status).toBe('in_progress');
});

it('bounds and validates only requested resume IDs and keeps the public discovery response credential-free', async () => {
  const { match, token } = local(); const missing = randomUUID(); const base = await api();
  const origin = { Origin: base };
  const response = await fetch(base + '/api/dartbrain/watchable-matches?resumeIds=' + [match.id, missing].join(','), { headers: origin });
  expect(response.status).toBe(200);
  const body = await response.text();
  expect(JSON.parse(body)).toMatchObject({ unavailableResumeIds: [missing], matches: [{ id: match.id }] });
  expect(body).not.toContain(token); expect(body).not.toContain('sessionId');
  expect((await fetch(base + '/api/dartbrain/watchable-matches?resumeIds=invalid', { headers: origin })).status).toBe(400);
  expect((await fetch(base + '/api/dartbrain/watchable-matches?resumeIds=' + Array(101).fill(match.id).join(','), { headers: origin })).status).toBe(400);
  expect((await fetch(base + '/api/dartbrain/watchable-matches?resumeIds=' + missing, { headers: { Origin: 'https://untrusted.invalid' } })).status).toBe(403);
});
