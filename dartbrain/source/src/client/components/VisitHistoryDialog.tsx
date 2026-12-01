import { useState } from 'react';
import { Box, Group, Modal, NativeSelect, Stack, Text, UnstyledButton } from '@mantine/core';
import type { MatchState, Visit } from '../../shared/types';
import { visitPoints } from '../../shared/x01Stats';
import { ProfileAvatar } from './profiles/AvatarPicker';

export interface VisitHistoryEntry {
  key: string;
  leg: number;
  index: number;
  visit: Visit;
}

export function VisitHistoryDialog({ match, entries, onSelect, onClose }: {
  match: MatchState; entries: VisitHistoryEntry[]; onSelect: (entry: VisitHistoryEntry) => void; onClose: () => void;
}) {
  const [leg, setLeg] = useState(match.legs.length);
  const visits = entries.filter(entry => entry.leg === leg);
  return (
    <Modal opened title="Aufnahmeverlauf" centered size="lg" yOffset="3dvh" onClose={onClose}
      closeButtonProps={{ 'aria-label': 'Verlauf schließen' }}>
      <Stack gap="sm">
        {match.legs.length > 0 && <NativeSelect label="Leg" value={String(leg)} onChange={event => setLeg(Number(event.currentTarget.value))}
          data={Array.from({ length: match.legs.length + 1 }, (_, index) => ({
            value: String(index), label: `Leg ${index + 1}${index === match.legs.length ? ' · gerade aktiv' : ''}`,
          }))} />}
        {visits.length === 0 && <Text size="sm" c="dimmed">In diesem Leg gibt es noch keine abgeschlossenen Aufnahmen.</Text>}
        {visits.map(entry => {
          const player = match.players.find(candidate => candidate.id === entry.visit.playerId);
          const darts = entry.visit.recordedDarts ?? entry.visit.darts;
          const round = Math.floor(entry.index / match.players.length) + 1;
          return (
            <Box key={entry.key}>
              {entry.index % match.players.length === 0 && <Text size="xs" fw={700} c="dimmed" mb={6}>Runde {round}</Text>}
              <UnstyledButton className="match-visit-history__entry" onClick={() => onSelect(entry)}
                aria-label={`Aufnahme ${entry.index + 1} von ${player?.name ?? 'Spieler'} öffnen`}>
                <ProfileAvatar avatarId={player?.avatarId} name={player?.name ?? 'Spieler'} size={34} />
                <Stack gap={2} style={{ minWidth: 0 }}>
                  <Text fw={700} truncate>{player?.name ?? 'Spieler'}</Text>
                  <Group gap={8} wrap="wrap">
                    {Array.from({ length: 3 }, (_, slot) => (
                      <Text key={slot} size="xs" c="dimmed">{darts[slot]?.score.label === 'miss' ? '0' : darts[slot]?.score.label ?? '—'}</Text>
                    ))}
                  </Group>
                </Stack>
                <Text fw={700}>{visitPoints(entry.visit)}</Text>
                <span aria-hidden="true">›</span>
              </UnstyledButton>
            </Box>
          );
        })}
      </Stack>
    </Modal>
  );
}
