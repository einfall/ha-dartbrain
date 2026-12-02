import { Button, Group, Modal, Stack, Table, Text } from '@mantine/core';
import type { MatchState, PendingCheckout } from '../../shared/types';
import { recordDartHit, type HitStats } from '../../shared/profileHitStats';
import { ProfileHitCharts } from './profiles/ProfileOverview';

export function CheckoutRoundDialog({ match, checkout, pending, onNext, onEnd, onReview }: {
  match: MatchState; checkout: PendingCheckout; pending: boolean;
  onNext: () => void; onEnd: () => void; onReview: () => void;
}) {
  const winner = match.players.find(player => player.id === checkout.winnerId);
  return <Modal opened centered size="xl" title={`Die Runde hat ${winner?.name ?? 'der Spieler'} gewonnen!`}
    onClose={onReview} closeOnClickOutside={false} closeOnEscape={!pending} withCloseButton={!pending}>
    <Stack>
      <Text fw={700}>Runde {checkout.leg}{checkout.matchFinished ? ' · Die Partie ist entschieden.' : ''}</Text>
      <Text size="sm" c="dimmed">Treffer dieser Runde. Die nächste Runde startet erst mit deiner Bestätigung.</Text>
      {match.players.map(player => {
        const stats: HitStats = { hits: {}, positions: [] };
        const visits = [...match.visits, checkout.visit].filter(visit => visit.playerId === player.id);
        for (const visit of visits) for (const dart of visit.recordedDarts ?? visit.darts) {
          if (!visit.recordedDarts && !dart.id && dart.x === 0 && dart.y === 0 && dart.score.label === 'miss') continue;
          recordDartHit(dart, stats.hits, stats.positions);
        }
        return <Stack key={player.id} gap="xs" component="section" aria-label={'Rundenstatistik von ' + player.name}>
          <Text fw={700}>{player.name}{player.id === checkout.winnerId ? ' · Rundensieg' : ''}</Text>
          <ProfileHitCharts {...stats} live />
          <Table.ScrollContainer minWidth={260}>
            <Table aria-label={'Getroffene Felder von ' + player.name}>
              <Table.Thead><Table.Tr><Table.Th>Feld</Table.Th><Table.Th>Treffer</Table.Th></Table.Tr></Table.Thead>
              <Table.Tbody>{Object.entries(stats.hits).sort(([a], [b]) => a.localeCompare(b, 'de', { numeric: true })).map(([field, count]) =>
                <Table.Tr key={field}><Table.Td>{field === 'miss' ? 'Miss' : field}</Table.Td><Table.Td>{count}</Table.Td></Table.Tr>)}</Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Stack>;
      })}
      <Group justify="space-between">
        <Button variant="subtle" disabled={pending} onClick={onReview}>Treffer prüfen / korrigieren</Button>
        <Group>
          <Button variant="outline" color="red" disabled={pending} onClick={onEnd}>Spiel beenden</Button>
          <Button loading={pending} onClick={onNext}>{checkout.matchFinished ? 'Spiel abschließen' : 'Nächste Runde starten'}</Button>
        </Group>
      </Group>
    </Stack>
  </Modal>;
}
