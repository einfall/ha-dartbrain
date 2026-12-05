// Which tips are the same dart.
//
// Kept whole, including the cross-camera attach path a single camera never exercises: it is the
// fusion a second camera needs, and deleting it would be the one simplification that is expensive
// to undo. A tip's camera key is its device id outright — every tip here
// arrives from an authenticated scoring device, so there is no null case to defend against.

import { THROW_WINDOW_DART_RADIUS } from '../../shared/vision/constants';
import { matchBoardTips } from '../../shared/vision/tipAssociation';
import type { DartPoint } from '../../shared/vision/types';

// First-throw views from an oblique camera can disagree by considerably more than a tip diameter.
// This upper bound applies only to two singleton reports immediately after a verified empty board.
const FIRST_DART_MAX_VIEW_OFFSET = 45_000;

/**
 * A dart already in the board this visit. The submitted coordinate is the winning
 * (highest-confidence) observation's position; every per-camera sighting is retained so later
 * windows can recognise re-sightings of this same dart, per camera.
 */
export interface TrackedDart {
  x: number;
  y: number;
  confidence: number;
  observations: DartPoint[];
}

/**
 * A new dart found within one throw window. The representative coordinate is the seed
 * (highest-confidence) tip — no centroid averaging, so the submitted position is a real
 * observation rather than a point nobody saw.
 */
export interface DartCandidate {
  x: number;
  y: number;
  confidence: number;
  /** The camera that saw the seed tip. */
  deviceId: string;
  observations: DartPoint[];
  /** Number of distinct cameras agreeing within the normal tip tolerance. */
  cameraCount: number;
}

function distance(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(ax - bx, ay - by);
}

/**
 * Inter-window step (runs first). Drops tips that are re-sightings of darts already tracked, and
 * attaches tips from a camera newly seeing a known dart onto that dart's record. Co-present tips are matched one-to-one so nearby distinct darts remain separate.
 *
 * Match known sightings first, then attach unmatched tips to previously unseen darts from the
 * same camera's report. Neither input array is mutated.
 */
export function filterKnownTips(
  tips: DartPoint[],
  tracked: TrackedDart[],
  onKnown?: (tip: DartPoint, reason: 'same-camera-repeat' | 'attached-to-known-dart') => void,
): { survivors: DartPoint[]; tracked: TrackedDart[] } {
  const next: TrackedDart[] = tracked.map((d) => ({ ...d, observations: [...d.observations] }));
  const byCamera = new Map<string, DartPoint[]>();
  for (const tip of tips) {
    const report = byCamera.get(tip.deviceId) ?? [];
    report.push(tip);
    byCamera.set(tip.deviceId, report);
  }
  const known = new Set<DartPoint>();
  for (const [deviceId, report] of byCamera) {
    const seen: { dart: TrackedDart; observation: DartPoint }[] = [];
    const unseen: TrackedDart[] = [];
    for (const dart of next) {
      const observation = dart.observations.find(point => point.deviceId === deviceId);
      if (observation) seen.push({ dart, observation });
      else unseen.push(dart);
    }

    // Recent sightings can shift after an impact. Assign all possible repeats before treating any
    // tip as new so a close group does not leave a stationary dart unmatched.
    for (const [previous, current] of matchBoardTips(seen.map(item => item.observation), report)) {
      const { dart, observation } = seen[previous];
      const tip = report[current];
      dart.observations = dart.observations.map(point => point === observation ? tip : point);
      known.add(tip);
      onKnown?.(tip, 'same-camera-repeat');
    }

    const remaining = report.filter(tip => !known.has(tip));
    for (const [previous, current] of matchBoardTips(unseen, remaining)) {
      const tip = remaining[current];
      unseen[previous].observations.push(tip);
      known.add(tip);
      onKnown?.(tip, 'attached-to-known-dart');
    }
  }

  return { survivors: tips.filter(tip => !known.has(tip)), tracked: next };
}

/**
 * Intra-window step. Groups surviving tips by proximity using a fixed seed anchor: tips are
 * processed confidence-first, each unclaimed tip seeds a candidate, and the rest attach to the
 * nearest seed within THROW_WINDOW_DART_RADIUS.
 */
export function clusterNewTips(survivors: DartPoint[], firstDartFromEmptyBoard = false): DartCandidate[] {
  const sorted = [...survivors].sort((a, b) => b.confidence - a.confidence);
  if (firstDartFromEmptyBoard && sorted.length === 2) {
    const [winner, alternate] = sorted;
    const offset = distance(winner.x, winner.y, alternate.x, alternate.y);
    if (winner.deviceId !== alternate.deviceId && offset >= THROW_WINDOW_DART_RADIUS && offset <= FIRST_DART_MAX_VIEW_OFFSET) {
      // Retain both views so subsequent reports recognise their own stationary tips. The wider
      // pairing prevents counting the throw twice, but confidence still only comes from one view.
      return [{ x: winner.x, y: winner.y, confidence: winner.confidence, deviceId: winner.deviceId,
        observations: sorted, cameraCount: 1 }];
    }
  }
  const candidates: DartCandidate[] = [];

  for (const tip of sorted) {
    let nearest: DartCandidate | null = null;
    let nearestDist = Infinity;
    for (const c of candidates) {
      const dist = distance(tip.x, tip.y, c.x, c.y);
      if (!c.observations.some(o => o.deviceId === tip.deviceId) && dist < THROW_WINDOW_DART_RADIUS && dist < nearestDist) {
        nearest = c;
        nearestDist = dist;
      }
    }

    if (nearest) {
      nearest.observations.push(tip);
    } else {
      candidates.push({
        x: tip.x,
        y: tip.y,
        confidence: tip.confidence,
        deviceId: tip.deviceId,
        observations: [tip],
        cameraCount: 0, // finalised below
      });
    }
  }

  for (const c of candidates) {
    c.cameraCount = new Set(c.observations.map((o) => o.deviceId)).size;
  }

  return candidates;
}

/**
 * Rank candidates best-first: more cameras agreeing wins, then higher seed confidence, then
 * tighter grouping. With three slots and possibly more candidates than that, this order decides
 * which darts get in.
 */
export function rankCandidates(a: DartCandidate, b: DartCandidate): number {
  if (b.cameraCount !== a.cameraCount) return b.cameraCount - a.cameraCount;
  if (b.confidence !== a.confidence) return b.confidence - a.confidence;
  return spread(a) - spread(b);
}

function spread(c: DartCandidate): number {
  return c.observations.reduce((max, o) => Math.max(max, distance(o.x, o.y, c.x, c.y)), 0);
}
