import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, Badge, Button, Group, NativeSelect, Paper, SegmentedControl, SimpleGrid, Stack, Table, Tabs, Text, Title } from '@mantine/core';
import type { Standings } from '../../../shared/matchFormat';
import { textOf, type MatchState, type ModeView } from '../../../shared/types';
import { liveX01Stats } from '../../../shared/x01Stats';
import { liveHitStats } from '../../../shared/profileHitStats';
import { profilePeriods, type ProfilePeriod } from '../../../shared/profilePeriods';
import { mostRecentProfileGame, setsWon, summarizeOpponents, type LocalProfile, type ProfileHistory, type ProfileMatchResult } from '../../../shared/profiles';
import { ProfileAvatar } from './AvatarPicker';
import { LastPlayed } from './LastPlayed';
import { ProfileFormCurve } from './ProfileFormCurve';
import { ProfileLegAnalytics } from './ProfileLegAnalytics';
import { ProfileHitCharts, ProfileOverview } from './ProfileOverview';
import { StatisticsPageHeader } from './StatisticsPageHeader';
import { useProfileResource } from './profileApi';

const number = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const date = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });

function average(points: number, darts: number, multiplier: number) {
  return darts ? number.format(points * multiplier / darts) : '–';
}

function formatOf(match: ProfileMatchResult) {
  return match.startScore === null ? match.mode : String(match.startScore);
}

function Stat({ label, value, id }: { label: string; value: string | number; id?: string }) {
  return <Paper p="xs" withBorder bg="var(--dartbrain-surface-header)">
    <Text component="dt" c="dimmed" size="sm">{label}</Text>
    <Text component="dd" m={0} fw={750} size="xl" style={{ fontVariantNumeric: 'tabular-nums' }} data-testid={id}>{value}</Text>
  </Paper>;
}

interface LiveProfile {
  match: MatchState;
  playerId: string;
  view: ModeView;
  standings: Standings;
}

export function ProfileStatistics({ profile, onBack, live, pageHeading, showIdentity = true }: {
  profile: LocalProfile; onBack?: () => void; live?: LiveProfile; pageHeading?: ReactNode; showIdentity?: boolean;
}) {
  const revision = live?.match;
  const { result, retry } = useProfileResource<ProfileHistory>(profile.id, revision);
  const current = 'data' in result ? result.data.profile : profile;
  const archiveStatus = result.loading ? <Text role="status">Statistik wird geladen …</Text> : 'error' in result ? (
    <Alert color="red" role="alert">{result.error} <Button variant="subtle" size="xs" onClick={retry}>Erneut versuchen</Button></Alert>
  ) : null;
  const identity = showIdentity && <Group wrap="nowrap" gap="sm" className="profile-statistics__identity">
    {!live && onBack && <Button variant="subtle" size="compact-sm" aria-label="Zurück" onClick={onBack}>←</Button>}
    <ProfileAvatar avatarId={current.avatarId} name={current.name} size="var(--profile-detail-avatar, 48px)" />
    <div>
      <Title order={3} style={{ overflowWrap: 'anywhere' }}>{current.name}</Title>
      <Text c="dimmed" size="xs">Spielerstatistik</Text>
      <LastPlayed lastPlayedAt={'data' in result ? mostRecentProfileGame(result.data.matches) : current.lastPlayedAt} />
    </div>
  </Group>;
  return (
    <Stack className="profile-statistics">
      {pageHeading ? <StatisticsPageHeader>{pageHeading}{identity}</StatisticsPageHeader> : identity}
      <StatisticsTabs profile={current} matches={'data' in result ? result.data.matches : []} live={live} archiveStatus={archiveStatus} />
      {live && onBack && <Button variant="default" onClick={onBack} style={{ alignSelf: 'flex-start' }}>Schließen</Button>}
    </Stack>
  );
}

