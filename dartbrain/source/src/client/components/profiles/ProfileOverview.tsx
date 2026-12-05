import { Box, Paper, Progress, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import type { ReactNode } from 'react';
import { BOARD_MAX, NORMALIZED_RADII, SECTOR_ORDER } from '../../../shared/boardGeometry';
import type { HitStats } from '../../../shared/profileHitStats';
import { setsWon, summarizeProfile, type LocalProfile, type ProfileMatchResult } from '../../../shared/profiles';
import { ProfileHitDistribution } from './ProfileHitDistribution';
import './profileViews.css';

const decimal = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const signedDecimal = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: 'exceptZero' });
const mean = (points: number, darts: number) => darts ? decimal.format(3 * points / darts) : '–';
const percent = (part: number, total: number) => total ? decimal.format(100 * part / total) + ' %' : '–';

function collect(matches: ProfileMatchResult[]) {
  const legs = matches.flatMap(match => [...(match.legStats ?? []), ...(match.openLegStats ? [match.openLegStats] : [])]);
  const recent = legs.flatMap(leg => leg.detail ? [leg.detail] : []);
  const positions = recent.flatMap(detail => detail.positions);
  const hits: Record<string, number> = {};
  const visits = [0, 0, 0, 0, 0, 0];
  let firstNinePoints = 0, firstNineDarts = 0, busts = 0, checkoutVisits = 0, checkouts = 0;
  for (const leg of legs) {
    firstNinePoints += leg.firstNinePoints;
    firstNineDarts += leg.firstNineDarts;
    leg.visits.forEach((value, i) => { visits[i + 2] += value; });
    for (const [field, count] of Object.entries(leg.hits)) hits[field] = (hits[field] ?? 0) + count;
    if (leg.detail) {
      leg.detail.lowVisits.forEach((value, i) => { visits[i] += value; });
      busts += leg.detail.busts;
      checkoutVisits += leg.detail.checkoutVisits;
      if (leg.checkout !== null) checkouts++;
    }
  }
  return { legs, positions, hits, visits, firstNinePoints, firstNineDarts, busts, checkoutVisits, checkouts,
    hasDetail: recent.length > 0, partial: recent.length < matches.reduce((total, match) => total + match.legs, 0) };
}

interface NumberProps {
  profile: LocalProfile;
  matches: ProfileMatchResult[];
  compact?: boolean;
  collected?: ReturnType<typeof collect>;
  previous?: ProfileMatchResult[];
}

function Rate({ part, total, unit, previous }: { part: number; total: number; unit: string; previous?: number }) {
  const difference = total && previous !== undefined ? 100 * (part / total - previous) : null;
  return <>
    {percent(part, total)}
    {total > 0 && <Text component="span" display="block" fw={500} size="xs" c="dimmed">
      {part} von {total} {unit}
    </Text>}
    {difference !== null && <Text component="span" display="block" fw={600} size="xs">
      {signedDecimal.format(difference)} Prozentpunkte zu den 30 Tagen davor
    </Text>}
  </>;
}

export function ProfileNumbers({ profile, matches, compact, collected, previous }: NumberProps) {
  const stats = summarizeProfile(matches);
  const ownFormats = matches.flatMap(match => match.setResult ? [match.setResult] : []);
  const sets = ownFormats.reduce((total, format) => {
    const own = format.players.find(player => player.profileId === profile.id);
    return total + (own ? setsWon(own.legsBySet, format.legsToWinSet) : 0);
  }, 0);
  const summary = [
    { label: '3-Dart-Average', value: mean(stats.points, stats.darts), id: 'profile-stat-average' },
    { label: 'Matches / Siege', id: 'profile-stat-matches', value: <>{stats.matches} / <span data-testid="profile-stat-wins">{stats.wins}</span></> },
    { label: 'Beste 3 Darts', value: stats.darts ? stats.bestVisit : '–' },
    { label: 'Höchstes Checkout', value: stats.bestCheckout || '–' },
    { label: 'Legs / Sets gewonnen', value: `${stats.legsWon} / ${ownFormats.length || !matches.length ? sets : '–'}` },
    { label: 'Darts', value: stats.darts, id: 'profile-stat-darts' },
    { label: 'Gewertete Punkte', value: stats.points, id: 'profile-stat-points' },
  ];
  const data = collected ?? (compact ? null : collect(matches));
  const priorData = data && previous?.length ? collect(previous) : undefined;
  const priorStats = data && previous?.length ? summarizeProfile(previous) : undefined;
  const numbers: { label: string; value: ReactNode; id?: string }[] = data ? [summary[0],
    { label: 'First 9', value: mean(data.firstNinePoints, data.firstNineDarts) }, summary[5], summary[6], summary[1], summary[4], summary[2], summary[3],
    { label: 'Busts', value: data.hasDetail ? data.busts : '–' }, { label: '180er', value: stats.count180 },
    { label: 'Checkoutquote', id: 'profile-stat-checkout-rate',
      value: <Rate part={data.checkouts} total={data.checkoutVisits} unit="möglichen Aufnahmen"
        previous={priorData?.checkoutVisits ? priorData.checkouts / priorData.checkoutVisits : undefined} /> },
    { label: 'Siegquote', id: 'profile-stat-win-rate',
      value: <Rate part={stats.wins} total={stats.matches} unit="Spielen"
        previous={priorStats?.matches ? priorStats.wins / priorStats.matches : undefined} /> },
  ] : summary;
  return <SimpleGrid component="dl" m={0} spacing="xs" cols={compact ? 2 : { base: 2, sm: 3 }}>
    {numbers.map(({ label, value, id }) => <div className="profile-number" key={label}>
      <Text component="dt" size="xs" c="dimmed">{label}</Text>
      <Text component="dd" m={0} data-testid={id}>{value}</Text>
    </div>)}
  </SimpleGrid>;
}

