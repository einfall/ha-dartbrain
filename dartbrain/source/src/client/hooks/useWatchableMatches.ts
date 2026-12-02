import { useEffect, useState } from 'react';
import type { WatchableMatch } from '../../shared/watchableMatches';

export function useWatchableMatches(connected: boolean) {
  const [matches, setMatches] = useState<WatchableMatch[]>([]);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!connected) { setMatches([]); return; }
    const lifetime = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const response = await fetch('/api/dartbrain/watchable-matches', {
          cache: 'no-store', signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(5000)]),
        });
        // An older server may not yet provide discovery; saved-game links still work after an update.
        if (response.status === 404) { if (!lifetime.signal.aborted) { setMatches([]); setError(false); } return; }
        if (!response.ok) throw new Error('Games unavailable');
        const data = await response.json() as { matches?: WatchableMatch[] };
        if (!Array.isArray(data.matches) || data.matches.length > 100 || data.matches.some(match =>
          !match || typeof match.id !== 'string' || !/^[a-f0-9-]{36}$/i.test(match.id) ||
          typeof match.createdAt !== 'number' || !Number.isFinite(match.createdAt) ||
          typeof match.ownerOnline !== 'boolean' || !Array.isArray(match.players) ||
          match.players.some(name => typeof name !== 'string'))) throw new Error('Invalid games');
        if (!lifetime.signal.aborted) { setMatches(data.matches); setError(false); }
      } catch {
        if (!lifetime.signal.aborted) setError(true);
      } finally {
        if (!lifetime.signal.aborted) timer = setTimeout(() => void read(), 2000);
      }
    }
    void read();
    return () => { lifetime.abort(); clearTimeout(timer); };
  }, [connected]);
  return { matches, error };
}
