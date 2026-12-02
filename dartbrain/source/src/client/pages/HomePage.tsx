import { useEffect, useId, useState, type ReactNode } from 'react';
import { Alert, Button, Container, Group, Paper, SimpleGrid, Stack, Text, ThemeIcon, Title, UnstyledButton } from '@mantine/core';
import { DartBrainSettings } from '../components/dartbrain/DartBrainSettings';
import { CameraIcon, DartboardIcon, PlayersIcon, SettingsIcon, StatisticsIcon } from '../components/AppIcons';
import { ProfileAvatar } from '../components/profiles/AvatarPicker';
import type { BoardCameraState, IpadCameraAction } from '../components/IpadCameraPanel';
import type { RecentLocalMatch } from '../../shared/recentMatch';
import { savedLocalMatches, type SavedLocalMatch } from '../lib/ws';
import { useWatchableMatches } from '../hooks/useWatchableMatches';
import { ObserveGameButton } from '../components/ObserveGameButton';
import './home.css';

interface HomePageProps {
  ipadCamera?: IpadCameraAction;
  onCreateLocalMatch: () => void;
  onResumeLocalMatch: (saved: SavedLocalMatch) => void;
  onOpenProfiles: () => void;
  onOpenStatistics: () => void;
  onConnectDevice: () => void;
  onRematch: (matchId: string) => void;
  activeMatch?: { id: string; players: string; resume: () => void };
  connected: boolean;
  cameraStatus: BoardCameraState['status'];
  cameraConnected: boolean;
  remoteCameraConnected: boolean;
  notice?: string | null;
  error?: string | null;
}

