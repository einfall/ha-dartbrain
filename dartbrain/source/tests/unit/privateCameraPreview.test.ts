import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import type { WebSocket } from 'ws';
import { registerClient, removeClient, handleMessage } from '../../src/server/wsHandler';
import { resetDeviceRegistry, setDeviceMediaTier } from '../../src/server/devices';
import { resetScoringSessions } from '../../src/server/scoring/store';
import { releaseRateLimit } from '../../src/server/rateLimit';
import { validPrivatePreviewSignal } from '../../src/shared/privateCameraPreview';
import type { ServerMessage } from '../../src/shared/protocol';
import '../helpers';
let sequence = 0;
const sockets: WebSocket[] = [];
const id = '11111111-1111-4111-8111-111111111111',
  nextId = '22222222-2222-4222-8222-222222222222';
function connect() {
  const sessionId = 'private-preview-' + ++sequence,
    received: ServerMessage[] = [];
  const ws = {
    readyState: 1,
    OPEN: 1,
    send: (text: string) => received.push(JSON.parse(text)),
  } as unknown as WebSocket;
  registerClient(ws, { sessionId, lobbyId: null, matchId: null, isSpectator: false, deviceId: null });
  sockets.push(ws);
  return {
    ws,
    received,
    send: (message: object) => {
      releaseRateLimit(sessionId, null);
      handleMessage(ws, JSON.stringify(message));
    },
    last: <T extends ServerMessage['type']>(type: T) =>
      received.filter((m) => m.type === type).at(-1) as Extract<ServerMessage, { type: T }> | undefined,
  };
}
function pair() {
  const owner = connect();
  owner.send({ type: 'create_pairing_code' });
  const phone = connect();
  phone.send({ type: 'scorer_pair', code: owner.last('pairing_code')!.code });
  const credentials = phone.last('scorer_paired')!,
    claim = owner.last('device_paired')!;
  owner.send({
    type: 'activate_devices',
    devices: [{ deviceId: claim.deviceId, tokenHash: claim.tokenHash, grabbedAt: 1 }],
  });
  return { owner, phone, ...credentials, tokenHash: claim.tokenHash };
}
beforeEach(() => {
  resetDeviceRegistry();
  resetScoringSessions();
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const socket of sockets.splice(0)) removeClient(socket);
});
it('negotiates native video only between the owning display and its claimed camera, even with public sharing disabled', () => {
  const { owner, phone, deviceId } = pair(),
    stranger = connect();
  setDeviceMediaTier(deviceId, 'disabled');
  owner.send({ type: 'camera_preview_start', previewId: id, deviceId });
  stranger.send({ type: 'camera_preview_stop', previewId: id, deviceId });
  expect(phone.last('camera_preview_request')).toMatchObject({ previewId: id, active: true });
  expect(phone.last('camera_preview_request')).toEqual({
    type: 'camera_preview_request',
    previewId: id,
    active: true,
  });
  const offer = {
    type: 'camera_preview_signal',
    previewId: id,
    description: { type: 'offer', sdp: 'private-offer' },
  };
  phone.send(offer);
  expect(owner.last('camera_preview_signal')).toMatchObject({ ...offer, deviceId });
  expect(stranger.last('camera_preview_signal')).toBeUndefined();
  const answer = {
    type: 'camera_preview_signal',
    previewId: id,
    description: { type: 'answer', sdp: 'private-answer' },
  };
  owner.send(answer);
  expect(phone.last('camera_preview_signal')).toMatchObject({ ...answer, deviceId });
});
it('rejects another frontend, fake source signals and offers from the wrong direction', () => {
  const { owner, phone, deviceId } = pair(),
    stranger = connect();
  stranger.send({ type: 'camera_preview_start', previewId: id, deviceId });
  expect(phone.last('camera_preview_request')).toBeUndefined();
  owner.send({ type: 'camera_preview_start', previewId: id, deviceId });
  stranger.send({
    type: 'camera_preview_signal',
    previewId: id,
    description: { type: 'offer', sdp: 'stolen' },
  });
  owner.send({
    type: 'camera_preview_signal',
    previewId: id,
    description: { type: 'offer', sdp: 'wrong-direction' },
  });
  expect(phone.last('camera_preview_signal')).toBeUndefined();
  expect(owner.last('camera_preview_signal')).toBeUndefined();
});
it('deduplicates camera-to-display demand and stops only the preview on release', () => {
  const { owner, phone, deviceId } = pair();
  owner.send({ type: 'camera_preview_start', previewId: id, deviceId });
  owner.send({ type: 'camera_preview_start', previewId: id, deviceId });
  owner.send({ type: 'camera_preview_start', previewId: nextId, deviceId });
  expect(phone.received.filter((m) => m.type === 'camera_preview_request')).toEqual([
    { type: 'camera_preview_request', previewId: id, active: true },
    { type: 'camera_preview_request', previewId: id, active: true },
    { type: 'camera_preview_request', previewId: id, active: false },
    { type: 'camera_preview_request', previewId: nextId, active: true },
  ]);
  owner.send({ type: 'camera_preview_stop', previewId: nextId, deviceId });
  expect(phone.last('camera_preview_request')).toMatchObject({ previewId: nextId, active: false });
  expect(phone.received.filter((m) => m.type === 'scorer_command')).toHaveLength(0);
  phone.send({
    type: 'camera_preview_signal',
    previewId: nextId,
    description: { type: 'offer', sdp: 'late' },
  });
  expect(owner.received.filter((m) => m.type === 'camera_preview_signal' && m.description)).toHaveLength(0);
});
it('revokes an old owner and socket incarnation before any later signaling is relayed', () => {
  const { owner, phone, deviceId, tokenHash, token } = pair();
  owner.send({ type: 'camera_preview_start', previewId: id, deviceId });
  const next = connect();
  next.send({ type: 'activate_devices', devices: [{ deviceId, tokenHash, grabbedAt: 2 }] });
  expect(phone.last('camera_preview_request')).toMatchObject({ previewId: id, active: false });
  phone.send({
    type: 'camera_preview_signal',
    previewId: id,
    description: { type: 'offer', sdp: 'old-owner' },
  });
  expect(owner.received.filter((m) => m.type === 'camera_preview_signal' && m.description)).toHaveLength(0);
  next.send({ type: 'camera_preview_start', previewId: nextId, deviceId });
  const replacement = connect();
  replacement.send({ type: 'scorer_hello', deviceId, token, name: 'Replacement' });
  expect(phone.last('camera_preview_request')).toMatchObject({ previewId: nextId, active: false });
  phone.send({
    type: 'camera_preview_signal',
    previewId: nextId,
    description: { type: 'offer', sdp: 'old-source' },
  });
  expect(next.received.filter((m) => m.type === 'camera_preview_signal' && m.description)).toHaveLength(0);
});
it('closes the private source lease immediately when the owner disconnects', () => {
  const { owner, phone, deviceId } = pair();
  owner.send({ type: 'camera_preview_start', previewId: id, deviceId });
  removeClient(owner.ws);
  expect(phone.last('camera_preview_request')).toMatchObject({ previewId: id, active: false });
  expect(phone.received.filter((m) => m.type === 'scorer_command')).toHaveLength(0);
});
it('expires a silent lease before accepting late source SDP', () => {
  const { owner, phone, deviceId } = pair();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now());
  owner.send({ type: 'camera_preview_start', previewId: id, deviceId });
  clock.mockReturnValue(Date.now() + 14001);
  phone.send({
    type: 'camera_preview_signal',
    previewId: id,
    description: { type: 'offer', sdp: 'expired-offer' },
  });
  expect(phone.last('camera_preview_request')).toMatchObject({ previewId: id, active: false });
  expect(owner.received.filter((message) => message.type === 'camera_preview_signal' && message.description))
    .toHaveLength(0);
  expect(phone.received.filter((message) => message.type === 'scorer_command')).toHaveLength(0);
});
it('bounds SDP and never accepts candidates or arbitrary payloads as private signaling', () => {
  expect(
    validPrivatePreviewSignal({
      type: 'camera_preview_signal',
      previewId: id,
      description: { type: 'offer', sdp: 'a'.repeat(12001) },
    }),
  ).toBe(false);
  expect(
    validPrivatePreviewSignal({
      type: 'camera_preview_signal',
      previewId: id,
      candidate: { candidate: 'anything' },
    }),
  ).toBe(false);
  expect(
    validPrivatePreviewSignal({ type: 'camera_preview_signal', previewId: id, error: 'a'.repeat(201) }),
  ).toBe(false);
});
