import { Button, Group, Modal, Stack, Table, Tabs, Text, VisuallyHidden } from '@mantine/core';
import { useState } from 'react';
import type { MatchState, PendingCheckout } from '../../shared/types';
import { recordDartHit, type HitStats } from '../../shared/profileHitStats';
import { liveX01Stats } from '../../shared/x01Stats';
import { ProfileHeatmap } from './profiles/ProfileOverview';
import { ProfileAvatar } from './profiles/AvatarPicker';
import './checkoutRound.css';

export function CheckoutRoundDialog({ match, checkout, pending, onNext, onEnd, onReview }: {
  match: MatchState; checkout: PendingCheckout; pending: boolean;
  onNext: () => void; onEnd: () => void; onReview: () => void;
}) {
  const winner = match.players.find(player => player.id === checkout.winnerId);
  const [selection, setSelection] = useState({ key: checkout.key, playerId: checkout.winnerId });
  const selected = selection.key === checkout.key && match.players.some(player => player.id === selection.playerId)
    ? selection.playerId : checkout.winnerId;
  // The pending checkout has not been committed yet. Include it once, only in this round.
  const round = { ...match, visits: [...match.visits, checkout.visit] };
  const player = match.players.find(player => player.id === selected);
  const stats: HitStats = { hits: {}, positions: [] };
  for (const visit of round.visits.filter(visit => visit.playerId === selected)) {
    for (const dart of visit.recordedDarts ?? visit.darts) {
      if (!visit.recordedDarts && !dart.id && dart.x === 0 && dart.y === 0 && dart.score.label === 'miss') continue;
      recordDartHit(dart, stats.hits, stats.positions);
    }
  }
  const winnerName = winner?.name ?? 'Der Spieler';
  return <Modal opened centered size="xl"
    title={<><VisuallyHidden>🏆 {winnerName} ist der Gewinner!</VisuallyHidden><span aria-hidden="true" className="checkout-round__winner" data-testid="checkout-round-winner">
      <span className="checkout-round__winner-avatar">
        <ProfileAvatar avatarId={winner?.avatarId} name={winnerName} size={56} />
        <span className="checkout-round__trophy" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
            <path d="M8 3h8v6a4 4 0 0 1-8 0V3ZM8 5H4v2a4 4 0 0 0 4 4m8-6h4v2a4 4 0 0 1-4 4M12 13v5m-4 3h8m-7-3h6v3" />
          </svg>
        </span>
      </span>
      <span className="checkout-round__winner-copy">
        <span className="checkout-round__winner-label">{checkout.matchFinished ? 'Matchsieg' : 'Rundensieg'} · Runde {checkout.leg}</span>
        <span className="checkout-round__winner-name">{winnerName} ist der Gewinner!</span>
      </span>
    </span></>}
    classNames={{ content: 'checkout-round', header: 'checkout-round__header', title: 'checkout-round__title', body: 'checkout-round__body' }}
    yOffset="clamp(.5rem, 3dvh, 1.5rem)"
    onClose={onReview} closeOnClickOutside={false} closeOnEscape={!pending} withCloseButton={!pending}>
    <Tabs value={selected} onChange={playerId => { if (playerId) setSelection({ key: checkout.key, playerId }); }}
      className="checkout-round__tabs">
      <Tabs.List className="checkout-round__players" aria-label="Spieler dieser Runde">
        {match.players.map(player => <Tabs.Tab key={player.id} value={player.id}
          className="checkout-round__player" leftSection={<ProfileAvatar avatarId={player.avatarId} name={player.name} size={36} />}>
          <Stack gap={2} align="flex-start">
            <Text component="span" fw={700}>{player.name}{player.id === checkout.winnerId ? ' 🏆' : ''}</Text>
            <Text component="span" size="xs" c="dimmed">{liveX01Stats(round, player.id).remaining} Restpunkte</Text>
          </Stack>
        </Tabs.Tab>)}
      </Tabs.List>
      <Tabs.Panel key={selected} value={selected} className="checkout-round__scroll" tabIndex={0}>
        <Stack component="section" aria-label={'Rundenstatistik von ' + player?.name}>
          <Text size="sm" c="dimmed"><VisuallyHidden>Runde {checkout.leg}. </VisuallyHidden>{checkout.matchFinished ? 'Die Partie ist entschieden.' : 'Weiter startet die nächste Runde.'}</Text>
          <ProfileHeatmap positions={stats.positions} />
          <Table aria-label={'Getroffene Felder von ' + player?.name}>
            <Table.Thead><Table.Tr><Table.Th>Feld</Table.Th><Table.Th>Treffer</Table.Th></Table.Tr></Table.Thead>
            <Table.Tbody>{Object.entries(stats.hits).sort(([a], [b]) => a.localeCompare(b, 'de', { numeric: true })).map(([field, count]) =>
              <Table.Tr key={field}><Table.Td>{field === 'miss' ? 'Miss' : field}</Table.Td><Table.Td>{count}</Table.Td></Table.Tr>)}</Table.Tbody>
          </Table>
        </Stack>
      </Tabs.Panel>
    </Tabs>
    <div className="checkout-round__footer">
      <Button variant="subtle" disabled={pending} onClick={onReview}>Treffer prüfen / korrigieren</Button>
      <Group grow wrap="nowrap" gap="xs">
        <Button variant="outline" color="red" disabled={pending} onClick={onEnd}>Spiel beenden</Button>
        <Button loading={pending} onClick={onNext}>{checkout.matchFinished ? 'Spiel abschließen' : 'Weiter'}</Button>
      </Group>
    </div>
  </Modal>;
}
