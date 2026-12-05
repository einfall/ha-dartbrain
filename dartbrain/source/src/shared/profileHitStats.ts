import type { DartThrow, MatchState, Visit } from './types';

export interface HitStats {
  hits: Record<string, number>;
  positions: [number, number][];
}

export function recordDartHit(dart: DartThrow, hits: HitStats['hits'], positions?: HitStats['positions']) {
  if (dart.unfilled) return;
  const { score, x, y, detection, corrected, tipConfirmed } = dart;
  if (/^(?:miss|SB|DB|[SDT](?:[1-9]|1\d|20))$/.test(score.label)) {
    hits[score.label] = (hits[score.label] ?? 0) + 1;
  }
  if (score.label !== 'miss' && (tipConfirmed || (detection && !corrected))) positions?.push([x, y]);
}

export function recordedX01Darts(visit: Visit): readonly DartThrow[] {
  // X01 can pad unused slots or remove uncredited throws from its scoring darts.
  return visit.recordedDarts ?? visit.darts.filter(dart =>
    dart.score.label !== 'miss' || dart.id || dart.detection || dart.x !== 0 || dart.y !== 0);
}

export function liveHitStats(match: MatchState, playerId: string): HitStats {
  const hits: HitStats['hits'] = {};
  const positions: HitStats['positions'] = [];
  function collectVisit(visit: Visit) {
    if (visit.playerId !== playerId) return;
    const darts = match.settings.mode === 'x01' ? recordedX01Darts(visit) : visit.recordedDarts ?? visit.darts;
    for (const dart of darts) recordDartHit(dart, hits, positions);
  }
  for (const leg of match.legs) leg.visits.forEach(collectVisit);
  match.visits.forEach(collectVisit);
  if (match.status === 'in_progress' && match.currentVisit?.playerId === playerId) {
    for (const dart of match.currentVisit.darts) recordDartHit(dart, hits, positions);
  }
  return { hits, positions };
}