export function HomePage({
  ipadCamera, onCreateLocalMatch, onResumeLocalMatch, onOpenProfiles, onOpenStatistics, onRematch, onConnectDevice,
  activeMatch, connected, cameraStatus, cameraConnected, remoteCameraConnected, notice, error,
}: HomePageProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [recent, setRecent] = useState<RecentLocalMatch | null>();
  const [recentError, setRecentError] = useState(false);
  const [, refresh] = useState(0);
  const watchable = useWatchableMatches(connected);
  useEffect(() => {
    const onStorage = () => refresh(value => value + 1);
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  useEffect(() => {
    if (!connected) return;
    const request = new AbortController();
    setRecentError(false);
    void fetch('/api/dartbrain/recent-local-match', { cache: 'no-store', signal: request.signal })
      .then(async response => {
        if (response.status === 404) return null;
        if (!response.ok) throw new Error('Begegnung nicht verfügbar');
        return await response.json() as RecentLocalMatch | null;
      })
      .then(match => { if (!request.signal.aborted) setRecent(match); })
      .catch(() => { if (!request.signal.aborted) setRecentError(true); });
    return () => request.abort();
  }, [connected]);
  const resumable = savedLocalMatches().filter(saved => saved.matchId !== activeMatch?.id).map(saved => ({
    id: saved.matchId,
    players: saved.players,
    resume: () => onResumeLocalMatch(saved),
  }));
  if (activeMatch) resumable.unshift(activeMatch);
  const discoverable = watchable.matches.filter(match => !resumable.some(saved => saved.id === match.id));

  return (
    <Container size={1240} className="home-page" py={{ base: 'lg', sm: 'xl' }}>
      <Stack gap="lg">
        {notice && <Alert color="yellow" role="status">{notice}</Alert>}
        {error && !notice && <Alert color="red" role="alert">{error}</Alert>}
        <div className="home-dashboard">
          <Stack className="home-navigation" gap="sm" component="nav" aria-label="Hauptmenü">
            {resumable.map(game => <Stack key={game.id} gap={4} className="home-resumable-session">
              <Text fw={600} size="sm">{game.players}</Text>
              <Group className="home-session-actions" gap="sm">
                <Button size="md" variant="light" onClick={game.resume} disabled={!connected}>Spiel fortsetzen</Button>
                <ObserveGameButton id={game.id} available={connected && !watchable.error &&
                  watchable.matches.some(match => match.id === game.id && match.ownerOnline)} />
              </Group>
            </Stack>)}
            {discoverable.length > 0 && <Paper className="home-watch-list" withBorder p="md" radius="lg" bg="var(--dartbrain-surface)" component="section" aria-label="Laufende Spiele beobachten">
              <Stack gap="sm">
                <Text fw={700}>Spiel beobachten</Text>
                {discoverable.map(game => <Group key={game.id} justify="space-between" gap="sm">
                  <Stack gap={2} style={{ flex: '1 1 10rem', minWidth: 0 }}>
                    <Text fw={600} size="sm" style={{ overflowWrap: 'anywhere' }}>{game.players.join(' · ')}</Text>
                    <Text size="xs" c="dimmed">{game.ownerOnline ? 'Spielanzeige verbunden' : 'Wartet auf die Spielanzeige'}</Text>
                  </Stack>
                  <ObserveGameButton id={game.id} available={connected && game.ownerOnline && !watchable.error} />
                </Group>)}
                <Text size="xs" c="dimmed">Öffnet einen eigenen Zuschauertab mit Live-Spielstand und Board. Kamerabilder erscheinen bei freigegebenen Medien.</Text>
              </Stack>
            </Paper>}
            {watchable.error && <Text size="sm" c="dimmed" role="status">Laufende Spiele konnten nicht aktualisiert werden. Neuer Versuch folgt automatisch.</Text>}
            <SimpleGrid cols={1} spacing="xs" className="home-actions">
              <HomeAction label="Spielen" description="Lokales Match" icon={<DartboardIcon />}
                disabled={!connected} onClick={onCreateLocalMatch} />
              <HomeAction label="Spielerprofile" description="Spieler verwalten" icon={<PlayersIcon />} onClick={onOpenProfiles} />
              <HomeAction label="Statistiken" description="Leistung verfolgen" icon={<StatisticsIcon />} onClick={onOpenStatistics} />
              <HomeAction label="Gerät verbinden" description="Handy als Kamera hinzufügen" icon={<CameraIcon />}
                disabled={!connected} onClick={onConnectDevice} />
              <HomeAction label="Einstellungen" description="Spiel und Kamera einrichten" icon={<SettingsIcon />}
                onClick={() => setSettingsOpen(true)} />
            </SimpleGrid>
          </Stack>
          <Stack className="home-recent" component="section" gap="xs" aria-label="Letzte Begegnung">
            <Title order={2} size="h4">Letzte Begegnung</Title>
            <Paper withBorder p="md" radius="lg" bg="var(--dartbrain-surface)">
              {recent && <RecentMatch match={recent} connected={connected} onRematch={onRematch} />}
              {!recent && <Text size="sm" c="dimmed">{recentError ? 'Begegnung konnte nicht geladen werden.'
                : !connected ? 'Warte auf die Serververbindung …'
                : recent === undefined ? 'Begegnung wird geladen …' : 'Noch keine abgeschlossene Begegnung gespeichert.'}</Text>}
            </Paper>
          </Stack>
          <SystemStatus connected={connected} cameraConnected={cameraConnected} remoteCameraConnected={remoteCameraConnected}
            cameraStatus={cameraStatus} />
        </div>
      </Stack>
      {settingsOpen && <DartBrainSettings ipadCamera={ipadCamera} onClose={() => setSettingsOpen(false)} />}
    </Container>
  );
}

function HomeAction({ label, description, icon, disabled, onClick }: {
  label: string; description: string; icon: ReactNode; disabled?: boolean; onClick: () => void;
}) {
  const descriptionId = useId();
  return <UnstyledButton type="button" className="home-action" aria-label={label}
    aria-describedby={descriptionId} disabled={disabled} onClick={onClick}>
    <span className="home-action__icon">{icon}</span>
    <Text component="span" fw={700} size="sm">{label}</Text>
    <Text component="span" id={descriptionId} size="sm" c="dimmed">{description}</Text>
  </UnstyledButton>;
}

function RecentMatch({ match, connected, onRematch }: {
  match: RecentLocalMatch; connected: boolean; onRematch: (id: string) => void;
}) {
  const { mode, modeSettings, legsToWinSet, setsToWinMatch } = match.settings;
  const sets = setsToWinMatch > 1;
  const format = [mode === 'x01' ? modeSettings.startScore : mode, mode === 'x01' && (modeSettings.doubleOut ? 'Double Out' : 'Single Out'),
    `Best of ${2 * (sets ? setsToWinMatch : legsToWinSet) - 1} ${sets ? 'Sätze' : 'Legs'}`].filter(Boolean).join(' · ');
  const duel = match.players.length === 2;
  const score = match.players.map(player => player.score).join(' : ');
  return <Stack gap="sm">
    <Text size="sm" c="dimmed">{format}</Text>
    <div className={duel ? 'home-recent__duel' : 'home-recent__players'}>
      {match.players.map((player, index) => <RecentPlayer key={player.id} player={player} showScore={!duel}
        position={duel && index === 1 ? 3 : undefined} />)}
      {duel && <Text className="home-recent__score" fw={800} fz="xl" aria-label={`${score} ${sets ? 'Sätze' : 'Legs'}`}>{score}</Text>}
    </div>
    {match.canRematch && <Button className="home-recent__rematch" variant="subtle" fullWidth disabled={!connected}
      rightSection={<span aria-hidden="true">›</span>} onClick={() => onRematch(match.id)}>Revanche starten</Button>}
  </Stack>;
}

function RecentPlayer({ player, showScore, position }: {
  player: RecentLocalMatch['players'][number]; showScore: boolean; position?: number;
}) {
  return <Stack align="center" gap={4} miw={0} style={position ? { gridColumn: position, gridRow: 1 } : undefined}>
    <ProfileAvatar name={player.name} avatarId={player.avatarId ?? null} size={34} />
    <Text size="sm" fw={650} ta="center" style={{ overflowWrap: 'anywhere' }}>{player.name}</Text>
    {showScore && <Text fw={800}>{player.score}</Text>}
  </Stack>;
}

function SystemStatus({ connected, cameraConnected, remoteCameraConnected, cameraStatus }: {
  connected: boolean; cameraConnected: boolean; remoteCameraConnected: boolean; cameraStatus: BoardCameraState['status'];
}) {
  const ready = connected && cameraStatus === 'ready';
  const camera = connected && (cameraConnected || remoteCameraConnected);
  const rows = [
    { ok: connected, label: connected ? 'Server verbunden' : 'Serververbindung getrennt' },
    { ok: camera, label: camera ? 'Kamera verbunden' : 'Keine Kamera verbunden' },
    { ok: ready, label: ready ? 'Dartscheibe kalibriert' : cameraStatus === 'searching'
      ? 'Dartscheibe wird gesucht' : remoteCameraConnected ? 'Kalibrierung am Kameragerät prüfen' : 'Dartscheibe noch nicht erkannt' },
    { ok: ready, label: ready ? 'Automatische Treffererkennung bereit' : cameraStatus === 'error'
      ? 'Fehler bei der Kameraerkennung' : remoteCameraConnected ? 'Erkennungsstatus am Kameragerät prüfen' : 'Erkennung wartet auf eine erkannte Scheibe' },
  ];
  return <Stack className="home-system" component="section" gap="xs" aria-label="Systemstatus">
    <Title order={2} size="h4">Systemstatus</Title>
    <Paper withBorder p="md" radius="lg" bg="var(--dartbrain-surface)">
      <Stack component="ul" gap="xs" m={0} p={0}>
        {rows.map(({ label, ok }) => <Group component="li" key={label} gap="xs" wrap="nowrap">
          <ThemeIcon size={18} radius="xl" color={ok ? 'green' : 'gray'} variant="light" aria-hidden="true">{ok ? '✓' : '–'}</ThemeIcon>
          <Text size="sm">{label}</Text>
        </Group>)}
      </Stack>
    </Paper>
  </Stack>;
}
