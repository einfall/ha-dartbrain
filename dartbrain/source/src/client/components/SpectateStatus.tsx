import { Alert } from '@mantine/core';
import { useWatchableMatches } from '../hooks/useWatchableMatches';

export function SpectateStatus({ matchId, finished, connected }: {
  matchId: string; finished: boolean; connected: boolean;
}) {
  const { matches, error } = useWatchableMatches(connected && !finished);
  const game = matches.find(match => match.id === matchId);
  const message = !connected ? 'Verbindung zum Spiel unterbrochen – letzter empfangener Spielstand. Verbinde erneut …'
    : finished ? 'Partie beendet – der Endstand bleibt sichtbar.'
    : game && !game.ownerOnline ? 'Spielanzeige offline – letzter empfangener Spielstand. Warte auf die Spielanzeige …'
    : error ? 'Status der Spielanzeige gerade nicht verfügbar. Der Spielstand wird über die Spielverbindung aktualisiert.'
    : null;
  if (!message) return null;
  return <Alert role="status" color={finished ? 'green' : 'yellow'} variant="filled" pos="fixed" bottom={12} left="50%"
    style={{ transform: 'translateX(-50%)', width: 'min(40rem, calc(100vw - 24px))', zIndex: 190 }}>{message}</Alert>;
}
