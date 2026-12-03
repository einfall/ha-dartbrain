/** A household profile belongs to this DartBrain installation. A match still has its own seat IDs. */
export interface LocalProfile {
  id: string;
  name: string;
  avatarId: string | null;
  /** Most recent saved game activity, including settled visits in partial games. */
  lastPlayedAt?: number | null;
}

export interface ProfileScoring {
  /** X01 points and counted darts across settled visits, including busts in the denominator. */
  points: number;
  darts: number;
  bestVisit: number;
  bestCheckout: number;
  count180: number;
}

export interface ProfileLegStats {
  points: number;
  darts: number;
  firstNinePoints: number;
  firstNineDarts: number;
  checkout: number | null;
  /** 60–99, 100–139, 140–179, 180. */
  visits: [number, number, number, number];
  /** Counts of recorded score labels, such as S20, T20 or miss. */
  hits: Record<string, number>;
  /** Available in archives made with position and visit analytics enabled. */
  detail?: {
    positions: [number, number][];
    /** 0–39 and 40–59, including unsuccessful visits. */
    lowVisits: [number, number];
    busts: number;
    /** Visits starting on a score that can be checked out with three darts. */
    checkoutVisits: number;
  };
}

/** Registered seats use stable profile IDs so renames and deletions are respected on read. */
export interface ProfileSetResult {
  setsToWinMatch: number;
  legsToWinSet: number;
  players: (({ profileId: string; guestName?: never } | { guestName: string; profileId?: never }) & {
    legsBySet: number[];
  })[];
}

export function setsWon(legsBySet: readonly number[], legsToWinSet: number) {
  return legsBySet.filter(legs => legs === legsToWinSet).length;
}

export interface ProfileMatchResult extends ProfileScoring {
  matchId: string;
  /** Completion time, or creation time for a partial game without a final result. */
  finishedAt: number;
  /** Absent in older completed archives. False contributes scoring/legs, never match W/L. */
  completed?: false;
  mode: string;
  startScore: number | null;
  won: boolean;
  legs: number;
  legsWon: number;
  /** Completed X01 legs in play order. Older archives only hold match totals. */
  legStats?: ProfileLegStats[];
  /** Settled visits in the unfinished leg; this is not an additional completed leg. */
  openLegStats?: ProfileLegStats;
  /** Absent from results archived before per-set scoring was introduced. */
  setResult?: ProfileSetResult;
  /** Joined on read with the current household profiles that also played this match. */
  opponents?: ProfileMatchOpponent[];
}

export interface ProfileMatchOpponent extends LocalProfile {
  won: boolean;
  legsWon: number;
}

export interface ProfileOpponentStats extends LocalProfile {
  meetings: number;
  wins: number;
  losses: number;
  neitherWon: number;
  ownLegs: number;
  opponentLegs: number;
  sets?: { meetings: number; own: number; opponent: number };
}

/** A third player's victory counts as a meeting, without awarding a win over each other. */
export function summarizeOpponents(matches: readonly ProfileMatchResult[], profileId?: string): ProfileOpponentStats[] {
  const table = new Map<string, ProfileOpponentStats>();
  for (const match of matches) {
    if (match.completed === false) continue;
    const result = match.setResult;
    const byProfile = new Map(result?.players.flatMap(player => player.profileId
      ? [[player.profileId, setsWon(player.legsBySet, result.legsToWinSet)] as const] : []));
    const ownSets = profileId && byProfile.get(profileId);
    for (const opponent of match.opponents ?? []) {
      let row = table.get(opponent.id);
      if (!row) {
        row = { id: opponent.id, name: opponent.name, avatarId: opponent.avatarId,
          meetings: 0, wins: 0, losses: 0, neitherWon: 0, ownLegs: 0, opponentLegs: 0 };
        table.set(row.id, row);
      }
      row.meetings++;
      row.ownLegs += match.legsWon;
      row.opponentLegs += opponent.legsWon;
      const opponentSets = byProfile.get(opponent.id);
      if (typeof ownSets === 'number' && opponentSets !== undefined) {
        const sets = row.sets ??= { meetings: 0, own: 0, opponent: 0 };
        sets.meetings++;
        sets.own += ownSets;
        sets.opponent += opponentSets;
      }
      if (match.won) row.wins++;
      else if (opponent.won) row.losses++;
      else row.neitherWon++;
    }
  }
  return [...table.values()].sort((a, b) => b.meetings - a.meetings || a.name.localeCompare(b.name, 'de'));
}

/** Older/imported histories need not be sorted; profile edits are never game activity. */
export function mostRecentProfileGame(matches: readonly Pick<ProfileMatchResult, 'finishedAt'>[]): number | null {
  let latest: number | null = null;
  for (const { finishedAt } of matches) {
    if (Number.isFinite(finishedAt) && finishedAt >= 0 && !Number.isNaN(new Date(finishedAt).getTime()) &&
      (latest === null || finishedAt > latest)) latest = finishedAt;
  }
  return latest;
}

export interface ProfileHistory {
  profile: LocalProfile;
  matches: ProfileMatchResult[];
}

export interface ProfileStats extends ProfileScoring {
  matches: number;
  wins: number;
  legs: number;
  legsWon: number;
}

export function summarizeProfile(matches: readonly ProfileMatchResult[]): ProfileStats {
  const stats: ProfileStats = { matches: 0, wins: 0, legs: 0, legsWon: 0, points: 0, darts: 0, bestVisit: 0, bestCheckout: 0, count180: 0 };
  for (const match of matches) {
    if (match.completed !== false) { stats.matches++; if (match.won) stats.wins++; }
    stats.legs += match.legs;
    stats.legsWon += match.legsWon;
    stats.points += match.points;
    stats.darts += match.darts;
    stats.count180 += match.count180;
    stats.bestVisit = Math.max(stats.bestVisit, match.bestVisit);
    stats.bestCheckout = Math.max(stats.bestCheckout, match.bestCheckout);
  }
  return stats;
}

/** Profile history is returned newest first. Keep the periods disjoint and give each dart equal weight. */
export function profileForm(matches: readonly ProfileMatchResult[]) {
  const games = matches.filter(match => match.mode === 'x01' && match.darts > 0).slice(0, 20);
  const window = (period: ProfileMatchResult[]) => {
    const { points, darts } = summarizeProfile(period);
    return { count: period.length, darts, average: darts ? 3 * points / darts : null };
  };
  const recent = window(games.slice(0, 10));
  const previous = window(games.slice(10));
  const difference = previous.count === 10 && previous.average !== null && recent.average !== null
    ? recent.average - previous.average
    : null;
  return { recent, previous, difference, chronological: games.reverse() };
}
