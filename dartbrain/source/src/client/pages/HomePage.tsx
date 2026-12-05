import { AppNotification } from '../components/AppNotifications';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { Alert, Button, Container, Group, Modal, Paper, SimpleGrid, Stack, Text, ThemeIcon, Title, UnstyledButton } from '@mantine/core';
import { DartBrainSettings } from '../components/dartbrain/DartBrainSettings';
import { CameraIcon, DartboardIcon, GuideIcon, PlayersIcon, SettingsIcon, StatisticsIcon } from '../components/AppIcons';
import { ProfileAvatar } from '../components/profiles/AvatarPicker';
import type { BoardCameraState, IpadCameraAction } from '../components/IpadCameraPanel';
import type { RecentLocalMatch } from '../../shared/recentMatch';
import { clearReconnectInfo, forgetSavedLocalMatch, loadReconnectInfo, savedLocalMatches, type SavedLocalMatch } from '../lib/ws';
import { useWatchableMatches } from '../hooks/useWatchableMatches';
import { ObserveGameButton } from '../components/ObserveGameButton';
import { GAME_GUIDE_URL } from '../lib/links';
import './home.css';

interface HomePageProps {
  ipadCamera?: IpadCameraAction;
  onCreateLocalMatch: () => void;
  onResumeLocalMatch: (saved: SavedLocalMatch) => void;
  onOpenProfiles: () => void;
  onOpenStatistics: () => void;
  onConnectDevice: () => void;
  onOpenCameras: () => void;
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
  ipadCamera, onCreateLocalMatch, onResumeLocalMatch, onOpenProfiles, onOpenStatistics, onRematch, onConnectDevice, onOpenCameras,
  activeMatch, connected, cameraStatus, cameraConnected, remoteCameraConnected, notice, error,
}: HomePageProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [recent, setRecent] = useState<RecentLocalMatch | null>();
  const [recentError, setRecentError] = useState(false);
  const [, refresh] = useState(0);
  const savedGames = savedLocalMatches();
  const watchable = useWatchableMatches(connected, [...savedGames.map(game => game.matchId), ...(activeMatch ? [activeMatch.id] : [])]);
  useEffect(() => {
    for (const id of watchable.unavailableResumeIds) forgetSavedLocalMatch(id);
  }, [watchable.unavailableResumeIds]);
  const [endTarget, setEndTarget] = useState<{ id: string; players: string } | null>(null);
  const [endBusy, setEndBusy] = useState(false);
  const [endError, setEndError] = useState('');
  const [endedIds, setEndedIds] = useState<Set<string>>(() => new Set());
  function askToEnd(game: { id: string; players: string }) {
    setEndError('');
    setEndTarget(game);
  }
  async function endGame() {
    if (!endTarget || endBusy || !connected) return;
    const target = endTarget;
    setEndBusy(true);
    setEndError('');
    try {
      const response = await fetch('/api/dartbrain/local-matches/' + encodeURIComponent(target.id) + '/end', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: true }), signal: AbortSignal.timeout(10_000),
      });
      const result = await response.json().catch(() => null) as { ended?: boolean; matchId?: string; error?: string } | null;
      if (!response.ok) throw new Error(typeof result?.error === 'string' ? result.error : 'Das Spiel konnte nicht beendet werden.');
      if (result?.ended !== true || result.matchId !== target.id) throw new Error('Das Beenden wurde nicht bestätigt. Bitte erneut prüfen.');
      forgetSavedLocalMatch(target.id);
      // The confirmed HTTP reply also covers a lost cancellation broadcast on this display.
      if (loadReconnectInfo()?.matchId === target.id) clearReconnectInfo();
      setEndedIds(ids => new Set(ids).add(target.id));
      setEndTarget(null);
      refresh(value => value + 1);
    } catch (failure) {
      setEndError(failure instanceof Error && !['TimeoutError', 'AbortError', 'TypeError'].includes(failure.name)
        ? failure.message : 'Das Beenden konnte nicht bestätigt werden. Bitte den Spielstatus prüfen und erneut versuchen.');
    } finally { setEndBusy(false); }
  }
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
  const resumable = savedGames.filter(saved => saved.matchId !== activeMatch?.id).map(saved => ({
    id: saved.matchId,
    players: saved.players,
    resume: () => onResumeLocalMatch(saved),
  }));
  if (activeMatch) resumable.unshift(activeMatch);
  const visibleResumable = resumable.filter(game => !endedIds.has(game.id) && !watchable.unavailableResumeIds.includes(game.id));
  const discoverable = watchable.matches.filter(match => !endedIds.has(match.id) && !resumable.some(saved => saved.id === match.id));

  return (
    <Container size={1240} className="home-page" py={{ base: 'lg', sm: 'xl' }}>
      <Stack gap="lg">
        {notice && <Alert color="yellow" role="status">{notice}</Alert>}
        {error && !notice && <Alert color="red" role="alert">{error}</Alert>}
        <div className="home-dashboard">
          <Stack className="home-navigation" gap="sm" component="nav" aria-label="Hauptmenü">
            {visibleResumable.map(game => <Stack key={game.id} gap={4} className="home-resumable-session" data-testid={'home-game-' + game.id}>
              <Text fw={600} size="sm">{game.players}</Text>
              <Group className="home-session-actions" gap="sm">
                <Button size="md" variant="outline" onClick={game.resume} disabled={!connected}>Spiel fortsetzen</Button>
                <ObserveGameButton id={game.id} available={connected && !watchable.error &&
                  watchable.matches.some(match => match.id === game.id && match.ownerOnline)} />
                <Button className="home-end-button" size="md" variant="outline" color="red" disabled={!connected || endBusy}
                  onClick={() => askToEnd(game)}>Spiel beenden</Button>
              </Group>
            </Stack>)}
            {discoverable.length > 0 && <Paper className="home-watch-list" withBorder p="md" radius="lg" bg="var(--dartbrain-surface)" component="section" aria-label="Laufende Spiele beobachten">
              <Stack gap="sm">
                <Text component="h2" size="lg" fw={700}>Spiel beobachten</Text>
                {discoverable.map(game => <Group key={game.id} justify="space-between" gap="sm" data-testid={'home-game-' + game.id}>
                  <Stack gap={2} style={{ flex: '1 1 10rem', minWidth: 0 }}>
                    <Text fw={600} size="md" style={{ overflowWrap: 'anywhere' }}>{game.players.join(' · ')}</Text>
                    <Text size="sm" c="dimmed">{game.ownerOnline ? 'Spielanzeige verbunden' : 'Wartet auf die Spielanzeige'}</Text>
                  </Stack>
                  <Group className="home-watch-actions" gap="xs">
                    <ObserveGameButton id={game.id} available={connected && game.ownerOnline && !watchable.error} />
                    <Button className="home-end-button" size="md" variant="outline" color="red" disabled={!connected || endBusy}
                      onClick={() => askToEnd({ id: game.id, players: game.players.join(' · ') })}>Spiel beenden</Button>
                  </Group>
                </Group>)}
                <Text size="sm" c="dimmed">Öffnet einen eigenen Zuschauertab mit Live-Spielstand und Board. Kamerabilder erscheinen bei freigegebenen Medien.</Text>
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
              <HomeAction label="Anleitung" description="Spiel und Kameras erklärt" icon={<GuideIcon />} href={GAME_GUIDE_URL} />
            </SimpleGrid>
          </Stack>
          <div className="home-summary">
            <Stack className="home-recent" component="section" gap="xs" aria-label="Letzte Begegnung">
              <Title order={2} size="h4">Letzte Begegnung</Title>
              <Paper withBorder p="var(--home-summary-padding, var(--mantine-spacing-md))" radius="lg" bg="var(--dartbrain-surface)">
                {recent && <RecentMatch match={recent} connected={connected} onRematch={onRematch} />}
                {!recent && <Text size="sm" c="dimmed">{recentError ? 'Begegnung konnte nicht geladen werden.'
                  : !connected ? 'Warte auf die Serververbindung …'
                  : recent === undefined ? 'Begegnung wird geladen …' : 'Noch keine abgeschlossene Begegnung gespeichert.'}</Text>}
              </Paper>
            </Stack>
            <SystemStatus connected={connected} cameraConnected={cameraConnected} remoteCameraConnected={remoteCameraConnected}
              cameraStatus={cameraStatus} />
          </div>
        </div>
      </Stack>
      {settingsOpen && <DartBrainSettings onOpenCameras={onOpenCameras} ipadCamera={ipadCamera} onClose={() => setSettingsOpen(false)} />}
      <Modal opened={!!endTarget} centered title="Spiel beenden?" onClose={() => { if (!endBusy) setEndTarget(null); }}
        closeOnEscape={!endBusy} closeOnClickOutside={!endBusy} withCloseButton={!endBusy}>
        {endTarget && <Stack gap="md">
          <Text fw={700} style={{ overflowWrap: 'anywhere' }}>{endTarget.players}</Text>
          <Text>Diese laufende Partie wird für alle Mitspieler abgebrochen. Sie zählt für niemanden als Sieg oder Niederlage.</Text>
          <Text size="sm" c="dimmed">Gespeicherte Bilder und Logs bleiben erhalten.</Text>
          <AppNotification message={endError} title="Spiel beenden" color="red" />
          <Group justify="flex-end">
            <Button variant="default" data-autofocus disabled={endBusy} onClick={() => setEndTarget(null)}>Abbrechen</Button>
            <Button color="red" loading={endBusy} disabled={!connected}
              onClick={() => void endGame()}>Ja, Spiel beenden</Button>
          </Group>
        </Stack>}
      </Modal>
    </Container>
  );
}

