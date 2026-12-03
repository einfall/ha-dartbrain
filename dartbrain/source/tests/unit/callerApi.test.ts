import { createServer, type Server } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleDartBrain } from '../../src/server/dartbrainApi';
import { writeCallerZip } from '../../src/server/callers/zip';
import { resetCallerLibraryForTests } from '../../src/server/callers/library';
import { defaultCallerSettings } from '../../src/shared/callerSettings';
import type { CallerLibraryState, CallerManifest } from '../../src/shared/callerLibrary';
import { readEffects, saveEffects } from '../../src/server/effectSettings';
import { existingEffectAsset, type MediaKind } from '../../src/server/effectAssets';
import type { EffectAsset } from '../../src/shared/dartEffects';

const operator = 'caller-test-operator-key-0123456789';
let server: Server, directory: string, origin: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'dartbrain-caller-api-'));
  vi.stubEnv('DARTBRAIN_DATA_DIR', directory); vi.stubEnv('DARTBRAIN_ADMIN_KEY', operator);
  server = createServer((req, res) => { void handleDartBrain(req, res).then(handled => { if (!handled) res.writeHead(404).end(); }); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
});
afterEach(async () => {
  server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
  vi.unstubAllEnvs(); await rm(directory, { recursive: true, force: true });
});
function request(path: string, options: RequestInit = {}, authorized = false) {
  return fetch(origin + '/api/dartbrain/callers' + path, { ...options, headers: {
    ...(authorized ? { Authorization: 'Bearer ' + operator } : {}), ...options.headers,
  } });
}
function wav(marker = 128): Buffer {
  const data = Buffer.alloc(204, marker); data.write('RIFF', 0); data.writeUInt32LE(196, 4); data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22); data.writeUInt32LE(8000, 24);
  data.writeUInt32LE(8000, 28); data.writeUInt16LE(1, 32); data.writeUInt16LE(8, 34); data.write('data', 36); data.writeUInt32LE(160, 40);
  return data;
}
async function zip() {
  const chunks: Buffer[] = [];
  async function* entries() {
    yield { name: '180.wav', data: wav() }; yield { name: 'gameshot.wav', data: wav(129) };
    yield { name: 'player-name.wav', data: wav(130) };
  }
  for await (const chunk of writeCallerZip(entries())) chunks.push(chunk);
  return Buffer.concat(chunks);
}
async function installed() {
  const response = await request('/import?id=test_voice&name=Teststimme', { method: 'POST', body: new Uint8Array(await zip()) }, true);
  expect(response.status).toBe(202);
  await expect.poll(async () => {
    const state = await (await request('')).json() as CallerLibraryState;
    return state.callers.find(entry => entry.source.id === 'test_voice')?.job?.status;
  }).toBe('completed');
  return await (await request('/test_voice/manifest')).json() as CallerManifest;
}

