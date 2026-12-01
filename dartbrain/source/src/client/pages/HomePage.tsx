import { useEffect, useState } from 'react';
import { Alert, Button, Container, Paper, Stack } from '@mantine/core';
import { DartBrainSettings } from '../components/dartbrain/DartBrainSettings';
import type { IpadCameraAction } from '../components/IpadCameraPanel';
import { savedLocalMatches, type SavedLocalMatch } from '../lib/ws';

interface HomePageProps {
  ipadCamera?: IpadCameraAction;
  onCreateLocalMatch: () => void;
  onResumeLocalMatch: (saved: SavedLocalMatch) => void;
  onOpenProfiles: () => void;
  activeMatch?: { id: string; players: string; resume: () => void };
  connected: boolean;
  notice?: string | null;
}

export function HomePage({ ipadCamera, onCreateLocalMatch, onResumeLocalMatch, onOpenProfiles, activeMatch, connected, notice }: HomePageProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [, refresh] = useState(0);
  useEffect(() => {
    const onStorage = () => refresh(value => value + 1);
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  const resumable = savedLocalMatches().filter(saved => saved.matchId !== activeMatch?.id).map(saved => ({
    id: saved.matchId,
    players: saved.players,
    resume: () => onResumeLocalMatch(saved),
  }));
  if (activeMatch) resumable.unshift(activeMatch);

  return (
    <Container size={520} py={{ base: 'xl', sm: '3.5rem' }}>
      <Paper withBorder p={{ base: 'md', sm: 'xl' }} bg="var(--dartbrain-surface)" radius="lg" shadow="sm">
        <Stack gap="sm" component="nav" aria-label="Hauptmenü">
          {notice && <Alert color="yellow" role="status">{notice}</Alert>}
          <Button size="xl" onClick={onCreateLocalMatch} disabled={!connected}>Spielen</Button>
          {resumable.map(game => <Button key={game.id} size="lg" variant="light" onClick={game.resume} disabled={!connected}>
            Spiel fortsetzen{resumable.length > 1 ? ' · ' + game.players : ''}
          </Button>)}
          <Button size="lg" variant="default" onClick={() => setSettingsOpen(true)}>Einstellungen</Button>
          <Button size="lg" variant="default" onClick={onOpenProfiles}>Spielerprofile</Button>
        </Stack>
      </Paper>
      {settingsOpen && <DartBrainSettings ipadCamera={ipadCamera} onClose={() => setSettingsOpen(false)} />}
    </Container>
  );
}
