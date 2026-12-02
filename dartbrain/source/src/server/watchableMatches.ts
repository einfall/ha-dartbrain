import type { WatchableMatch } from '../shared/watchableMatches';
import { getAllMatches } from './store';
import { localSuccessor } from './localMatchStorage';
import { allClients, playersOf } from './connections';

/** Local games may be watched from another display without exposing their resume credentials. */
export function watchableMatches(): WatchableMatch[] {
  const online = new Set<string>();
  for (const [ws, client] of allClients()) {
    if (ws.readyState === ws.OPEN && client.matchId && !client.deviceId && !client.isSpectator && playersOf(client).length) {
      online.add(client.matchId);
    }
  }
  return [...getAllMatches().values()]
    .filter(match => match.localMatch && match.status === 'in_progress' && match.expiresAt > Date.now())
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 100)
    .map(match => ({ id: match.id, createdAt: match.createdAt,
      players: match.players.map(player => player.name), ownerOnline: online.has(match.id) }));
}

/** Only answers about resume IDs the caller already knows, without exposing credentials. */
export function unavailableLocalResumeIds(ids: readonly string[]): string[] {
  const matches = getAllMatches();
  const now = Date.now();
  return [...new Set(ids)].filter(id => {
    const match = matches.get(localSuccessor(id) ?? id);
    return !match || !match.localMatch || match.status !== 'in_progress' || match.expiresAt <= now;
  });
}