const CENTER = 126;
const OUTER = 102;
const pointAt = (angle: number, radius: number) => [CENTER + radius * Math.sin(angle), CENTER - radius * Math.cos(angle)];
const angleAt = (i: number) => i * Math.PI / 10;
const throwShare = new Intl.NumberFormat('de-DE', { style: 'percent', maximumFractionDigits: 1 });

function Plot({ label, round, shares, children }: {
  label: string; round: readonly number[]; shares?: { hits: HitStats['hits']; total: number }; children?: ReactNode;
}) {
  return <svg className={'profile-overview__chart' + (shares ? ' profile-overview__chart--shares' : '')}
    viewBox={shares ? '-35 -35 322 322' : '0 0 252 252'} role="img" aria-label={label}>
    {round.map(radius => <circle key={radius} cx={CENTER} cy={CENTER} r={radius} fill="none"
      stroke="var(--dartbrain-border-strong)" strokeWidth={0.65} />)}
    {SECTOR_ORDER.map((sector, i) => {
      const [x, y] = pointAt(angleAt(i), OUTER + 12);
      const [endX, endY] = pointAt(angleAt(i) + Math.PI / 20, OUTER);
      const [startX, startY] = pointAt(angleAt(i) + Math.PI / 20, Math.min(...round));
      const count = shares ? (shares.hits['S' + sector] ?? 0) + (shares.hits['D' + sector] ?? 0) + (shares.hits['T' + sector] ?? 0) : 0;
      const [badgeX, badgeY] = pointAt(angleAt(i), 137);
      return <g key={sector}>
        <line x1={startX} y1={startY} x2={endX} y2={endY} stroke="var(--dartbrain-border)" />
        <text x={x} y={y} textAnchor="middle" dominantBaseline="central" fill="currentColor" fontSize="10">{sector}</text>
        {shares && <g className="profile-hit-distribution__badge" data-hit={count > 0}>
          <title>{sector}: {count} von {shares.total} Würfen</title>
          <rect x={badgeX - 18} y={badgeY - 8} width={36} height={16} rx={6} />
          <text x={badgeX} y={badgeY} textAnchor="middle" dominantBaseline="central">{throwShare.format(count / shares.total)}</text>
        </g>}
      </g>;
    })}
    {children}
  </svg>;
}

