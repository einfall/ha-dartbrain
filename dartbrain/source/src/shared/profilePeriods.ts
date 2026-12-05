import type { ProfileMatchResult } from './profiles';

export type ProfilePeriod = 'all' | '30' | 'last';

const thirtyDays = 30 * 24 * 60 * 60 * 1000;

/** Matches already follow the selected game format. Partial results count in date ranges. */
export function profilePeriods<T extends Pick<ProfileMatchResult, 'finishedAt' | 'completed'>>(
  matches: T[], period: ProfilePeriod, now = Date.now(),
): { current: T[]; previous: T[] } {
  if (period === 'all') return { current: matches, previous: [] };
  if (period === 'last') {
    let latest: T | undefined;
    for (const match of matches) {
      if (match.completed !== false && (!latest || match.finishedAt > latest.finishedAt)) latest = match;
    }
    return { current: latest ? [latest] : [], previous: [] };
  }

  const cutoff = now - thirtyDays;
  const previousCutoff = cutoff - thirtyDays;
  return {
    current: matches.filter(match => match.finishedAt >= cutoff && match.finishedAt <= now),
    previous: matches.filter(match => match.finishedAt >= previousCutoff && match.finishedAt < cutoff),
  };
}
