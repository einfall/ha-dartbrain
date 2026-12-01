import { Group, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { profileForm, type ProfileMatchResult } from '../../../shared/profiles';

const score = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const date = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' });

function GameAverages({ matches }: { matches: ProfileMatchResult[] }) {
  const values = matches.map(game => 3 * game.points / game.darts);
  const max = Math.max(30, 30 * Math.ceil(Math.max(...values) / 30));
  const left = 34, right = 454, top = 13, bottom = 96;
  const points = values.map((value, index) => ({
    x: values.length === 1 ? (left + right) / 2 : left + (right - left) * index / (values.length - 1),
    y: bottom - (bottom - top) * value / max,
  }));
  return (
    <svg viewBox="0 0 472 122" role="img" aria-label={`3-Dart-Average je Spiel, vom ältesten zum neuesten. Zuletzt ${score.format(values[values.length - 1])}.`}
      style={{ display: 'block', width: '100%', maxWidth: '40rem' }}>
      {[0, max / 2, max].map(tick => {
        const y = bottom - (bottom - top) * tick / max;
        return <g key={tick}>
          <line x1={left} x2={right} y1={y} y2={y} stroke="currentColor" opacity={0.18} />
          <text x={left - 7} y={y + 4} textAnchor="end" fill="currentColor" fontSize={12}>{tick}</text>
        </g>;
      })}
      <polyline points={points.map(p => `${p.x},${p.y}`).join(' ')} fill="none" stroke="var(--mantine-primary-color-filled)"
        strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
      {points.map((p, index) => <circle key={matches[index].matchId} cx={p.x} cy={p.y} r={3.5} fill="currentColor">
        <title>{date.format(matches[index].finishedAt)} · {score.format(values[index])}</title>
      </circle>)}
      <text x={points[0].x} y={117} fill="currentColor" fontSize={12} textAnchor={points.length === 1 ? 'middle' : 'start'}>
        {date.format(matches[0].finishedAt)}
      </text>
      {points.length > 1 && <text x={right} y={117} textAnchor="end" fill="currentColor" fontSize={12}>
        {date.format(matches[matches.length - 1].finishedAt)}
      </text>}
    </svg>
  );
}

type Period = ReturnType<typeof profileForm>['recent'];

function PeriodAverage({ label, period }: { label: string; period: Period }) {
  return <div>
    <Text size="sm" c="dimmed">{label}</Text>
    <Text fw={700}>{period.average === null ? '–' : score.format(period.average)}</Text>
    <Text size="xs" c="dimmed">{period.count} {period.count === 1 ? 'Spiel' : 'Spiele'} · {period.darts} {period.darts === 1 ? 'Dart' : 'Darts'}</Text>
  </div>;
}

export function ProfileFormCurve({ matches, format }: { matches: ProfileMatchResult[]; format: string }) {
  const form = profileForm(matches);
  const change = form.difference === null ? null : Math.round(form.difference * 10) / 10;
  return <Stack gap="xs" component="section" aria-label={`Formkurve ${format}`}>
    <Group justify="space-between" gap="xs">
      <Title order={4}>Formkurve · {format}</Title>
      {change !== null && <Text fw={600} size="sm">Veränderung: {change > 0 ? '+' : ''}{score.format(change || 0)} Punkte</Text>}
    </Group>
    {form.recent.count === 0 ? (
      <Text c="dimmed" size="sm">Noch keine abgeschlossenen Spiele mit gewerteten Darts.</Text>
    ) : <>
      <Text size="sm">3-Dart-Average je Spiel</Text>
      <GameAverages matches={form.chronological} />
      <SimpleGrid cols={2}>
        <PeriodAverage label="Letzte Spiele" period={form.recent} />
        <PeriodAverage label="Spiele davor" period={form.previous} />
      </SimpleGrid>
      {change === null && <Text size="xs" c="dimmed">
        Der Vergleich erscheint nach 20 Spielen mit gewerteten Darts (10 gegen 10).
      </Text>}
    </>}
  </Stack>;
}
