import { expect, type APIRequestContext } from '@playwright/test';
import { WebSocket } from 'ws';
import type { ServerMessage } from '../../src/shared/protocol';
import type { SessionLogEvent } from '../../src/shared/sessionLog';
import { operatorKey, test } from './dartbrain-fixtures';

const headers = { Authorization: 'Bearer ' + operatorKey };
type WireMessage = ServerMessage | { type: 'connected'; sessionId: string };

/** Real wire traffic against the isolated fixture server; never touches a household camera. */
async function connect(baseURL: string) {
  const url = new URL('/ws', baseURL); url.protocol = 'ws:';
  const socket = new WebSocket(url);
  const messages: WireMessage[] = [];
  socket.on('message', data => messages.push(JSON.parse(data.toString())));
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve); socket.once('error', reject);
  });
  const result = {
    socket, messages,
    send(message: object) { socket.send(JSON.stringify(message)); },
    count(type: WireMessage['type']) { return messages.filter(message => message.type === type).length; },
    async wait<T extends WireMessage['type']>(type: T, minimum = 1) {
      await expect.poll(() => result.count(type)).toBeGreaterThanOrEqual(minimum);
      return messages.filter(message => message.type === type).at(-1) as Extract<WireMessage, { type: T }>;
    },
    async barrier() {
      // Same-socket ordering proves all earlier telemetry was handled before querying the log.
      const minimum = result.count('pairing_code') + 1;
      result.send({ type: 'create_pairing_code' });
      await result.wait('pairing_code', minimum);
    },
    async camera(active: boolean) {
      const minimum = result.count('scorer_state') + 1;
      result.send({ type: 'scorer_camera', active });
      return result.wait('scorer_state', minimum);
    },
  };
  await result.wait('connected');
  return result;
}
type Connection = Awaited<ReturnType<typeof connect>>;

async function events(request: APIRequestContext): Promise<SessionLogEvent[]> {
  const response = await request.get('/api/dartbrain/logging/events?limit=500', { headers });
  expect(response.ok()).toBe(true);
  return (await response.json()).events;
}

function scan(scanId: string, scoringContextId: string) {
  return { type: 'scorer_diagnostic', scoringContextId, matchId: 'forged-match', cameraId: 'forged-camera', events: [{
    event: 'vision.scan-result', sequence: 37, elapsedMs: 52.3,
    details: { scanId, model: 'own-960', hasFreshBoardFit: true, geometryConfirmed: true,
      keypoints: [[.2, .4, 0, .98], [.7, .8, 8, .91]],
      tipKeypointsAfterDedup: [[.7, .8, 8, .91]], projectedTips: [{ x: 499900, y: 724000, confidence: .91 }],
      matchId: 'forged-match', cameraId: 'forged-camera', token: 'test-secret-token',
      png: 'data:image/png;base64,test-secret-png' },
  }] };
}

async function startGame(owner: Connection) {
  let minimum = owner.count('lobby_state') + 1;
  owner.send({ type: 'create_lobby', acceptsJoins: false }); await owner.wait('lobby_state', minimum);
  minimum = owner.count('lobby_state') + 1;
  owner.send({ type: 'add_local_player', playerName: 'Diagnostic player' });
  expect((await owner.wait('lobby_state', minimum)).lobby.players).toHaveLength(1);
  minimum = owner.count('match_started') + 1;
  owner.send({ type: 'start_match' });
  return (await owner.wait('match_started', minimum)).match.id;
}

