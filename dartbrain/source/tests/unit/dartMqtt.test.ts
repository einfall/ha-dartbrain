import { EventEmitter, once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DartHitEvent, FinalizedVisitEvent } from '../../src/shared/dartEvents';

const { connect } = vi.hoisted(() => ({ connect: vi.fn() }));
vi.mock('mqtt', () => ({ connect }));
const board = '1'.repeat(64);
const form = { enabled: true, host: 'localhost', port: 1883, tls: false, username: 'dart', topic: 'dartbrain/wurf' };
const hit: DartHitEvent = { event_type: 'dart_hit', dart_id: 'id', match_id: 'match', player_id: 'player',
  dart_number: 1, label: 'DB', base: 25, mult: 2, points: 50, source: 'camera' };

class Client extends EventEmitter {
  connected = false;
  end = vi.fn();
  publish = vi.fn();
  connect = vi.fn();
}

let dir: string;
beforeEach(() => {
  vi.resetModules();
  connect.mockReset();
  dir = mkdtempSync(join(tmpdir(), 'dart-mqtt-'));
  vi.stubEnv('DARTBRAIN_DATA_DIR', dir);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe('board-bound live MQTT publisher', () => {
  it('preserves an older hit topic equal to the new default and allows final events to be disabled', async () => {
    const mqtt = await import('../../src/server/mqtt');
    const client = new Client();
    connect.mockReturnValue(client);
    const legacy = mqtt.saveMqttSettings({ ...form, topic: 'dartbrain/aufnahme' }, board);
    expect(legacy.visitTopic).toBe('');
    client.connected = true;
    const final: FinalizedVisitEvent = {
      event_type: 'visit_finalized', match_id: hit.match_id, visit_id: 'visit', player_id: hit.player_id,
      player_name: 'Ben', leg_number: 1, visit_number: 1, mode: 'x01', voided: false,
      leg_finished: false, match_finished: false, total_points: 0, darts: [],
    };
    mqtt.publishDartEvent(final, board);
    mqtt.publishDartEvent(hit, board);
    expect(client.publish).toHaveBeenCalledExactlyOnceWith('dartbrain/aufnahme', JSON.stringify(hit), { qos: 0, retain: false });
  });

  it('sends only live local throws and stops the old connection on disable', async () => {
    const mqtt = await import('../../src/server/mqtt');
    const client = new Client();
    connect.mockReturnValue(client);
    const view = mqtt.saveMqttSettings({ ...form, password: 'local-pass' }, board);
    expect(view.hasPassword).toBe(true);
    expect(view).not.toHaveProperty('password');
    expect(view).not.toHaveProperty('boardKey');
    mqtt.publishDartEvent(hit, board);
    client.connected = true;
    mqtt.publishDartEvent(hit, 'another-board');
    expect(client.publish).not.toHaveBeenCalled();
    mqtt.publishDartEvent(hit, board);
    expect(client.publish).toHaveBeenCalledExactlyOnceWith(form.topic, JSON.stringify(hit), { qos: 0, retain: false });
    mqtt.saveMqttSettings({ ...form, enabled: false }, board);
    expect(client.end).toHaveBeenCalledWith(true);
    mqtt.publishDartEvent(hit, board);
    expect(client.publish).toHaveBeenCalledTimes(1);
  });

  it('restores credentials and the stable board across restarts, with TLS validation enabled', async () => {
    connect.mockImplementation(() => new Client());
    const mqtt = await import('../../src/server/mqtt');
    mqtt.saveMqttSettings({ ...form, tls: true, port: 8883, password: 'local-pass' }, board);
    vi.resetModules();
    const fresh = await import('../../src/server/mqtt');
    fresh.initializeMqtt();
    expect(connect).toHaveBeenLastCalledWith(expect.objectContaining({
      protocol: 'mqtts', rejectUnauthorized: true, port: 8883, password: 'local-pass', queueQoSZero: false,
    }));
    const client: Client = connect.mock.results.at(-1)!.value;
    client.connected = true;
    fresh.publishDartEvent(hit, board);
    expect(client.publish).toHaveBeenCalledOnce();
    await expect(fresh.testMqttSettings({ ...form, host: 'new-broker' })).rejects.toThrow(/Passwort/);
    expect(() => fresh.saveMqttSettings({ ...form, topic: 'board/#' }, board)).toThrow(/Topic/);
    expect(() => fresh.saveMqttSettings({ ...form, visitTopic: form.topic }, board)).toThrow(/Aufnahme-Topic/);
    expect(() => fresh.saveMqttSettings({ ...form, visitTopic: 'board/+' }, board)).toThrow(/Aufnahme-Topic/);
    expect(connect).toHaveBeenCalledTimes(2);
  });

  it('rejects stale editor writes, including password-only changes, across broker transitions and restarts', async () => {
    vi.stubEnv('DARTBRAIN_ADMIN_KEY', 'dartbrain-test-key');
    const client = new Client();
    connect.mockReturnValue(client);
    let api = await import('../../src/server/dartbrainApi');
    const server = createServer((req, res) => { void api.handleDartBrain(req, res); });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/dartbrain/mqtt`;
    const headers = { Authorization: 'Bearer dartbrain-test-key', 'Content-Type': 'application/json' };
    const get = () => fetch(url, { headers });
    const put = (etag: string, password: string) => fetch(url, {
      method: 'PUT', headers: { ...headers, 'If-Match': etag }, body: JSON.stringify({ ...form, password }),
    });
    try {
      const initial = await get();
      const first = await put(initial.headers.get('etag')!, 'first-test-password');
      expect(first.status).toBe(200);
      const firstTag = first.headers.get('etag')!;
      expect(firstTag).toBeTruthy();
      client.connected = true;
      const connected = await get();
      expect((await connected.json()).status).toBe('connected');
      expect(connected.headers.get('etag')).toBe(firstTag);
      const concurrent = await Promise.all([put(firstTag, 'second-test-password'), put(firstTag, 'third-test-password')]);
      expect(concurrent.map(r => r.status).sort()).toEqual([200, 409]);
      const winnerTag = concurrent.find(r => r.ok)!.headers.get('etag')!;
      expect(winnerTag).not.toBe(firstTag);
      vi.resetModules();
      api = await import('../../src/server/dartbrainApi');
      api.initializeDartBrain(true);
      expect((await get()).headers.get('etag')).toBe(winnerTag);
      expect((await put(firstTag, 'stale')).status).toBe(409);
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it('tests credentials with an isolated, disposable client and publishes nothing', async () => {
    const mqtt = await import('../../src/server/mqtt');
    const client = new Client();
    connect.mockReturnValue(client);
    const tested = mqtt.testMqttSettings(form);
    client.emit('connect');
    await tested;
    expect(client.end).toHaveBeenCalledWith(true);
    expect(client.publish).not.toHaveBeenCalled();
    expect(mqtt.readMqttSettings().enabled).toBe(false);
  });
});
