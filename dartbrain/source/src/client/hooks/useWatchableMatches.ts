import { useEffect, useState } from 'react';
import type { WatchableMatch } from '../../shared/watchableMatches';

export function useWatchableMatches(connected: boolean, resumeIds: readonly string[] = []) {
  const resumeKey = [...new Set(resumeIds)].filter(id => /^[a-f0-9-]{36}$/i.test(id)).slice(0, 100).sort().join(',');
  const [matches, setMatches] = useState<WatchableMatch[]>([]);
  const [error, setError] = useState(false);
  const [unavailableResumeIds, setUnavailableResumeIds] = useState<string[]>([]);
  useEffect(() => {
    if (!connected) { setMatches([]); setUnavailableResumeIds([]); return; }
    const lifetime = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const response = await fetch('/api/dartbrain/watchable-matches' + (resumeKey ? '?resumeIds=' + encodeURIComponent(resumeKey) : ''), {
          cache: 'no-store', signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(5000)]),
        });
        // An older server may not yet provide discovery; saved-game links still work after an update.
        if (response.status === 404) { if (!lifetime.signal.aborted) { setMatches([]); setError(false); } return; }
        if (!response.ok) throw new Error('Games unavailable');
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
        if (!lifetime.signal.aborted) { setMatches(data.matches); setUnavailableResumeIds(unavailable); setError(false); }
      } catch {
        if (!lifetime.signal.aborted) setError(true);
      } finally {
        if (!lifetime.signal.aborted) timer = setTimeout(() => void read(), 2000);
      }
    }
    void read();
    return () => { lifetime.abort(); clearTimeout(timer); };
  }, [connected, resumeKey]);
  return { matches, error, unavailableResumeIds };
}