describe('local-only caller API', () => {
  it('protects management while allowing a game display to read local catalog/settings', async () => {
    expect((await request('')).status).toBe(200);
    expect(await (await request('/settings')).json()).toEqual(defaultCallerSettings);
    expect((await request('/download-all', { method: 'POST' })).status).toBe(401);
    expect((await request('/settings', { method: 'PUT', body: JSON.stringify(defaultCallerSettings) })).status).toBe(401);
    expect((await request('/download-all', { method: 'POST', headers: { Origin: 'https://other.invalid' } }, true)).status).toBe(403);
    const response = await request('/settings');
    expect((await request('/settings', { headers: { 'If-None-Match': response.headers.get('etag')! } })).status).toBe(304);
  });

  it('imports validated ZIP, serves Safari ranges, and keeps copied effect sounds after package deletion', async () => {
    const manifest = await installed();
    expect(manifest.files).toHaveLength(3); expect(manifest.triggers['180']).toHaveLength(1);
    const playback = await (await request('/test_voice/manifest?playback=1')).json() as CallerManifest;
    expect(playback.files).toHaveLength(2); expect(playback.triggers['player-name']).toBeUndefined();
    expect(playback.triggers['180']).toEqual(manifest.triggers['180']);
    const file = manifest.files.find(file => file.id === manifest.triggers['180'][0])!;
    const path = '/test_voice/files/' + file.id;
    const head = await request(path, { method: 'HEAD' }); expect(head.status).toBe(200);
    expect(head.headers.get('content-length')).toBe('204'); expect(head.headers.get('accept-ranges')).toBe('bytes');
    const range = await request(path, { headers: { Range: 'bytes=0-43' } });
    expect(range.status).toBe(206); expect(range.headers.get('content-range')).toBe('bytes 0-43/204');
    expect((await range.arrayBuffer()).byteLength).toBe(44);
    expect((await request(path, { headers: { Range: 'bytes=9999-' } })).status).toBe(416);
    const selected = await request('/test_voice/effect/' + file.id, { method: 'POST' }, true);
    expect(selected.status).toBe(201);
    const asset = await selected.json() as EffectAsset;
    expect(asset.url).toMatch(/^\/api\/dartbrain\/assets\//); expect(asset.caller?.fileName).toBe('180.wav');
    const rule = { id: 'existing', match: { kind: 'field' as const, value: 'T20' }, sound: asset, visual: null };
    saveEffects({ rules: [rule], giphyApiKey: '' });
    const settings = { ...defaultCallerSettings, enabled: true, activeCallerId: 'test_voice' };
    expect((await request('/settings', { method: 'PUT', body: JSON.stringify(settings) }, true)).status).toBe(200);
    expect((await request('/test_voice', { method: 'DELETE' }, true)).status).toBe(200);
    expect((await (await request('/settings')).json()).enabled).toBe(false);
    expect(readEffects().rules).toEqual([rule]);
    expect(existingEffectAsset(asset.url, 'sound' as MediaKind).url).toBe(asset.url);
  });

  it('round-trips optional package backup and global settings without external playback URLs', async () => {
    const manifest = await installed();
    const settings = { ...defaultCallerSettings, enabled: true, activeCallerId: 'test_voice', volume: 65 };
    await request('/settings', { method: 'PUT', body: JSON.stringify(settings) }, true);
    const response = await request('/export?includePackages=1', {}, true);
    expect(response.status).toBe(200); expect(response.headers.get('content-type')).toBe('application/zip');
    const backup = new Uint8Array(await response.arrayBuffer());
    await request('/test_voice', { method: 'DELETE' }, true);
    const restored = await request('/restore', { method: 'POST', body: backup }, true);
    expect(restored.status).toBe(200); expect((await restored.json()).imported).toBe(1);
    expect(await (await request('/settings')).json()).toEqual(settings);
    const second = await (await request('/test_voice/manifest')).json() as CallerManifest;
    expect(second.files.map(file => file.sha256)).toEqual(manifest.files.map(file => file.sha256));
    expect(second.files.every(file => file.url.startsWith('/api/dartbrain/callers/'))).toBe(true);
    const etag = (await request('/settings')).headers.get('etag')!;
    await request('/settings', { method: 'PUT', body: JSON.stringify({ ...settings, volume: 50 }) }, true);
    expect((await request('/settings', { method: 'PUT', body: JSON.stringify(settings), headers: { 'If-Match': etag } }, true)).status).toBe(409);
  });

  it('rejects invalid selection and failed replacements without losing working local audio', async () => {
    const before = await installed();
    expect((await request('/settings', { method: 'PUT', body: JSON.stringify({ ...defaultCallerSettings, enabled: true, activeCallerId: 'not_installed' }) }, true)).status).toBe(400);
    const invalid = await request('/restore', { method: 'POST', body: '{"format":"wrong"}' }, true);
    expect(invalid.status).toBe(400);
    const job = await request('/import?id=test_voice', { method: 'POST', body: 'not a ZIP archive' }, true);
    expect(job.status).toBe(202);
    await expect.poll(async () => {
      const state = await (await request('')).json() as CallerLibraryState;
      return state.callers.find(entry => entry.source.id === 'test_voice')?.job?.status;
    }).toBe('error');
    const after = await (await request('/test_voice/manifest')).json() as CallerManifest;
    expect(after.revision).toBe(before.revision);
    expect((await request('/test_voice/files/' + after.files[0].id)).status).toBe(200);
  });

  it('does not keep a missing package active after restarting the library', async () => {
    await installed();
    await request('/settings', { method: 'PUT', body: JSON.stringify({ ...defaultCallerSettings, enabled: true, activeCallerId: 'test_voice' }) }, true);
    await rm(join(directory, 'sounds', 'callers', 'test_voice', 'manifest.json'));
    resetCallerLibraryForTests();
    const settings = await (await request('/settings')).json();
    expect(settings.enabled).toBe(false); expect(settings.activeCallerId).toBe('');
  });
});
