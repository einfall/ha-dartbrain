import type { IncomingMessage } from 'node:http';
import { allClients } from './connections';
import { readBoardKey } from './dartbrainBoard';
import { isInstallationBrowser } from './settingsPeers';

/**
 * A connected playing display may explicitly cancel a household game from Home.
 * This narrow grant does not reveal seats or authorize settings, camera devices or spectators.
 */
export function isLocalMatchController(req: IncomingMessage): boolean {
  if (!isInstallationBrowser(req)) return false;
  const board = readBoardKey(req);
  if (!board) return false;
  return [...allClients()].some(([ws, client]) => ws.readyState === ws.OPEN
    && client.boardKey === board && !client.deviceId && !client.isSpectator);
}