test('binds diagnostic scans to the authenticated device and game, rejects forged senders, and broadcasts the logging switch', async ({ request, baseURL }) => {
  test.setTimeout(45000);
  const opened: Connection[] = [];
  const open = async () => { const client = await connect(baseURL!); opened.push(client); return client; };
  try {
    const owner = await open();
    const matchId = await startGame(owner);

    owner.send({ type: 'create_pairing_code' });
    const code = (await owner.wait('pairing_code')).code;
    const original = await open();
    original.send({ type: 'scorer_pair', code });
    const { deviceId, token } = await original.wait('scorer_paired');
    const { tokenHash } = await owner.wait('device_paired');
    owner.send({ type: 'activate_devices', devices: [{ deviceId, tokenHash, grabbedAt: 1 }] });
    await expect.poll(() => original.messages.filter(message => message.type === 'scorer_state').at(-1)?.scoring).toBe(true);

    // Prove the saved device credential, instead of relying only on the initial pairing socket.
    const camera = await open();
    camera.send({ type: 'scorer_hello', deviceId, token, name: 'Board iPhone' });
    await camera.wait('scorer_state');
    await original.wait('scorer_refused');
    const state = await camera.camera(true);
    expect(state).toMatchObject({ scoring: true, loggingEnabled: true });
    const scoringContextId = state.scoringContextId!;
    expect(scoringContextId).toBeTruthy();

    expect((await request.get('/api/dartbrain/logging', { headers: { Origin: 'https://untrusted.invalid' } })).status()).toBe(401);
    camera.send(scan('authenticated-scan', scoringContextId));
    await camera.camera(true);
    let rows = await events(request);
    const recorded = rows.filter(event => event.details.scanId === 'authenticated-scan');
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({ matchId, type: 'vision.scan-result', source: 'camera', details: {
      cameraId: deviceId, cameraName: 'Board iPhone', sequence: 37, elapsedMs: 52.3,
      model: 'own-960', hasFreshBoardFit: true, geometryConfirmed: true,
      keypoints: [[.2, .4, 0, .98], [.7, .8, 8, .91]], keypointsCount: 2, keypointsOmitted: 0,
      tipKeypointsAfterDedup: [[.7, .8, 8, .91]], projectedTips: [{ x: 499900, y: 724000, confidence: .91 }],
    } });
    expect(JSON.stringify(rows)).not.toContain('test-secret');
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(JSON.stringify(rows)).not.toContain(tokenHash);
    expect(rows.some(event => event.matchId === 'forged-match')).toBe(false);

    const spectator = await open();
    spectator.send({ type: 'spectate', id: matchId });
    await spectator.wait('match_state');
    owner.send(scan('forged-controller', scoringContextId));
    spectator.send(scan('forged-spectator', scoringContextId));
    original.send(scan('displaced-device', scoringContextId));
    const intruder = await open();
    intruder.send({ type: 'scorer_hello', deviceId, token: 'wrong-token-that-is-at-least-thirty-two-characters' });
    await intruder.wait('scorer_refused');
    intruder.send(scan('invalid-device-credential', scoringContextId));
    camera.send(scan('wrong-context', scoringContextId + '-wrong'));
    camera.send({ ...scan('missing-context', scoringContextId), scoringContextId: undefined });
    await camera.camera(true);
    await Promise.all([owner.barrier(), spectator.barrier(), original.barrier(), intruder.barrier()]);
    rows = await events(request);
    expect(rows.filter(event => event.type === 'vision.scan-result').map(event => event.details.scanId)).toEqual(['authenticated-scan']);

    const off = await request.put('/api/dartbrain/logging', { headers, data: { enabled: false } });
    expect(off.ok()).toBe(true);
    await expect.poll(() => camera.messages.filter(message => message.type === 'scorer_state').at(-1)?.loggingEnabled).toBe(false);
    const before = (await events(request)).length;
    camera.send(scan('disabled-scan', scoringContextId));
    await camera.camera(true);
    expect(await events(request)).toHaveLength(before);

    const on = await request.put('/api/dartbrain/logging', { headers, data: { enabled: true } });
    expect(on.ok()).toBe(true);
    await expect.poll(() => camera.messages.filter(message => message.type === 'scorer_state').at(-1)?.loggingEnabled).toBe(true);
    camera.send(scan('resumed-scan', scoringContextId)); await camera.camera(true);
    rows = await events(request);
    expect(rows.filter(event => event.type === 'vision.scan-result').map(event => event.details.scanId)).toEqual(['authenticated-scan', 'resumed-scan']);
    const stateOff = await camera.camera(false);
    expect(stateOff.scoring).toBe(true);
    camera.send(scan('inactive-camera', scoringContextId)); await camera.camera(false);
    expect((await events(request)).some(event => event.details.scanId === 'inactive-camera')).toBe(false);

    // Exercise a real game boundary: packets produced under the former published context must
    // never acquire the next game's matchId merely because they arrived late.
    owner.send({ type: 'leave_match' }); await owner.wait('local_match_left');
    const nextMatchId = await startGame(owner);
    expect(nextMatchId).not.toBe(matchId);
    const nextState = await camera.camera(true);
    const nextContext = nextState.scoringContextId!;
    expect(nextContext).toBeTruthy(); expect(nextContext).not.toBe(scoringContextId);
    camera.send(scan('late-previous-game', scoringContextId));
    camera.send(scan('current-next-game', nextContext));
    await camera.camera(true);
    rows = await events(request);
    expect(rows.some(event => event.details.scanId === 'late-previous-game')).toBe(false);
    expect(rows.find(event => event.details.scanId === 'current-next-game')).toMatchObject({
      matchId: nextMatchId, details: { cameraId: deviceId, cameraName: 'Board iPhone' },
    });
  } finally {
    for (const client of opened) client.socket.close();
  }
});
