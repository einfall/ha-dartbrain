import { useEffect, useState } from 'react';
import { Alert, Button, Container, Modal, Paper, Stack } from '@mantine/core';
import { DartBrainSettings } from '../components/dartbrain/DartBrainSettings';
import type { IpadCameraAction } from '../components/IpadCameraPanel';
import { PlayerProfiles } from '../components/profiles/PlayerProfiles';
import { savedLocalMatches, type SavedLocalMatch } from '../lib/ws';

interface HomePageProps {
  ipadCamera?: IpadCameraAction;
  onCreateLocalMatch: () => void;
  onResumeLocalMatch: (saved: SavedLocalMatch) => void;
  connected: boolean;
  notice?: string | null;
}

export function HomePage({ ipadCamera, onCreateLocalMatch, onResumeLocalMatch, connected, notice }: HomePageProps) {
  const [dialog, setDialog] = useState<'local' | 'settings' | 'profiles' | null>(null);
  const [, refresh] = useState(0);
  useEffect(() => {
    const onStorage = () => refresh(value => value + 1);
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  const resumable = savedLocalMatches();

  return (
    <Container size={520} py={{ base: 'xl', sm: '3.5rem' }}>
      <Paper withBorder p={{ base: 'md', sm: 'xl' }} bg="var(--dartbrain-surface)" radius="lg" shadow="sm">
        <Stack gap="sm" component="nav" aria-label="Hauptmenü">
          {notice && <Alert color="yellow" role="status">{notice}</Alert>}
          <Button size="xl" onClick={() => resumable.length ? setDialog('local') : onCreateLocalMatch()}
            disabled={!connected}>Local Match</Button>
          <Button size="lg" variant="default" onClick={() => setDialog('settings')}>Einstellungen</Button>
          <Button size="lg" variant="default" onClick={() => setDialog('profiles')}>Spielerprofile</Button>
        </Stack>
      </Paper>
      <Modal opened={dialog === 'local'} onClose={() => setDialog(null)} centered title="Local Match">
        <Stack gap="sm">
          {resumable.map(saved => (
            <Button key={saved.matchId} size="md" variant="light"
              onClick={() => { setDialog(null); onResumeLocalMatch(saved); }} disabled={!connected}>
              Lokale Partie fortsetzen · {saved.players}
            </Button>
          ))}
          <Button onClick={() => { setDialog(null); onCreateLocalMatch(); }} disabled={!connected}>Neue lokale Partie</Button>
        </Stack>
      </Modal>
      {dialog === 'profiles' && <PlayerProfiles onClose={() => setDialog(null)} />}
      {dialog === 'settings' && <DartBrainSettings ipadCamera={ipadCamera} onClose={() => setDialog(null)} />}
    </Container>
  );
}
