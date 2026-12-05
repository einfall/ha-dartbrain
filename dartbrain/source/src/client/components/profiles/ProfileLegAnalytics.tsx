import { useState } from 'react';
import { Group, NativeSelect, Paper, SegmentedControl, SimpleGrid, Stack, Table, Text, Title } from '@mantine/core';
import { SECTOR_ORDER } from '../../../shared/boardGeometry';
import type { ProfileLegStats, ProfileMatchResult } from '../../../shared/profiles';

const decimals = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 });
const display = (value: number | null) => value === null ? '–' : decimals.format(value);
const mean = (total: number, count: number) => count ? total / count : null;

function summarize(legs: readonly ProfileLegStats[]) {
  const visits = [0, 0, 0, 0];
  const hits: Record<string, number> = {};
  let points = 0, darts = 0, firstNinePoints = 0, firstNineDarts = 0, checkoutPoints = 0, checkouts = 0;
  for (const leg of legs) {
    points += leg.points;
    darts += leg.darts;
    firstNinePoints += leg.firstNinePoints;
    firstNineDarts += leg.firstNineDarts;
    if (leg.checkout !== null) { checkoutPoints += leg.checkout; checkouts++; }
    leg.visits.forEach((value, i) => { visits[i] += value; });
    for (const [field, count] of Object.entries(leg.hits)) hits[field] = (hits[field] ?? 0) + count;
  }
  return { ppd: mean(points, darts), firstNine: mean(firstNinePoints, firstNineDarts),
    checkout: mean(checkoutPoints, checkouts), checkouts, visits, hits };
}

function LegTrend({ legs }: { legs: ProfileLegStats[] }) {
  const values = legs.map(leg => 3 * leg.points / leg.darts);
  const maximum = Math.max(30, Math.ceil(Math.max(...values) / 30) * 30);
  const left = 35, right = 565, top = 14, bottom = 125;
  const points = values.map((value, i) => ({
    x: values.length === 1 ? (left + right) / 2 : left + (right - left) * i / (values.length - 1),
    y: bottom - (bottom - top) * value / maximum,
  }));
  const path = points.map(({ x, y }) => x + ',' + y).join(' ');
  return <svg className="profile-leg-trend" viewBox="0 0 580 145" width="100%" role="img"
    aria-label={'3-Dart-Average je Leg in zeitlicher Reihenfolge. Zuletzt ' + display(values.at(-1) ?? null) + '.'}>
    {[0, maximum / 2, maximum].map(value => {
      const y = bottom - (bottom - top) * value / maximum;
      return <g key={value}>
        <line x1={left} x2={right} y1={y} y2={y} stroke="var(--dartbrain-border)" />
        <text x={left - 7} y={y + 4} textAnchor="end" fill="currentColor" fontSize="12">{value}</text>
      </g>;
    })}
    {points.length > 1 && <polygon points={points[0].x + ',' + bottom + ' ' + path + ' ' + points.at(-1)!.x + ',' + bottom}
      fill="var(--dartbrain-accent)" opacity={0.14} />}
    <polyline points={path} fill="none" stroke="var(--dartbrain-accent)" strokeWidth="2.5" strokeLinejoin="round" />
    <circle cx={points.at(-1)!.x} cy={points.at(-1)!.y} r={4} fill="var(--dartbrain-accent)" />
    <text x={left} y="142" fill="currentColor" fontSize="11">Ältestes Leg</text>
    <text x={right} y="142" textAnchor="end" fill="currentColor" fontSize="11">Neuestes Leg</text>
  </svg>;
}

type Rings = 'all' | 'S' | 'D' | 'T';