function HomeAction({ label, description, icon, disabled, onClick, href }: {
  label: string; description: string; icon: ReactNode; disabled?: boolean; onClick?: () => void; href?: string;
}) {
  const descriptionId = useId();
  const content = <>
    <span className="home-action__icon">{icon}</span>
    <Text component="span" className="home-action__label" fw={700} size="sm">{label}</Text>
    <Text component="span" className="home-action__description" id={descriptionId} size="sm" c="dimmed">{description}</Text>
  </>;
  return href ? <UnstyledButton component="a" className="home-action" aria-label={label}
    aria-describedby={descriptionId} href={href} target="_blank" rel="noopener noreferrer">{content}</UnstyledButton>
    : <UnstyledButton type="button" className="home-action" aria-label={label}
      aria-describedby={descriptionId} disabled={disabled} onClick={onClick}>{content}</UnstyledButton>;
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
    <Paper withBorder p="var(--home-summary-padding, var(--mantine-spacing-md))" radius="lg" bg="var(--dartbrain-surface)">
      <Stack component="ul" gap="xs" m={0} p={0}>
        {rows.map(({ label, ok }) => <Group component="li" key={label} gap="xs" wrap="nowrap">
          <ThemeIcon size={18} radius="xl" color={ok ? 'green' : 'gray'} variant="light" aria-hidden="true">{ok ? '✓' : '–'}</ThemeIcon>
          <Text size="sm">{label}</Text>
        </Group>)}
      </Stack>
    </Paper>
  </Stack>;
}