function LiveStats({ match, playerId, view, standings }: LiveProfile) {
  const playing = match.status === 'in_progress';
  const x01 = match.settings.mode === 'x01' ? liveX01Stats(match, playerId, view.openScoring) : undefined;
  const legsWon = match.legs.filter(leg => leg.winnerId === playerId).length;
  return (
    <Stack gap="xs">
      {!playing && <Title order={4}>Beendetes Spiel</Title>}
      <SimpleGrid component="dl" m={0} cols={{ base: 2, xs: 3 }}>
        {playing && (x01
          ? <Stat label="Restpunkte" value={x01.remaining} id="live-profile-remaining" />
          : <Stat label="Spielstand" value={textOf(view.playerScores[playerId] ?? '') || '–'} />)}
        {x01 && <>
          <Stat label="3-Dart-Average" value={average(x01.points, x01.darts, 3)} id="live-profile-average" />
          <Stat label="Gewertete Darts" value={x01.darts} id="live-profile-darts" />
        </>}
        <Stat label="Gewonnene Legs" value={legsWon} />
        {match.settings.setsToWinMatch > 1 && <Stat label="Gewonnene Sets" value={standings.setWins[playerId] ?? 0} />}
      </SimpleGrid>
      <ProfileHitCharts {...liveHitStats(match, playerId)} live />
    </Stack>
  );
}

function OpponentResults({ matches, profileId }: { matches: ProfileMatchResult[]; profileId: string }) {
  const opponents = summarizeOpponents(matches, profileId);
  if (!opponents.length) return null;
  const thirdPartyWins = opponents.some(opponent => opponent.neitherWon);
  return (
    <Stack gap="xs">
      <Title order={4}>Direktvergleich</Title>
      <Table.ScrollContainer minWidth={thirdPartyWins ? 520 : 360}>
        <Table>
          <Table.Thead><Table.Tr>
            <Table.Th>Gegen</Table.Th><Table.Th>Spiele</Table.Th><Table.Th>Siege</Table.Th><Table.Th>Niederlagen</Table.Th>
            {thirdPartyWins && <Table.Th>Sieg Dritter</Table.Th>}
            <Table.Th>Sätze</Table.Th>
          </Table.Tr></Table.Thead>
          <Table.Tbody>{opponents.map(opponent => (
            <Table.Tr key={opponent.id}>
              <Table.Td><Group wrap="nowrap" gap="xs">
                <ProfileAvatar name={opponent.name} avatarId={opponent.avatarId} size={28} />
                <Text size="sm">{opponent.name}</Text>
              </Group></Table.Td>
              <Table.Td>{opponent.meetings}</Table.Td>
              <Table.Td>{opponent.wins}</Table.Td><Table.Td>{opponent.losses}</Table.Td>
              {thirdPartyWins && <Table.Td>{opponent.neitherWon}</Table.Td>}
              <Table.Td title={opponent.sets?.meetings !== opponent.meetings ? 'Zu mindestens einer Partie fehlt der Satzstand.' : undefined}>{opponent.sets?.meetings === opponent.meetings
                ? opponent.sets.own + ':' + opponent.sets.opponent : '–'}</Table.Td>
            </Table.Tr>
          ))}</Table.Tbody>
        </Table>
      </Table.ScrollContainer>
    </Stack>
  );
}

function ArchivedScore({ match, profile }: { match: ProfileMatchResult; profile: LocalProfile }) {
  const result = match.setResult;
  if (!result) return <Text size="xs" c="dimmed">Satzstand nicht aufgezeichnet · {match.legsWon}/{match.legs} Legs gewonnen</Text>;
  const names = new Map([profile, ...(match.opponents ?? [])].map(p => [p.id, p.name]));
  const players = result.players.map((seat, index) => ({
    name: seat.guestName ?? names.get(seat.profileId) ?? 'Ohne Profil',
    index, own: seat.profileId === profile.id, legs: seat.legsBySet,
    sets: setsWon(seat.legsBySet, result.legsToWinSet),
  })).sort((a, b) => Number(b.own) - Number(a.own));
  return <details>
    <summary style={{ cursor: 'pointer' }}>Sätze {players.map(p => p.sets).join(':')}</summary>
    <Text size="sm">{result.setsToWinMatch} {result.setsToWinMatch === 1 ? 'Gewinnsatz' : 'Gewinnsätze'}
      {' · '}{result.legsToWinSet} {result.legsToWinSet === 1 ? 'Gewinnleg' : 'Gewinnlegs'} je Satz</Text>
    {players.every(p => p.sets < result.setsToWinMatch) && <Text size="sm">{match.completed === false ? 'Ohne reguläres Matchergebnis' : 'Partie vorzeitig entschieden'}</Text>}
    <Table fz="sm" aria-label="Legs je Satz">
      <Table.Thead><Table.Tr><Table.Th>Satz</Table.Th>
        {players.map(p => <Table.Th key={p.index}>{p.name}</Table.Th>)}
      </Table.Tr></Table.Thead>
      <Table.Tbody>{players[0]?.legs.map((_, i) => <Table.Tr key={i}><Table.Th>Satz {i + 1}</Table.Th>
        {players.map(p => <Table.Td key={p.index}>{p.legs[i]}</Table.Td>)}
      </Table.Tr>)}</Table.Tbody>
    </Table>
  </details>;
}

