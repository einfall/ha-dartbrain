import { randomUUID } from 'node:crypto';
import { afterEach, expect, it } from 'vitest';
import type { WebSocket } from 'ws';
import '../helpers';
import type { Lobby } from '../../src/shared/types';
import type { ServerMessage } from '../../src/shared/protocol';
import { handleMessage, registerClient, removeClient } from '../../src/server/wsHandler';
import { deleteLobby, getAllLobbies } from '../../src/server/store';

const sockets: WebSocket[] = [];
afterEach(() => {
  for (const ws of sockets.splice(0)) removeClient(ws);
  for (const id of getAllLobbies().keys()) deleteLobby(id);
});
function create(settings: unknown, acceptsJoins = false): Lobby {
  const received: ServerMessage[] = [];
  const ws = { OPEN: 1, readyState: 1, bufferedAmount: 0, send: (raw: string) => received.push(JSON.parse(raw)) } as unknown as WebSocket;
  registerClient(ws, { sessionId: randomUUID(), lobbyId: null, matchId: null, isSpectator: false, deviceId: null });
  sockets.push(ws);
  handleMessage(ws, JSON.stringify({ type: 'create_lobby', acceptsJoins, settings }));
  const result = [...received].reverse().find(message => message.type === 'lobby_state');
  if (!result || result.type !== 'lobby_state') throw Error('No lobby reply');
  return result.lobby;
}

it('applies validated preferences atomically before a new local lobby is shown', () => {
  const lobby = create({ mode: 'x01', modeSettings: { startScore: 501, doubleOut: true }, legsToWinSet: 3, setsToWinMatch: 3 });
  expect(lobby.settings).toMatchObject({ mode: 'x01', modeSettings: { startScore: 501, doubleOut: true }, legsToWinSet: 3, setsToWinMatch: 3 });
  expect(lobby.players).toEqual([]);
});

it('uses safe defaults for invalid preferences and does not apply device preferences to online lobbies', () => {
  expect(create({ mode: 'removed' }).settings).toMatchObject({ mode: 'x01', modeSettings: { startScore: 301, doubleOut: false }, legsToWinSet: 2, setsToWinMatch: 3 });
  expect(create({ mode: 'x01', modeSettings: { startScore: 501, doubleOut: true }, legsToWinSet: -1, setsToWinMatch: 100 }).settings)
    .toMatchObject({ modeSettings: { startScore: 501, doubleOut: true }, legsToWinSet: 2, setsToWinMatch: 3 });
  expect(create({ mode: 'x01', modeSettings: { startScore: 301, doubleOut: false }, legsToWinSet: 3, setsToWinMatch: 3 }, true).settings)
    .toMatchObject({ modeSettings: { startScore: 501, doubleOut: true }, legsToWinSet: 1, setsToWinMatch: 1 });
});
