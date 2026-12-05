import { numberOr } from './settings';
import type { MatchState, ModeView, Visit } from './types';
import type { ProfileLegStats } from './profiles';
import { recordDartHit, recordedX01Darts } from './profileHitStats';

/**
 * How many darts a player threw, out of these visits.
 *
 * Every visit costs three whatever was in it: one cut short by a bust still ended the turn, and a
 * player who submits early has still had their turn. The exception is **the visit that won the leg**
 * — the player stopped on the winning dart, so only the darts up to it were thrown, and counting
 * three there would flatter every leg and every average.
 */
export function dartsThrownIn(visits: Visit[], playerId: string, legWinnerId: string | null): number {
  const own = visits.filter((visit) => visit.playerId === playerId);
  if (own.length === 0) return 0;

  const last = own[own.length - 1];
  const closing = playerId === legWinnerId ? (last.thrownDarts ?? last.darts.length) : 3;
  return (own.length - 1) * 3 + closing;
}

/** Darts thrown across the whole match. A leg in progress has no winner, so nothing closes early. */
export function dartsThrown(match: MatchState, playerId: string): number {
  const inLegs = match.legs.reduce((sum, leg) => sum + dartsThrownIn(leg.visits, playerId, leg.winnerId), 0);
  return inLegs + dartsThrownIn(match.visits, playerId, null);
}

export function visitPoints(visit: Visit): number {
  return visit.voided ? 0 : visit.darts.reduce((total, dart) => total + dart.score.points, 0);
}

interface LegArchiveOptions {
  startScore: number;
  doubleIn: boolean;
  canFinish: (remaining: number, needsDoubleIn: boolean) => boolean;
}

export function archiveX01Leg(visits: Visit[], playerId: string, winnerId: string | null, options?: LegArchiveOptions): ProfileLegStats {
  const own = visits.filter(visit => visit.playerId === playerId);
  const darts = dartsThrownIn(own, playerId, winnerId);
  const totals: ProfileLegStats = {
    points: 0, darts, firstNinePoints: 0, firstNineDarts: Math.min(darts, 9),
    checkout: winnerId === playerId && own.length > 0 ? visitPoints(own[own.length - 1]) : null,
    visits: [0, 0, 0, 0], hits: {},
  };
  const detail: ProfileLegStats['detail'] = options ? { positions: [], lowVisits: [0, 0], busts: 0, checkoutVisits: 0 } : undefined;
  let remaining = options?.startScore ?? 0;
  let needsDoubleIn = options?.doubleIn ?? false;
  for (const [index, visit] of own.entries()) {
    const points = visitPoints(visit);
    totals.points += points;
    if (index < 3) totals.firstNinePoints += points;
    if (points >= 60) totals.visits[Math.min(3, Math.floor((points - 60) / 40))]++;
    if (detail && options) {
      if (points < 60) detail.lowVisits[points < 40 ? 0 : 1]++;
      if (visit.voidReason === 'bust' || (visit.voided && !visit.voidReason && !options.doubleIn)) detail.busts++;
      if (remaining <= 180 && options.canFinish(remaining, needsDoubleIn)) detail.checkoutVisits++;
      remaining -= points;
      if (points > 0) needsDoubleIn = false;
    }
    for (const dart of recordedX01Darts(visit)) recordDartHit(dart, totals.hits, detail?.positions);
  }
  if (detail) totals.detail = detail;
  return totals;
}

export function liveX01Stats(match: MatchState, playerId: string, open?: ModeView['openScoring']) {
  const visitsPoints = (visits: Visit[]) =>
    visits.reduce((sum, visit) => visit.playerId === playerId ? sum + visitPoints(visit) : sum, 0);
  const ownOpen = match.status === 'in_progress' && open?.playerId === playerId ? open : undefined;
  const currentPoints = visitsPoints(match.visits) + (ownOpen?.points ?? 0);
  return {
    points: match.legs.reduce((sum, leg) => sum + visitsPoints(leg.visits), currentPoints),
    darts: dartsThrown(match, playerId) + (ownOpen?.darts ?? 0),
    remaining: numberOr(match.settings.modeSettings, 'startScore', 501) - currentPoints,
  };
}
