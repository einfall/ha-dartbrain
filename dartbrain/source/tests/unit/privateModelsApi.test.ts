import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { WebSocket } from 'ws';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addClient, dropClient } from '../../src/server/connections';
import { handleDartBrain } from '../../src/server/dartbrainApi';
import { claimDevice, createPairingCode, redeemPairingCode, resetDeviceRegistry } from '../../src/server/devices';

const operator = 'private-model-test-operator-key';
const operatorHeaders = { Authorization: 'Bearer ' + operator };
let server: Server, directory: string, origin: string;
const owner = { readyState: 1, OPEN: 1 } as WebSocket;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'dartbrain-private-model-api-'));
  vi.stubEnv('DARTBRAIN_DATA_DIR', directory);
  vi.stubEnv('DARTBRAIN_ADMIN_KEY', operator);
  server = createServer((req, res) => {
    void handleDartBrain(req, res).then(handled => { if (!handled) res.writeHead(404).end(); });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
});

afterEach(async () => {
  dropClient(owner);
  resetDeviceRegistry();
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

function request(path = '', init?: RequestInit) {
  return fetch(origin + '/api/dartbrain/private-models' + path, init);
}

describe('private model API', () => {
  it('scopes manifests to an authorized direct browser on this installation', async () => {
    expect((await request()).status).toBe(401);
    expect((await request('', { headers: { ...operatorHeaders, Origin: 'https://other.invalid' } })).status).toBe(403);
    expect((await request('', { headers: { ...operatorHeaders, 'X-Forwarded-For': '203.0.113.1' } })).status).toBe(403);
    expect((await request('', { headers: { ...operatorHeaders, 'Sec-Fetch-Site': 'cross-site' } })).status).toBe(403);
    const allowed = await request('', { headers: operatorHeaders });
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('cache-control')).toBe('private, no-store');
    expect(allowed.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    expect(await allowed.json()).toEqual({ models: [] });
    expect((await request('', { headers: operatorHeaders, method: 'PUT' })).status).toBe(405);
  });

  it('permits only the authenticated Home Assistant panel to forward model requests', async () => {
    const key = 'a4'.repeat(32);
    const headers = {
      'X-Ingress-Path': '/api/ingress/dartbrain_app', 'X-DartBrain-Model-Proxy': key,
      'X-Forwarded-For': '203.0.113.1', 'Sec-Fetch-Site': 'same-origin',
    };
    expect((await request('', { headers })).status).toBe(403);
    await writeFile(join(directory, 'private-model-proxy'), key + '\n', { mode: 0o600 });
    expect((await request('', { headers: {...headers, 'X-DartBrain-Model-Proxy': '5e'.repeat(32)} })).status).toBe(403);
    expect((await request('', { headers: {...headers, 'X-Ingress-Path': '/api/ingress/other'} })).status).toBe(403);
    expect(await (await request('', { headers })).json()).toEqual({ models: [] });
  });

  it('excludes missing, unpinned and symlinked weights and does not expose arbitrary files', async () => {
    const models = join(directory, 'private-models');
    await mkdir(models);
    await writeFile(join(models, 'dart-sense.onnx'), '');
    await truncate(join(models, 'dart-sense.onnx'), 12_090_970);
    await symlink(join(models, 'dart-sense.onnx'), join(models, 'deepdarts_d1.tflite'));
    await writeFile(join(models, 'other.onnx'), 'not a supported artifact');
    expect(await (await request('', { headers: operatorHeaders })).json()).toEqual({ models: [] });
    for (const key of ['dart_sense', 'deepdarts_d1', 'deepdarts_d2', 'other.onnx', '__proto__', '%2e%2e%2fother.onnx']) {
      expect((await request('/' + key, { headers: operatorHeaders })).status).toBe(404);
    }
  });

  it('checks a paired device against an active owner and an existing token without provisioning', async () => {
    const sessionId = 'private-model-owner';
    const boardToken = 'a'.repeat(64);
    const boardKey = createHash('sha256').update(boardToken).digest('hex');
    addClient(owner, { sessionId, boardKey, lobbyId: null, matchId: null, isSpectator: false, deviceId: null });
    expect((await request('', { headers: { Cookie: 'dartbrain_board=' + boardToken } })).status).toBe(200);
    const { code } = createPairingCode(sessionId);
    const camera = redeemPairingCode(code, 'private-model-camera')!;
    const credentials = { 'X-DartBrain-Device': camera.deviceId, 'X-DartBrain-Device-Token': camera.token };
    expect((await request('', { headers: credentials })).status).toBe(401);
    expect(claimDevice(camera.deviceId, camera.tokenHash, sessionId, Date.now())).toBe('ok');
    expect((await request('', { headers: credentials })).status).toBe(200);
    expect((await request('', { headers: { ...credentials, 'X-DartBrain-Device-Token': 'x'.repeat(43) } })).status).toBe(401);
    dropClient(owner);
    expect((await request('', { headers: credentials })).status).toBe(401);
  });
});
