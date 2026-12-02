import type { MatchState, ScoreResult } from './types';

/** One accepted throw. This envelope is shared by the live match display and MQTT. */
export interface DartHitEvent extends ScoreResult {
  event_type: 'dart_hit';
  checkout?: true;
  bust?: true;
  match_id: string;
  player_id: string;
  dart_id: string;
  dart_number: number;
  source: 'manual' | 'camera';
}

/** Compare the two committed visits. A camera window can append several darts at once. */
export function addedDartHits(before: MatchState, after: MatchState): DartHitEvent[] {
  const visit = after.currentVisit;
  if (!visit?.id || before.id !== after.id) return [];
  const previousIds = new Set(before.currentVisit?.darts.map((dart) => dart.id));
  const hits: DartHitEvent[] = [];
  for (const [index, dart] of visit.darts.entries()) {
    if (!dart.id || previousIds.has(dart.id)) continue;
    hits.push({
      event_type: 'dart_hit', match_id: after.id, player_id: visit.playerId,
      dart_id: dart.id, dart_number: index + 1, ...dart.score,
      source: dart.detection ? 'camera' : 'manual',
    });
  }
  return hits;
}

export interface FinalizedVisitEvent {
  event_type: 'visit_finalized';
  match_id: string;
  visit_id: string;
  leg_number: number;
  visit_number: number;
  mode: string;
  player_id: string;
  player_name: string;
  voided: boolean;
  void_reason?: 'bust' | 'double-in';
  leg_finished: boolean;
  match_finished: boolean;
  /** Net score for modes that directly score dartboard points. */
  total_points: number | null;
  darts: Array<Pick<DartHitEvent, 'dart_id' | 'dart_number' | 'source'> & ScoreResult & {
    corrected: boolean;
    credited_points: number | null;
  }>;
}

/** Submission appends to the current leg, or moves that leg (with its last visit) into history. */
export function finalizedVisitEvent(before: MatchState, after: MatchState): FinalizedVisitEvent | undefined {
  if (before.id !== after.id || before.status !== 'in_progress' || after.currentVisit) return;
  const legFinished = after.legs.length === before.legs.length + 1;
  const history = legFinished ? after.legs[before.legs.length].visits : after.visits;
  if (history.length !== before.visits.length + 1) return;
  const visit = history[before.visits.length];
  const player = before.players[before.currentPlayerIndex];
  if (!player || visit.playerId !== player.id) return;

  const mode = before.settings.mode;
  const scoresPoints = mode === 'x01' || mode === 'count-up';
  const creditedIds = new Set(visit.darts.map(dart => dart.id));
  // Use actual throws for order and identity. The mode can pad unused slots or omit darts
  // before a double-in, and correcting an earlier dart can end the visit before a later slot.
  const darts: FinalizedVisitEvent['darts'] = [];
  for (const [index, dart] of (before.currentVisit?.darts ?? []).entries()) {
    if (!dart.id) continue;
    const effective = !visit.voided && creditedIds.has(dart.id) ? dart.score.points : 0;
    darts.push({
      ...dart.score, dart_id: dart.id, dart_number: index + 1,
      source: dart.detection ? 'camera' : 'manual', corrected: dart.corrected === true,
      credited_points: scoresPoints ? effective : null,
    });
  }
  const leg = before.legs.length + 1;
  return {
    event_type: 'visit_finalized', match_id: before.id,
    visit_id: before.currentVisit?.id ?? `${before.id}:${leg}:${visit.visitNumber}`,
    leg_number: leg, visit_number: visit.visitNumber, mode, player_id: player.id, player_name: player.name,
    voided: visit.voided, ...(visit.voidReason && { void_reason: visit.voidReason }),
    leg_finished: legFinished, match_finished: after.status === 'finished',
    total_points: scoresPoints ? darts.reduce((sum, dart) => sum + (dart.credited_points ?? 0), 0) : null,
    darts,
  };
}
