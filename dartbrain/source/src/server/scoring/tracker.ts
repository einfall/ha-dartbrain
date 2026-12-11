// Board-plane tips → darts with numbers on them.
//
// The camera does the lens, the model and the geometry — everything that is a property of one lens
// on one mount — and hands over a board coordinate. From here on, which camera produced it never
// changes how it is scored — it is only recorded, in the dart's detection record — with two
// consequences:
//
//   · A tip becomes a number only AFTER fusion. Scoring happens once, here, on the fused position
//     — never per camera, which is what makes two cameras agreeing on a dart produce one dart.
//   · The repeat filter is keyed by device id, which is the whole mechanism behind cross-camera
//     attach.

import { scoreFromBoardCoords } from '../../shared/scoring';
import type { ScoreResult } from '../../shared/types';
import type { DartPoint, RecognitionModels, TipFrameRef } from '../../shared/vision/types';
import { clusterNewTips, filterKnownTips, rankCandidates, type TrackedDart } from './cluster';
import type { TipReport } from './throwWindow';

export interface ScoredDart {
  x: number;
  y: number;
  /** The camera whose tip is the dart's position, and that tip's confidence. */
  deviceId: string;
  confidence: number;
  recognition?: RecognitionModels;
  /** Number of cameras agreeing within the normal tip tolerance. */
  cameraCount: number;
  frame?: TipFrameRef;
  views?: DartPoint[];
  score: ScoreResult;
}

export class DartTracker {
  /**
   * Darts already in the board. With a single camera this is the only thing stopping a dart that
   * is still stuck in the board from being counted again on the next motion trigger.
   */
  private tracked: TrackedDart[] = [];

  /**
   * One throw window's worth of tips, from however many cameras reported inside it.
   *
   * **The whole window is fused at once, not camera by camera.** That is the difference between
   * two cameras seeing one dart and two cameras producing two darts: `filterKnownTips` runs over
   * every tip together, so a tip from a camera that has not yet observed a known dart attaches to
   * it rather than spawning a second one.
   *
   * Candidates come back ranked, because with three slots and possibly more candidates than that,
   * the order decides which darts get in.
   */
  ingest(reports: TipReport[], onKnown?: Parameters<typeof filterKnownTips>[2], firstDartFromEmptyBoard = false,
    shouldTrack?: (darts: ScoredDart[]) => ScoredDart[]): ScoredDart[] {
    const points: DartPoint[] = reports.flatMap((report) =>
      report.tips.map((tip, tipIndex) => ({
        ...(report.frameId && { frame: { id: report.frameId, tipIndex } }),
        x: tip.x,
        y: tip.y,
        confidence: tip.confidence,
        ...(tip.recognition && { recognition: tip.recognition }),
        deviceId: report.deviceId,
      })),
    );

    const { survivors, tracked } = filterKnownTips(points, this.tracked, onKnown);
    this.tracked = tracked;

    const candidates = clusterNewTips(survivors, firstDartFromEmptyBoard && !this.tracked.length).sort(rankCandidates)
      .map((candidate): ScoredDart => {
        const winner = candidate.observations[0];
        return {
          x: candidate.x,
          y: candidate.y,
          deviceId: candidate.deviceId,
          ...(winner.frame && { frame: winner.frame }),
          ...(winner.recognition && { recognition: winner.recognition }),
          confidence: candidate.confidence,
          views: candidate.observations,
          cameraCount: candidate.cameraCount,
          score: scoreFromBoardCoords(candidate.x, candidate.y),
        };
      });
    const fresh = shouldTrack ? shouldTrack(candidates) : candidates;
    for (const dart of fresh) this.tracked.push({ x: dart.x, y: dart.y, confidence: dart.confidence, observations: dart.views ?? [] });
    return fresh;
  }

  /** Roll back observations if the corresponding score could not be committed. */
  checkpoint(): () => void {
    const tracked = [...this.tracked];
    return () => { this.tracked = tracked; };
  }

  /** Restore the known physical tip even if its original camera has not reconnected. */
  remember(x: number, y: number, confidence: number, deviceId?: string): void {
    this.tracked.push({ x, y, confidence, observations: deviceId ? [{ x, y, confidence, deviceId }] : [] });
  }

  /** Forget the darts in the board. Only an empty board may call this — see ScoringSession. */
  reset(): void {
    this.tracked = [];
  }

  get count(): number {
    return this.tracked.length;
  }
}