function HitMap({ hits }: { hits: Record<string, number> }) {
  const [ring, setRing] = useState<Rings>('all');
  const total = Object.values(hits).reduce((sum, count) => sum + count, 0);
  const sectors = SECTOR_ORDER.map(number => ({
    number, count: ring === 'all' ? (hits['S' + number] ?? 0) + (hits['D' + number] ?? 0) + (hits['T' + number] ?? 0)
      : hits[ring + number] ?? 0,
  }));
  const peak = Math.max(1, ...sectors.map(sector => sector.count));
  const bull = (hits.SB ?? 0) + (hits.DB ?? 0);
  const p = (angle: number, radius: number) => [150 + radius * Math.sin(angle), 150 - radius * Math.cos(angle)];
  return <Stack gap="sm">
    <Group justify="space-between" align="end">
      <Text size="sm" c="dimmed">{total} protokollierte Darts · {hits.miss ?? 0} Fehlwürfe</Text>
      <NativeSelect label="Trefferring" value={ring} onChange={event => setRing(event.currentTarget.value as Rings)}
        data={[{ value: 'all', label: 'Gesamtes Feld' }, { value: 'S', label: 'Single' },
          { value: 'D', label: 'Double' }, { value: 'T', label: 'Triple' }]} />
    </Group>
    <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="md">
      <svg viewBox="0 0 300 300" width="100%" role="img" aria-label="Trefferverteilung über die Felder der Dartscheibe. Zahlen geben die Anzahl an.">
        <circle cx={150} cy={150} r={124} fill="var(--dartbrain-surface-raised)" />
        {sectors.map(({ number, count }, i) => {
          const angle = i * Math.PI / 10;
          const [sx, sy] = p(angle - Math.PI / 20, 98);
          const [ex, ey] = p(angle + Math.PI / 20, 98);
          const [x, y] = p(angle, 111);
          return <g key={number}>
            <path d={'M150,150 L' + sx + ',' + sy + ' A98,98 0 0 1 ' + ex + ',' + ey + ' Z'}
              fill={count ? 'var(--dartbrain-accent)' : 'var(--dartbrain-surface)'}
              fillOpacity={count ? 0.18 + 0.82 * count / peak : 1} stroke="var(--dartbrain-border)" strokeWidth={0.75}>
              <title>{number + ' · ' + count + ' Treffer'}</title>
            </path>
            <text x={x} y={y} textAnchor="middle" dominantBaseline="central" fill="currentColor" fontSize="13" fontWeight={650}>{number}</text>
          </g>;
        })}
        <circle cx={150} cy={150} r={21} fill="var(--dartbrain-surface)" stroke="var(--dartbrain-border-strong)" />
        <text x={150} y={151} dominantBaseline="central" textAnchor="middle" fill="currentColor" fontSize="13">{bull}</text>
      </svg>
      <Table aria-label="Häufigste Trefferfelder">
        <Table.Thead><Table.Tr><Table.Th>Feld</Table.Th><Table.Th ta="right">Treffer</Table.Th><Table.Th ta="right">Anteil</Table.Th></Table.Tr></Table.Thead>
        <Table.Tbody>
          {[...sectors].sort((a, b) => b.count - a.count).filter(sector => sector.count > 0).slice(0, 5).map(sector =>
            <Table.Tr key={sector.number}><Table.Th>{sector.number}</Table.Th><Table.Td ta="right">{sector.count}</Table.Td>
              <Table.Td ta="right">{display(mean(sector.count * 100, total))} %</Table.Td></Table.Tr>)}
          <Table.Tr><Table.Th>Bull gesamt</Table.Th><Table.Td ta="right">{bull}</Table.Td>
            <Table.Td ta="right">{display(mean(bull * 100, total))}{total > 0 ? ' %' : ''}</Table.Td></Table.Tr>
        </Table.Tbody>
      </Table>
    </SimpleGrid>
  </Stack>;
}

export function ProfileLegAnalytics({ matches, anchorId }: { matches: ProfileMatchResult[]; anchorId: string }) {
  const [period, setPeriod] = useState('10');
  const [tab, setTab] = useState('form');
  const legs = matches.flatMap(match => [...(match.legStats ?? [])].reverse()).filter(leg => leg.darts > 0);
  if (!legs.length) return null;
  const limit = Number(period);
  const recent = legs.slice(0, limit);
  const previous = legs.slice(limit, limit * 2);
  const stats = summarize(recent), prior = summarize(previous);
  const metrics = [
    { name: '3-Dart-Average', current: stats.ppd === null ? null : stats.ppd * 3, previous: prior.ppd === null ? null : prior.ppd * 3 },
    { name: 'Punkte pro Dart', current: stats.ppd, previous: prior.ppd },
    { name: 'First 9 PPD', current: stats.firstNine, previous: prior.firstNine },
    { name: 'Ø Checkout-Punkte', current: stats.checkout, previous: prior.checkout },
  ];
  return <Stack gap="sm" component="section" aria-label="X01 nach Legs" id={anchorId} tabIndex={-1}
    className="profile-statistics__anchor">
    <Group justify="space-between" align="end" gap="xs">
      <Title order={4}>X01 nach Legs</Title>
      <NativeSelect label="Zeitraum" value={period} onChange={event => setPeriod(event.currentTarget.value)}
        data={[10, 100, 500, 1000].map(count => ({ value: String(count), label: 'Letzte ' + count + ' Legs' }))} />
    </Group>
    <SegmentedControl aria-label="Statistikansicht" value={tab} onChange={setTab} fullWidth
      data={[{ value: 'form', label: 'Form & Aufnahmen' }, { value: 'hits', label: 'Trefferbild' }]} />
    <Paper withBorder p={{ base: 'sm', sm: 'md' }} bg="var(--dartbrain-surface)">
      {tab === 'hits' ? <HitMap hits={stats.hits} /> : <Stack gap="sm">
        <Text fw={650}>3-Dart-Average der letzten {Math.min(recent.length, 100)} Legs</Text>
        <LegTrend legs={recent.slice(0, 100).reverse()} />
        <Table aria-label="Formvergleich nach Legs">
          <Table.Thead><Table.Tr><Table.Th>Kennzahl</Table.Th><Table.Th ta="right">Letzte {recent.length}</Table.Th>
            <Table.Th ta="right">{previous.length ? 'Davor ' + previous.length : 'Davor'}</Table.Th></Table.Tr></Table.Thead>
          <Table.Tbody>{metrics.map(metric => <Table.Tr key={metric.name}>
            <Table.Th>{metric.name}</Table.Th><Table.Td ta="right" fw={700}>{display(metric.current)}</Table.Td>
            <Table.Td ta="right" c="dimmed">{display(metric.previous)}</Table.Td>
          </Table.Tr>)}</Table.Tbody>
        </Table>
        <SimpleGrid cols={2} spacing="xs">{['60–99', '100–139', '140–179', '180'].map((label, i) =>
          <Paper withBorder p="xs" key={label} bg="var(--dartbrain-surface-header)">
            <Text size="xs" c="dimmed">{label} Punkte</Text>
            <Text fw={700}>{stats.visits[i]} Aufnahmen</Text>
            <Text size="xs" c="dimmed">{display(stats.visits[i] / recent.length)} pro Leg</Text>
          </Paper>)}</SimpleGrid>
      </Stack>}
    </Paper>
  </Stack>;
}
