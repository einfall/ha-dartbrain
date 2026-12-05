import { NativeSelect, Stack, Table, Text } from '@mantine/core';
import { useState } from 'react';
import { SECTOR_ORDER } from '../../../shared/boardGeometry';
import type { HitStats } from '../../../shared/profileHitStats';

type Ring = 'all' | 'S' | 'D' | 'T';

const rings = [
  { value: 'all', label: 'Alle Ringe' }, { value: 'S', label: 'Single' },
  { value: 'D', label: 'Double' }, { value: 'T', label: 'Triple' },
];
const countFormat = new Intl.NumberFormat('de-DE');
const shareFormat = new Intl.NumberFormat('de-DE', { style: 'percent', maximumFractionDigits: 1 });
const center = 178;
const pointAt = (angle: number, radius: number) => [center + radius * Math.sin(angle), center - radius * Math.cos(angle)];

function share(count: number, total: number) {
  if (!total) return '–';
  return count > 0 && count / total < 0.001 ? '<' + shareFormat.format(0.001) : shareFormat.format(count / total);
}

export function ProfileHitDistribution({ hits }: Pick<HitStats, 'hits'>) {
  const [ring, setRing] = useState<Ring>('all');
  const sectors = SECTOR_ORDER.map(number => {
    const all = (hits['S' + number] ?? 0) + (hits['D' + number] ?? 0) + (hits['T' + number] ?? 0);
    return { number, all, count: ring === 'all' ? all : hits[ring + number] ?? 0 };
  });
  const outerBull = hits.SB ?? 0;
  const innerBull = hits.DB ?? 0;
  const misses = hits.miss ?? 0;
  const bullByRing: Record<Ring, number> = { all: outerBull + innerBull, S: outerBull, D: innerBull, T: 0 };
  const bull = bullByRing[ring];
  const total = sectors.reduce((sum, sector) => sum + sector.all, outerBull + innerBull);
  const peak = Math.max(1, ...sectors.map(sector => sector.all));

  return <Stack gap="sm" align="center">
    <NativeSelect className="profile-hit-distribution__ring" label="Trefferring" data={rings}
      value={ring} onChange={event => setRing(event.currentTarget.value as Ring)} />
    <svg className="profile-hit-distribution__board" viewBox="0 0 356 356" role="img" aria-label="Trefferverteilung nach Zahl">
      <circle cx={center} cy={center} r={128} className="profile-hit-distribution__face" />
      {[24, 55, 66, 94, 103].map(radius => <circle key={radius} cx={center} cy={center} r={radius}
        fill="none" stroke="var(--dartbrain-border-strong)" strokeWidth={0.75} />)}
      {sectors.map(({ number }, index) => {
        const angle = index * Math.PI / 10 + Math.PI / 20;
        const [innerX, innerY] = pointAt(angle, 24);
        const [outerX, outerY] = pointAt(angle, 128);
        return <line key={number} x1={innerX} y1={innerY} x2={outerX} y2={outerY} stroke="var(--dartbrain-border)" />;
      })}
      <polygon points={sectors.map(({ count }, index) => pointAt(index * Math.PI / 10, count * 103 / peak).join(',')).join(' ')}
        fill="var(--dartbrain-accent)" fillOpacity={0.17} stroke="var(--dartbrain-accent)" strokeWidth={1.75} strokeLinejoin="round">
        <title>{sectors.map(({ number, count }) => number + ': ' + count).join(' · ')}</title>
      </polygon>
      {sectors.map(({ number, count }, index) => {
        const angle = index * Math.PI / 10;
        const [x, y] = pointAt(angle, 116);
        const [badgeX, badgeY] = pointAt(angle, 152);
        return <g key={number}>
          <title>{number}: {countFormat.format(count)} von {countFormat.format(total)} gespeicherten Treffern ({share(count, total)})</title>
          <text x={x} y={y} className="profile-hit-distribution__number" textAnchor="middle" dominantBaseline="central">{number}</text>
          <g className="profile-hit-distribution__badge" data-hit={count > 0}>
            <rect x={badgeX - 22} y={badgeY - 11} width={44} height={22} rx={8} />
            <text x={badgeX} y={badgeY} textAnchor="middle" dominantBaseline="central">{share(count, total)}</text>
          </g>
        </g>;
      })}
      <g className="profile-hit-distribution__badge" data-hit={bull > 0}>
        <rect x={center - 26} y={center - 19} width={52} height={38} rx={9} />
        <text x={center} y={center - 7} textAnchor="middle" dominantBaseline="central">Bull</text>
        <text x={center} y={center + 8} textAnchor="middle" dominantBaseline="central">{ring === 'T' ? '–' : share(bull, total)}</text>
      </g>
    </svg>
    <Text size="sm" ta="center">{total
      ? <>Je Feld der Anteil an <strong>{countFormat.format(total)}</strong> gespeicherten Treffern auf der Scheibe.</>
      : 'Keine gespeicherten Treffer auf der Scheibe.'}
      {misses > 0 && <Text component="span" size="xs" c="dimmed" display="block">
        {countFormat.format(misses)} {misses === 1 ? 'Fehlwurf-Eintrag' : 'Fehlwurf-Einträge'}
      </Text>}
    </Text>
    {total > 0 &&
      <details className="profile-hit-distribution__details">
        <summary>Treffer je Feld</summary>
        <Table aria-label="Trefferanteile je Feld" fz="sm">
          <Table.Thead>
            <Table.Tr><Table.Th>Feld</Table.Th><Table.Th ta="right">Treffer</Table.Th><Table.Th ta="right">Anteil</Table.Th></Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {[...sectors].sort((a, b) => b.count - a.count || b.number - a.number).map(({ number, count }) =>
              <Table.Tr key={number}><Table.Th scope="row">{number}</Table.Th>
                <Table.Td ta="right">{countFormat.format(count)}</Table.Td><Table.Td ta="right">{share(count, total)}</Table.Td></Table.Tr>)}
            {ring !== 'T' && <Table.Tr><Table.Th scope="row">Bull</Table.Th>
              <Table.Td ta="right">{countFormat.format(bull)}</Table.Td><Table.Td ta="right">{share(bull, total)}</Table.Td></Table.Tr>}
            {ring === 'all' && ([['Single Bull (25)', outerBull], ['Bullseye (50)', innerBull]] as const).map(([label, count]) =>
              <Table.Tr key={label}><Table.Th scope="row" pl="md">{label}</Table.Th>
                <Table.Td ta="right">{countFormat.format(count)}</Table.Td>
                <Table.Td ta="right">{share(count, total)}</Table.Td></Table.Tr>)}
          </Table.Tbody>
        </Table>
      </details>
    }
  </Stack>;
}
