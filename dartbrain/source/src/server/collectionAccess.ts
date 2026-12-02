import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IncomingMessage } from 'node:http';
import { dartbrainDataDir, writePrivateJson } from './dartbrainStorage';
import { readBoardKey } from './dartbrainBoard';
import { isInstallationBrowser } from './settingsPeers';
import { seatForToken } from './seats';
import { getMatch } from './store';
import { allClients, playersOf } from './connections';

/** A proved local playing display may manage only the collection bound to its HTTP-only board cookie. */
export function isCollectionController(req: IncomingMessage): boolean {
  if (!isInstallationBrowser(req)) return false;
  const board = readBoardKey(req);
  if (!board) return false;
  let grants: string[] = [];
  try {
    const value: unknown = JSON.parse(readFileSync(join(dartbrainDataDir(), 'collection-displays.json'), 'utf8'));
    if (Array.isArray(value)) grants = value.filter((id): id is string => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id)).slice(-255);
  } catch { /* A first playing display can establish its own limited grant. */ }
  if (grants.includes(board)) return true;
  const matchId = req.headers['x-dartbrain-match'];
  const token = req.headers['x-dartbrain-seat'];
  if (typeof matchId !== 'string' || typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return false;
  const match = getMatch(matchId);
  const seat = seatForToken(matchId, token);
  if (!match?.localMatch || match.apiManaged || !seat?.playerIds.length || !seat.playerIds.every(id => match.players.some(p => p.id === id && !match.departed.includes(id)))) return false;
  const liveOwner = [...allClients()].some(([ws, client]) => ws.readyState === ws.OPEN && client.matchId === matchId && !client.deviceId && !client.isSpectator
    && client.boardKey === board && seat.playerIds.every(id => playersOf(client).includes(id)));
  if (!liveOwner) return false;
  writePrivateJson('collection-displays.json', [...grants, board]);
  return true;
}
