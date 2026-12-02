import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import type { WebSocket } from 'ws';
import { it, expect, vi } from 'vitest';
import { makeMatch } from '../helpers';
import { checkpointLocalMatch } from '../../src/server/localMatchStorage';
import { restoreLocalMatches, deleteMatch } from '../../src/server/store';
import { grantSeat } from '../../src/server/seats';
import { registerClient, removeClient } from '../../src/server/wsHandler';
import { handleDartBrain } from '../../src/server/dartbrainApi';
import { closeCollection } from '../../src/server/trainingCollection';
import { closeTrainingDatabase } from '../../src/server/trainingStore';
import { closeSessionLog } from '../../src/server/sessionLog';

it('grants a local playing display only its own durable collection access, never general settings', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dartbrain-collection-access-'));
  vi.stubEnv('DARTBRAIN_DATA_DIR', dir);
  const cookie = randomBytes(32).toString('hex');
  const board = createHash('sha256').update(cookie).digest('hex');
  const match = makeMatch({ id: randomUUID(), localMatch: true });
  restoreLocalMatches();
  const token = grantSeat(match.id, 's1', { host: true, playerIds: ['p1'] });
  checkpointLocalMatch(match, { predecessor: randomUUID() });
  restoreLocalMatches();
  const ws = { OPEN: 1, readyState: 1, bufferedAmount: 0, send() {} } as unknown as WebSocket;
  registerClient(ws, { sessionId: 's1', boardKey: board, matchId: match.id, lobbyId: null, isSpectator: false, deviceId: null });
  const server = createServer((req, res) => {
    // Simulate the real LAN iPad peer while retaining the installation's own URL/origin.
    Object.defineProperty(req.socket, 'remoteAddress', { configurable: true, value: '192.0.2.30' });
    void handleDartBrain(req, res);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
  const headers = { Origin: base, Cookie: 'dartbrain_board=' + cookie, 'Content-Type': 'application/json' };
  const proof = { ...headers, 'X-DartBrain-Match': match.id, 'X-DartBrain-Seat': token };
  try {
    expect((await fetch(base + '/api/dartbrain/training/status', { headers })).status).toBe(401);
    expect((await fetch(base + '/api/dartbrain/training/status', { headers: { ...proof, Cookie: 'dartbrain_board=' + randomBytes(32).toString('hex') } })).status).toBe(401);
    expect((await fetch(base + '/api/dartbrain/training/status', { headers: { ...proof, 'X-DartBrain-Seat': randomBytes(32).toString('hex') } })).status).toBe(401);
    expect((await fetch(base + '/api/dartbrain/training/status', { headers: { ...proof, Origin: 'https://other.invalid' } })).status).toBe(401);
    const { Origin: _origin, ...withoutMetadata } = proof;
    expect((await fetch(base + '/api/dartbrain/training/status', { headers: withoutMetadata })).status).toBe(200);
    expect((await fetch(base + '/api/dartbrain/training/status', { headers: { ...proof, 'Sec-Fetch-Site': 'cross-site' } })).status).toBe(401);
    const created = await fetch(base + '/api/dartbrain/training/sessions', { method: 'POST', headers: proof, body: JSON.stringify({ name: 'Meine iPad-Sammlung', goal: { mode: 'unlimited' } }) });
    expect(created.status).toBe(200);
    const status = await created.json();
    expect(status.sessions.some((s: { name: string }) => s.name === 'Meine iPad-Sammlung')).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, 'collection-displays.json'), 'utf8'))).toEqual([board]);
    // A grant survives the playing socket going away and does not become an admin credential.
    removeClient(ws);
    expect((await fetch(base + '/api/dartbrain/training/status', { headers })).status).toBe(200);
    expect((await fetch(base + '/api/dartbrain/logging', { headers: proof })).status).toBe(401);
    expect((await fetch(base + '/api/dartbrain/training/sessions', { method: 'POST', headers: { ...proof, 'Content-Type': 'text/plain' }, body: '{}' })).status).toBe(415);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    removeClient(ws); deleteMatch(match.id); closeTrainingDatabase(); closeCollection(); closeSessionLog();
    vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true });
  }
});