function LastGameLegs({ match }: { match: ProfileMatchResult }) {
  const finished = match.legStats ?? [];
  const open = match.openLegStats;
  if (!finished.length && !open) return null;
  const rows = finished.map((stats, index) => ({ number: index + 1, stats, open: false }));
  if (open) rows.push({ number: match.legs + 1, stats: open, open: true });
  return <Paper withBorder p="sm" component="section" aria-label="Legs im letzten Spiel">
    <Title order={4} mb="xs">Legs im letzten Spiel</Title>
    <Table>
      <Table.Thead><Table.Tr><Table.Th>Leg</Table.Th><Table.Th ta="right">Punkte</Table.Th>
        <Table.Th ta="right">Darts</Table.Th><Table.Th ta="right">3-Dart-Average</Table.Th></Table.Tr></Table.Thead>
      <Table.Tbody>{rows.map(leg => <Table.Tr key={leg.number}>
        <Table.Th scope="row">{leg.number}{leg.open && ' · Unvollständig'}</Table.Th>
        <Table.Td ta="right">{leg.stats.points}</Table.Td><Table.Td ta="right">{leg.stats.darts}</Table.Td>
        <Table.Td ta="right">{average(leg.stats.points, leg.stats.darts, 3)}</Table.Td>
      </Table.Tr>)}</Table.Tbody>
    </Table>
  </Paper>;
}

