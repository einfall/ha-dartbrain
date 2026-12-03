import { useEffect, useState } from 'react';
import type { WatchableMatch } from '../../shared/watchableMatches';
import { startVisiblePolling } from '../lib/visiblePolling';

export function useWatchableMatches(connected: boolean, resumeIds: readonly string[] = []) {
  const resumeKey = [...new Set(resumeIds)].filter(id => /^[a-f0-9-]{36}$/i.test(id)).slice(0, 100).sort().join(',');
  const [matches, setMatches] = useState<WatchableMatch[]>([]);
  const [error, setError] = useState(false);
  const [unavailableResumeIds, setUnavailableResumeIds] = useState<string[]>([]);
  useEffect(() => {
    if (!connected) { setMatches([]); setUnavailableResumeIds([]); return; }
    async function read(signal: AbortSignal) {
      try {
        const response = await fetch('/api/dartbrain/watchable-matches' + (resumeKey ? '?resumeIds=' + encodeURIComponent(resumeKey) : ''), {
          cache: 'no-store', signal,
        });
        // An older server may not yet provide discovery; saved-game links still work after an update.
        if (response.status === 404) {
          if (!signal.aborted) { setMatches([]); setUnavailableResumeIds([]); setError(false); }
          throw Object.assign(new Error('Discovery unavailable'), { status: 404 });
        }
        if (!response.ok) {
          if (!signal.aborted && (response.status === 401 || response.status === 403)) { setMatches([]); setUnavailableResumeIds([]); }
          throw Object.assign(new Error('Games unavailable'), { status: response.status });
        }
        const data = await response.json() as { matches?: WatchableMatch[]; unavailableResumeIds?: unknown };
        if (!Array.isArray(data.matches) || data.matches.length > 100 || data.matches.some(match =>
          !match || typeof match.id !== 'string' || !/^[a-f0-9-]{36}$/i.test(match.id) ||
          typeof match.createdAt !== 'number' || !Number.isFinite(match.createdAt) ||
          typeof match.ownerOnline !== 'boolean' || !Array.isArray(match.players) ||
          match.players.some(name => typeof name !== 'string'))) throw new Error('Invalid games');
        const requested = new Set(resumeKey ? resumeKey.split(',') : []);
        const unavailable = data.unavailableResumeIds ?? [];
        if (!Array.isArray(unavailable) || unavailable.length > 100 || unavailable.some(id => typeof id !== 'string' || !requested.has(id))) {
          throw new Error('Invalid resume status');
        }
        if (!signal.aborted) { setMatches(data.matches); setUnavailableResumeIds(unavailable); setError(false); }
      } catch (reason) {
        if (!signal.aborted && !(reason && typeof reason === 'object' && 'status' in reason && reason.status === 404)) setError(true);
        throw reason;
      }
    }
    const poll = startVisiblePolling(read, 2000);
    return poll.stop;
  }, [connected, resumeKey]);
  return { matches, error, unavailableResumeIds };
}