function Heatmap({ positions, roundHits }: { positions: HitStats['positions']; roundHits?: HitStats['hits'] }) {
  const scale = OUTER / NORMALIZED_RADII.doubleOuter;
  const cells = new Map<string, { x: number; y: number; count: number }>();
  for (const [x, y] of positions) {
    const px = Math.round((CENTER + (x / BOARD_MAX - .5) * scale) / 3) * 3;
    const py = Math.round((CENTER - (y / BOARD_MAX - .5) * scale) / 3) * 3;
    const key = `${px}/${py}`;
    const active = cells.get(key);
    if (active) active.count++;
    else cells.set(key, { x: px, y: py, count: 1 });
  }
  const radii = [NORMALIZED_RADII.innerBull, NORMALIZED_RADII.outerBull, NORMALIZED_RADII.tripleInner,
    NORMALIZED_RADII.tripleOuter, NORMALIZED_RADII.doubleInner, NORMALIZED_RADII.doubleOuter];
  const total = roundHits ? Object.values(roundHits).reduce((sum, count) => sum + count, 0) : 0;
  const misses = roundHits?.miss ?? 0;
  const bull = (roundHits?.SB ?? 0) + (roundHits?.DB ?? 0);
  return <Stack align="center" gap={4}>
    {roundHits && <Text size="sm" ta="center">{total
      ? <><strong>{throwShare.format((total - misses) / total)} Trefferquote</strong> · {total - misses} von {total} Würfen auf der Scheibe</>
      : 'Noch keine erfassten Würfe in dieser Runde.'}</Text>}
    <Text size="sm">{positions.length ? `${positions.length} ${positions.length === 1 ? 'erfasste Trefferposition' : 'erfasste Trefferpositionen'}` : 'Keine erfassten Trefferpositionen'}</Text>
    <Plot label="Treffer-Heatmap mit gemessenen Positionen" round={radii.map(radius => radius * scale)}
      shares={roundHits && total > 0 ? { hits: roundHits, total } : undefined}>
      {[...cells].map(([key, cell]) => <circle key={key} cx={cell.x} cy={cell.y} r={4 + Math.min(cell.count - 1, 4)}
        fill="var(--dartbrain-accent)" opacity={Math.min(.5 + cell.count * .11, .96)}>
        <title>{cell.count} {cell.count === 1 ? 'Treffer' : 'Treffer an dieser Stelle'}</title>
      </circle>)}
    </Plot>
    {total > 0 && <Text size="xs" ta="center">Anteil je Zahl an allen Würfen · Bull {throwShare.format(bull / total)} · Fehlwürfe {throwShare.format(misses / total)}</Text>}
    <Text size="xs" c="dimmed" ta="center">Kameratreffer und im Trefferbild bestätigte Positionen.</Text>
  </Stack>;
}

function OverviewCard({ title, children, anchorId }: { title: string; children: ReactNode; anchorId?: string }) {
  return <Paper withBorder p="md" radius="lg" component="section" id={anchorId} tabIndex={anchorId ? -1 : undefined}
    aria-labelledby={anchorId ? anchorId + '-heading' : undefined}
    className={anchorId ? 'profile-overview__panel profile-statistics__anchor' : 'profile-overview__panel'}>
    <Title order={4} size="h5" mb="md" id={anchorId ? anchorId + '-heading' : undefined}>{title}</Title>
    {children}
  </Paper>;
}

export function ProfileHeatmap({ positions, anchorId, roundHits }: Pick<HitStats, 'positions'> & { anchorId?: string; roundHits?: HitStats['hits'] }) {
  return <OverviewCard title="Treffer-Heatmap" anchorId={anchorId}><Heatmap positions={positions} roundHits={roundHits} /></OverviewCard>;
}

type HitChartAnchors = { heatmap: string; distribution: string };

export function ProfileHitCharts({ positions, hits, live, anchors }: HitStats & { live?: boolean; anchors?: HitChartAnchors }) {
  return <div className={live ? 'profile-hit-charts profile-hit-charts--live' : 'profile-hit-charts'}>
    <ProfileHeatmap positions={positions} anchorId={anchors?.heatmap} />
    <OverviewCard title="Trefferverteilung" anchorId={anchors?.distribution}><ProfileHitDistribution hits={hits} /></OverviewCard>
  </div>;
}

export function ProfileOverview({ profile, matches, previous, anchors }: {
  profile: LocalProfile; matches: ProfileMatchResult[]; previous?: ProfileMatchResult[]; anchors: HitChartAnchors;
}) {
  const data = collect(matches);
  const peak = Math.max(1, ...data.visits);
  return <div className="profile-overview">
    <ProfileHitCharts positions={data.positions} hits={data.hits} anchors={anchors} />
    <Stack gap="md">
      <OverviewCard title="Deine Zahlen">
        <ProfileNumbers profile={profile} matches={matches} collected={data} previous={previous} />
        {data.partial && <Text size="xs" c="dimmed" mt="sm">Busts und Checkoutquote basieren auf Spielen mit erfassten Aufnahmen.</Text>}
      </OverviewCard>
      <OverviewCard title="Punkte pro Aufnahme">
        <Stack gap="sm">
          {['0–39', '40–59', '60–99', '100–139', '140–179', '180'].map((label, index) => {
            const count = (index < 2 ? data.hasDetail : data.legs.length > 0) ? data.visits[index] : null;
            return <Box className="profile-overview__bar" key={label}>
              <Text size="xs" c="dimmed">{label}</Text>
              <Progress value={100 * (count ?? 0) / peak} color="var(--dartbrain-accent)" aria-label={`${label} Punkte · ${count ?? 'keine erfassten'} Aufnahmen`} />
              <Text size="xs" ta="right">{count ?? '–'}</Text>
            </Box>;
          })}
          {data.partial && <Text size="xs" c="dimmed">Für frühere Spiele sind teilweise nur Aufnahmen ab 60 Punkten gespeichert.</Text>}
        </Stack>
      </OverviewCard>
    </Stack>
  </div>;
}