function StatisticsTabs({ matches, profile, live, archiveStatus }: {
  matches: ProfileMatchResult[]; profile: LocalProfile; live?: LiveProfile; archiveStatus: ReactNode;
}) {
  const [filter, setFilter] = useState('all');
  const [limit, setLimit] = useState(10);
  const [view, setView] = useState<string | null>(live ? 'current' : 'overview');
  const [period, setPeriod] = useState<ProfilePeriod>('all');
  const [scrollRequest, setScrollRequest] = useState<{ target?: string } | null>(null);
  const navigationRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const slug = useId();
  const anchors = {
    heatmap: slug + '-heatmap',
    distribution: slug + '-distribution',
    legs: slug + '-legs',
  };
  const inDialog = Boolean(live);
  const formats = Array.from(new Set(['301', '501', ...matches.map(formatOf)])).sort((a, b) => a.localeCompare(b, 'de', { numeric: true }));
  const byFormat = filter === 'all' ? matches : matches.filter(match => formatOf(match) === filter);
  const { current: filtered, previous } = profilePeriods(byFormat, period);
  const last = period === 'last' ? filtered[0] : undefined;
  const hasX01 = filtered.some((match) => match.startScore !== null);
  const hasLegStats = filtered.some(match => match.legStats?.some(leg => leg.darts > 0));
  const jumps = [
    { label: 'Treffer-Heatmap', target: anchors.heatmap },
    { label: 'Trefferverteilung', target: anchors.distribution },
    ...(hasLegStats ? [{ label: 'X01 nach Legs', target: anchors.legs }] : []),
  ];

  useLayoutEffect(() => {
    const navigation = navigationRef.current;
    const content = contentRef.current;
    if (!scrollRequest || !navigation || !content) return;
    content.style.setProperty('--profile-statistics-navigation-height', `${navigation.offsetHeight}px`);
    if (scrollRequest.target) {
      const target = document.getElementById(scrollRequest.target);
      if (!target || !content.contains(target)) return;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' });
    } else if (inDialog) {
      content.scrollTop = 0;
    } else if (content.getBoundingClientRect().top < navigation.getBoundingClientRect().bottom) {
      content.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' });
    }
  }, [scrollRequest, inDialog]);

  return (
    <Tabs className="profile-statistics__sections" value={view} variant="pills" radius="md"
      onChange={next => { setView(next); setScrollRequest({}); }}>
      <div ref={navigationRef} className="profile-statistics__navigation">
        <Tabs.List className="profile-statistics__tabs" aria-label="Spielerstatistik-Ansicht">
          {live && <Tabs.Tab value="current">Aktuelles Spiel</Tabs.Tab>}
          <Tabs.Tab value="overview" onClick={() => { if (view === 'overview') setScrollRequest({}); }}>Übersicht</Tabs.Tab>
          <Tabs.Tab value="history">Matchverlauf</Tabs.Tab>
        </Tabs.List>
        {!archiveStatus && <nav className="profile-statistics__jumps" aria-label="In dieser Statistik">
          {jumps.map(({ label, target }) => <a key={target} href={`#${target}`} onClick={event => {
            event.preventDefault();
            setView('overview');
            setScrollRequest({ target });
          }}>{label}</a>)}
        </nav>}
      </div>
      <div ref={contentRef} className="profile-statistics__content" key={view}>
        {view !== 'current' && !archiveStatus && <Group justify="center" gap="xs" mt="md">
          <SegmentedControl<ProfilePeriod> aria-label="Statistikzeitraum" value={period} onChange={value => { setPeriod(value); setLimit(10); }}
            data={[{ value: 'all', label: 'Gesamt' }, { value: '30', label: 'Letzte 30 Tage' }, { value: 'last', label: 'Letztes Spiel' }]} />
          <NativeSelect aria-label="Spielvariante" value={filter}
            data={[{ value: 'all', label: 'Alle Spiele' }, ...formats.map(value => ({ value, label: value }))]}
            onChange={event => { setFilter(event.currentTarget.value); setLimit(10); }} />
        </Group>}
        {view !== 'current' && !archiveStatus && period === 'last' && <Text c="dimmed" size="sm" ta="center" mt="xs">
          {last ? `Letztes Spiel · ${date.format(last.finishedAt)} · ${formatOf(last)}${last.completed === false ? ' · Ohne Matchwertung' : ''}`
            : 'Noch kein gespeichertes Spiel für diese Auswahl.'}
        </Text>}
        {live && <Tabs.Panel value="current" pt="md">{view === 'current' && <LiveStats {...live} />}</Tabs.Panel>}
        <Tabs.Panel value="overview" pt="md">{view === 'overview' && (archiveStatus ?? <Stack>
          <ProfileOverview profile={profile} matches={filtered} previous={previous} anchors={anchors} />
          {last && <LastGameLegs match={last} />}
          {filtered.some(match => match.completed === false) && <Text size="sm" c="dimmed">Gewertete Aufnahmen zählen bereits. Matchsiege und Niederlagen zählen erst nach einem regulär entschiedenen Match.</Text>}
          {hasLegStats
            ? <ProfileLegAnalytics matches={filtered} anchorId={anchors.legs} />
            : (filter === 'all' || hasX01 || filter === '301' || filter === '501') &&
              <ProfileFormCurve matches={filtered} format={filter === 'all' ? 'x01 gesamt' : filter} />}
          <OpponentResults matches={filtered} profileId={profile.id} />
        </Stack>)}</Tabs.Panel>
        <Tabs.Panel value="history" pt="md">{view === 'history' && (archiveStatus ?? <Stack gap="xs">
          {!filtered.length && <Text c="dimmed" size="sm">Noch keine gewerteten Aufnahmen für diese Auswahl.</Text>}
          {filtered.slice(0, limit).map(match => {
            const names = (match.opponents ?? []).map(opponent => opponent.name).join(', ');
            const format = match.setResult;
            return <Paper key={match.matchId} component="article" className="profile-history__entry" withBorder p="sm" radius="md">
              <Group justify="space-between" align="start">
                <Text fw={700}>{names ? `${profile.name} gegen ${names}` : profile.name}</Text>
                <Badge variant="light" color={match.completed === false ? 'gray' : match.won ? 'green' : 'gray'}>{match.completed === false ? 'Ohne Matchwertung' : match.won ? 'Gewonnen' : 'Verloren'}</Badge>
              </Group>
              <Text size="sm" c="dimmed">{date.format(match.finishedAt)} · {formatOf(match)}
                {format ? ` · ${format.legsToWinSet} Legs zum Satz · ${format.setsToWinMatch} Sätze zum Match` : ''}</Text>
              <Group justify="space-between" gap="xs" mt={4}>
                <ArchivedScore match={match} profile={profile} />
                <Text size="xs" c="dimmed">3-Dart-Average {average(match.points, match.darts, 3)}</Text>
              </Group>
            </Paper>;
          })}
          {filtered.length > limit && <Button variant="subtle" onClick={() => setLimit(limit + 10)}>Weitere Spiele anzeigen</Button>}
        </Stack>)}</Tabs.Panel>
      </div>
    </Tabs>
  );
}
