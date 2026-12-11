import { logSessionEvent, sessionLoggingEnabled } from '../sessionLog';
// Camera observations are fused within a physical board. Three darts lock the visit, but
// takeout or an explicit submit advances the turn. A manual advance can precede removal:
// on that board all active cameras must then see empty before their tips can score again.

import { turnKeyOf } from '../../shared/matchFormat';
import type { DartThrow, MatchState } from '../../shared/types';
import { addDartToMatch, pendingCheckout, submitVisitToMatch } from '../match';
import { cameraDiagnosticsEnabled, cameraScoringDiagnostic } from '../cameraDiagnostics';
import type { BoardTip, TipFrameRef } from '../../shared/vision/types';
import { THROW_WINDOW_DART_RADIUS } from '../../shared/vision/constants';
import { DartTracker, type ScoredDart } from './tracker';
import { ThrowWindows, type TipReport, type WindowResult } from './throwWindow';

/** Limit first-dart reconciliation to two nearly simultaneous observations. */
const FIRST_DART_SYNC_MS = 300;
/** A close group can contain distinct darts visible from just one angle. */
const EXTRA_TIP_MIN_DISTANCE = 45_000;
const COMMIT_RETRY_DELAY_MS = 150;
const MAX_COMMIT_RETRIES = 2;

export type AcceptedFrameHandler = (
  match: MatchState, dart: DartThrow, deviceId: string, frame: TipFrameRef | undefined, reports?: TipReport[],
) => void;

export interface ScoringSessionOptions {
  acceptedFrame?: AcceptedFrameHandler;
  requestExtraTipCheck?: (deviceIds: string[]) => void;
  /** The match these cameras are watching, or null once it is gone. Re-resolved on every use. */
  getMatch: () => MatchState | null;
  /** Which players the owning frontend controls. Empty means it controls none and scores nothing. */
  ownerPlayerIds: string[];
  /** Persist and broadcast a mutated match. */
  commit: (match: MatchState) => void;
  /** A scoring device's label, unique among its owner's devices, for the detection record. */
  scorerLabel: (deviceId: string) => string;
  /** Public, stable identity for evidence routing within this match. */
  scorerId: (deviceId: string) => string;
}

export class ScoringSession {
  private readonly opts: ScoringSessionOptions;
  private readonly tracker = new DartTracker();
  private readonly windows: ThrowWindows;
  /**
   * Which cameras have most recently reported an empty board. Latched per device, not per window:
   * a takeout needs all of them to agree, and one camera going quiet must not un-say what it said.
   */
  private emptyCameras = new Set<string>();
  private clearanceChecks = new Map<string, number>();
  private readonly cameras = new Set<string>();
  private readonly latestReports = new Map<string, TipReport>();
  private manualSightings = new Set<string>();
  private deferredTips: ScoredDart[] = [];
  /** Turn associated with the physical tip tracker. */
  private visitMark: string | null = null;
  private commitRetry: ReturnType<typeof setTimeout> | null = null;
  private queuedWindow: WindowResult | null = null;

  constructor(opts: ScoringSessionOptions) {
    this.opts = opts;
    this.windows = new ThrowWindows({
      expectedCameras: () => this.cameras.size,
      onClose: result => {
        if (this.commitRetry) this.queuedWindow = result;
        else this.onWindow(result);
      },
      onDiagnostic: (event, details) => logSessionEvent(this.opts.getMatch()?.id, event, 'camera', details),
    });
  }

  /**
   * One inference's board-space tips from one camera. An empty array is the takeout signal.
   *
   * Only a device that has declared its camera active may report: an undeclared device is not in
   * `cameras`, so it is not in `expectedCameras` either, and letting its tips through would mean a
   * board could be called empty by a quorum that never included it.
   */
  addTips(deviceId: string, tips: BoardTip[], frameId?: string, scanId?: string): void {
    if (!this.cameras.has(deviceId)) {
      cameraScoringDiagnostic('score.report-rejected', { scanId, camera: deviceId.slice(0, 8), reason: 'camera-not-active' });
      logSessionEvent(this.opts.getMatch()?.id, 'score.report-rejected', 'camera', { scanId, cameraId: deviceId, reason: 'camera-not-active' });
      return;
    }
    this.latestReports.set(deviceId, {deviceId,tips});
    this.windows.add({ deviceId, tips, ...(frameId && { frameId }), ...(scanId && { scanId }) });
  }

  /** The whole camera roster, as the device registry currently sees it. */
  setCameras(deviceIds: string[]): void {
    const wanted = new Set(deviceIds);
    for (const deviceId of this.cameras) {
      if (!wanted.has(deviceId)) this.updateCamera(deviceId, false);
    }
    for (const deviceId of wanted) this.updateCamera(deviceId, true);
    this.windows.recount();
  }

  /** A camera started or stopped. Anything that changes the roster lands here. */
  setCameraActive(deviceId: string, active: boolean): void {
    this.updateCamera(deviceId, active);
    this.windows.recount();
  }

  private updateCamera(deviceId: string, active: boolean): void {
    const had = this.cameras.has(deviceId);
    if (active === had) return;
    if (active) this.cameras.add(deviceId);
    else {
      this.cameras.delete(deviceId);
      this.latestReports.delete(deviceId);
    }
    this.cancelCommitRetry();
    cameraScoringDiagnostic('score.camera-roster', { camera: deviceId.slice(0, 8), active, cameras: this.cameras.size });
    logSessionEvent(this.opts.getMatch()?.id, 'camera.roster', 'camera', { cameraId: deviceId, active, cameras: this.cameras.size });

    // "All of them have seen an empty board" is a statement about a different set now, and cannot
    // be carried over.
    this.emptyCameras.clear();
    this.clearanceChecks.clear();
    if (!active) this.windows.forget(deviceId);
  }

  stop(): void {
    this.windows.stop();
    this.cancelCommitRetry();
  }

  private cancelCommitRetry(): void {
    if (this.commitRetry) clearTimeout(this.commitRetry);
    this.commitRetry = null;
    this.queuedWindow = null;
  }

  resetForInputMode(): void {
    this.stop();
    this.tracker.reset();
    this.emptyCameras.clear();
    this.clearanceChecks.clear();
    this.latestReports.clear();
    this.manualSightings.clear();
    this.deferredTips = [];
  }

  get cameraCount(): number {
    return this.cameras.size;
  }

  get trackedDarts(): number {
    return this.tracker.count;
  }

  lastBoardCheck(deviceId: string, turn: string, now: number): { empty: boolean; ageMs: number } | null {
    const observed = this.clearanceChecks.get(deviceId);
    return this.visitMark === turn && observed !== undefined
      ? { empty: this.emptyCameras.has(deviceId), ageMs: Math.max(0, now - observed) } : null;
  }

  /** Drop any partly collected report from the old turn before passing the board on. */
  afterManualSubmit(previous: MatchState, next: MatchState): MatchState {
    const alreadyEmpty = !this.commitRetry && !this.windows.hasNonEmptyPending && this.allEmpty()
      && (!previous.currentVisit || previous.currentVisit.confirmCameraMisses || Boolean(pendingCheckout(previous)));
    this.stop();
    this.deferredTips = [];
    if (alreadyEmpty) return next;
    const board = this.opts.ownerPlayerIds[0];
    if (!board || next.cameraBoardsAwaitingClear?.includes(board)) return next;
    this.emptyCameras.clear();
    this.clearanceChecks.clear();
    return { ...next, cameraBoardsAwaitingClear: [...(next.cameraBoardsAwaitingClear ?? []), board] };
  }

  /** Explicit owner confirmation, only while an empty new visit is blocked. */
  confirmEmpty(match: MatchState): MatchState | null {
    const board=this.opts.ownerPlayerIds[0];
    if (match.status!=='in_progress' || !board || !match.cameraBoardsAwaitingClear?.includes(board) || match.currentVisit?.darts.length) return null;
    this.stop();this.tracker.reset();this.manualSightings.clear();this.visitMark=turnKeyOf(match);
    this.deferredTips = [];
    for (const [deviceId, report] of this.latestReports) if (this.cameras.has(deviceId))
      for (const tip of report.tips) this.tracker.remember(tip.x,tip.y,tip.confidence,deviceId);
    this.emptyCameras.clear();
    this.clearanceChecks.clear();
    logSessionEvent(match.id,'score.board-cleared-manual','game',{activeCameras:this.cameras.size,reason:'owner-confirmed-empty'});
    return {...match,cameraBoardsAwaitingClear:match.cameraBoardsAwaitingClear.filter(id=>id!==board)};
  }

  private allEmpty(): boolean {
    return this.cameras.size > 0 && this.emptyCameras.size === this.cameras.size;
  }

  // ============================================================
  // The throw window closed
  // ============================================================

  /**
   * Everything the cameras saw of one throw, fused once. Two separate questions get answered here,
   * and conflating them is the classic way to submit a visit mid-throw:
   *
   *   · **what is new** — the whole window goes to the tracker together, so two views of one dart
   *     make one dart;
   *   · **is the board empty** — which is not "this window had no tips", but "every active camera
   *     has most recently reported nothing".
   */
  private onWindow(result: WindowResult, retries = 0): void {
    this.syncVisit();
    const previous = this.opts.getMatch();
    const visit = previous?.currentVisit;
    const turn = previous ? turnKeyOf(previous) : null;
    const stillCurrent = () => {
      const match = this.playableMatch();
      return match && match === previous && match.currentVisit === visit && turnKeyOf(match) === turn;
    };
    const restoreTracker = this.tracker.checkpoint();
    const empty = new Set(this.emptyCameras);
    const clearance = new Map(this.clearanceChecks);
    const manual = new Set(this.manualSightings);
    const deferred = [...this.deferredTips];
    try {
      this.applyWindow(result);
    } catch (error) {
      // The timeout can call this outside the socket's error boundary. Never replay a
      // window after its match was committed and only a later side effect failed.
      console.warn('Could not apply a camera scoring window', previous?.id, error);
      if (stillCurrent()) {
        restoreTracker();
        this.emptyCameras = empty;
        this.clearanceChecks = clearance;
        this.manualSightings = manual;
        this.deferredTips = deferred;
        logSessionEvent(previous?.id, 'score.window-commit-error', 'camera', {
          reason: retries < MAX_COMMIT_RETRIES ? 'retrying' : 'retry-limit', count: retries + 1,
        });
        if (retries < MAX_COMMIT_RETRIES) {
          this.commitRetry = setTimeout(() => {
            this.commitRetry = null;
            if (stillCurrent()) this.onWindow(result, retries + 1);
            else this.queuedWindow = null;
          }, COMMIT_RETRY_DELAY_MS).unref();
          return;
        }
      }
    }
    const queued = this.queuedWindow;
    this.queuedWindow = null;
    const current = this.playableMatch();
    if (queued && current && turnKeyOf(current) === turn) this.onWindow(queued);
  }

  private applyWindow(result: WindowResult): void {
    const wasEmpty = this.allEmpty();

    for (const report of result.reports) {
      if (!this.cameras.has(report.deviceId)) continue;
      if (report.tips.length === 0) this.emptyCameras.add(report.deviceId);
      else this.emptyCameras.delete(report.deviceId);
    }
    const match = this.playableMatch();
    const diagnostics = cameraDiagnosticsEnabled || sessionLoggingEnabled();
    const scanIds = diagnostics ? result.reports.map(report => report.scanId).filter(Boolean) : undefined;
    const log = (event: string, details?: Record<string, unknown>) => {
      if (cameraDiagnosticsEnabled) cameraScoringDiagnostic(event, { scanIds, ...details });
      logSessionEvent((match ?? this.opts.getMatch())?.id, event, 'camera', { scanIds, ...details });
    };
    if (!match) {
      log('score.window-rejected', { reason: 'no-playable-match' });
      return;
    }
    const board = this.opts.ownerPlayerIds[0];
    const waitingForClear = match.cameraBoardsAwaitingClear?.includes(board) ?? false;
    if (diagnostics) log('score.window', {
      closeReason: result.reason, elapsedMs: result.elapsedMs, expected: result.expected,
      reports: result.reports.map(report => ({ camera: report.deviceId.slice(0, 8), scanId: report.scanId, tips: report.tips.length })),
      emptyCameras: this.emptyCameras.size, activeCameras: this.cameras.size, trackedDarts: this.tracker.count,
      waitingForClear, visit: match.visits.length + 1, playerPosition: match.currentPlayerIndex + 1,
    });
    if (waitingForClear) {
      const observedAt = Date.now();
      for (const report of result.reports) {
        if (this.cameras.has(report.deviceId)) this.clearanceChecks.set(report.deviceId, observedAt);
      }
      if (this.allEmpty()) {
        this.tracker.reset();
        this.opts.commit({ ...match, cameraBoardsAwaitingClear: match.cameraBoardsAwaitingClear!.filter(id => id !== board) });
        log('score.board-cleared');
      } else {
        log('score.window-rejected', { reason: 'waiting-for-empty-board' });
      }
      return;
    }

    if (this.allEmpty()) {
      this.onEmptyBoard(match, log);
      return;
    }

    const firstDartFromEmptyBoard = wasEmpty && !match.currentVisit?.darts.length && this.cameras.size === 2
      && result.reason === 'all-cameras' && result.expected === 2 && result.reports.length === 2
      && result.elapsedMs <= FIRST_DART_SYNC_MS
      && result.reports.every(report => this.cameras.has(report.deviceId) && report.tips.length === 1);
    const darts = this.tracker.ingest(result.reports, diagnostics ? (tip, reason) => {
      log('score.tip-filtered', { reason, camera: tip.deviceId.slice(0, 8), x: tip.x, y: tip.y, confidence: tip.confidence });
    } : undefined, firstDartFromEmptyBoard, candidates => this.checkExtraTips(candidates, match, result, wasEmpty, log));
    if (diagnostics && firstDartFromEmptyBoard && darts[0]?.views?.length === 2 && darts[0].cameraCount === 1) {
      log('score.first-dart-views-reconciled', { elapsedMs: result.elapsedMs });
    }
    if (diagnostics) log('score.candidates', { darts: darts.map(dart => ({ x: dart.x, y: dart.y,
      camera: dart.deviceId.slice(0, 8), confidence: dart.confidence, recognition: dart.recognition, cameras: dart.cameraCount, score: dart.score.label })) });
    let current = match;
    // If the same dart reappears, the empty sighting was unreliable. Keep the physical track.
    if (match.currentVisit?.confirmCameraMisses && this.scoringPlayerId(match)) {
      const { confirmCameraMisses: _hint, ...visit } = match.currentVisit;
      current = { ...match, currentVisit: visit };
    }
    let changed = current !== match;
    const accepted: Array<{
      dart: DartThrow; deviceId: string; frame: TipFrameRef | undefined; reports: TipReport[]; dartNumber: number; locked?: boolean;
    }> = [];
    for (const dart of darts) {
      const playerId = this.scoringPlayerId(current);
      if (!playerId) {
        log('score.dart-rejected', { reason: 'not-this-boards-turn', score: dart.score.label });
        break;
      }
      const entered = current.currentVisit?.darts.find(slot => slot.enteredSlot && slot.id &&
        slot.score.label !== 'miss' && slot.score.label === dart.score.label && !this.manualSightings.has(slot.id));
      if (entered?.id) {
        this.manualSightings.add(entered.id);
        log('score.tip-filtered', { reason: 'already-entered-manually', dartId: entered.id, score: dart.score.label });
        continue;
      }
      const before = current.currentVisit?.darts.length ?? 0;
      // A refusal is not a failure: it is not this player's turn, or the visit has no room. Either
      // way the dart stays tracked, so it is never counted twice and never silently forgotten.
      const outcome = addDartToMatch(current, playerId, {
        x: dart.x,
        y: dart.y,
        score: dart.score,
        detection: {
          expectedScorers: result.expected,
          reportingScorers: result.reports.length,
          contributingScorers: dart.cameraCount,
          winningScorer: this.opts.scorerLabel(dart.deviceId),
          winningScorerId: this.opts.scorerId(dart.deviceId),
          winningConfidence: dart.confidence,
          ...(dart.recognition && { recognition: dart.recognition }),
        },
      });
      if (!outcome.success) {
        log('score.dart-rejected', { reason: outcome.error, score: dart.score.label });
        break;
      }
      const after = outcome.match.currentVisit?.darts.length ?? 0;
      if (after === before) {
        log('score.dart-rejected', { reason: 'visit-locked', score: dart.score.label });
        break;
      }
      current = outcome.match;
      const counted = current.currentVisit!.darts[after - 1];
      accepted.push({ dart: counted, deviceId: dart.deviceId, frame: dart.frame, dartNumber: after,
        locked: outcome.locked, reports:result.reports.map(report=>({
        ...report,matchedTipIndex:dart.views?.find(view=>view.deviceId===report.deviceId)?.frame?.tipIndex,
      })) });
      changed = true;
    }

    if (changed) {
      this.opts.commit(current);
      for (const { dart, deviceId, frame, reports, dartNumber, locked } of accepted) {
        log('score.dart-counted', { dart: dartNumber, dartId: dart.id, score: dart.score.label,
          points: dart.score.points, recognition: dart.detection?.recognition, locked });
        this.opts.acceptedFrame?.(current, dart, deviceId, frame, reports);
      }
    }
    // Deliberately no submit here, however full the visit is.
  }

  private checkExtraTips(darts: ScoredDart[], match: MatchState, window: WindowResult, wasEmpty: boolean,
    log: (event: string, details?: Record<string, unknown>) => void): ScoredDart[] {
    if (!this.scoringPlayerId(match) || match.currentVisit?.locked) return darts;
    const agreed = darts.filter(dart => dart.cameraCount > 1);
    const checkExtra = wasEmpty && !match.currentVisit?.darts.length && agreed.length === 1
      && this.cameras.size === 2 && window.reason === 'all-cameras'
      && window.expected === 2 && window.reports.length === 2 && window.elapsedMs <= FIRST_DART_SYNC_MS
      && window.reports.every(report => this.cameras.has(report.deviceId));
    const within = (a: ScoredDart, b: ScoredDart, radius: number) => Math.hypot(a.x - b.x, a.y - b.y) < radius;
    let request = false;
    const accepted = darts.filter(dart => {
      const prior = this.deferredTips.find(tip => within(tip, dart, THROW_WINDOW_DART_RADIUS));
      if (prior) {
        if (dart.cameraCount === 1 && prior.deviceId === dart.deviceId) return false;
        this.deferredTips = this.deferredTips.filter(tip => tip !== prior);
        log('score.extra-tip-confirmed', { score: dart.score.label, confidence: dart.confidence });
        return true;
      }
      if (dart.cameraCount !== 1 || !checkExtra || within(agreed[0], dart, EXTRA_TIP_MIN_DISTANCE)) return true;
      // The first dart was corroborated after a single near-simultaneous report from each camera.
      // Hold an isolated additional sighting until another angle independently sees it, even
      // if the originating camera's tracker repeatedly reports the same stationary candidate.
      this.deferredTips.push(dart);
      request = true;
      log('score.extra-tip-deferred', { score: dart.score.label, confidence: dart.confidence });
      return false;
    });
    if (request) this.opts.requestExtraTipCheck?.([...this.cameras]);
    return accepted;
  }

  private onEmptyBoard(match: MatchState, log: (event: string, details?: Record<string, unknown>) => void): void {
    const filled = match.currentVisit?.darts.length ?? 0;
    // Nothing to send. This is also the guard that stops a camera pointed at an empty board from
    // playing the match by itself: submitting an empty visit does not error, it commits three
    // misses and advances the turn.
    if (filled === 0) {
      log('score.takeout-ignored', { reason: 'empty-visit' });
      return;
    }
    if (!this.scoringPlayerId(match)) {
      log('score.takeout-ignored', { reason: 'not-this-boards-turn', darts: filled });
      return;
    }

    if (pendingCheckout(match)) { log('score.takeout-awaiting-round-start', { reason: 'checkout' }); return; }
    const requiredDarts = this.armThreshold(match);
    if (filled < requiredDarts || (this.deferredTips.length > 0 && !match.currentVisit?.locked)) {
      log('score.takeout-awaiting-confirmation', { darts: filled, requiredDarts });
      const visit = match.currentVisit!;
      if (!visit.confirmCameraMisses && visit.darts.some(dart => dart.detection)) {
        this.opts.commit({ ...match, currentVisit: { ...visit, confirmCameraMisses: true } });
      }
      return;
    }

    const submitted = submitVisitToMatch(match);
    if (!submitted.success) {
      log('score.takeout-ignored', { reason: submitted.error, darts: filled });
      return;
    }
    this.opts.commit(submitted.match);
    log('score.takeout-submitted', { darts: filled });
  }

  private syncVisit(): void {
    const match = this.opts.getMatch();
    const mark = match ? turnKeyOf(match) : null;
    if (mark === this.visitMark) return;
    const first = this.visitMark === null;
    this.visitMark = mark;
    this.clearanceChecks.clear();
    this.tracker.reset();
    this.manualSightings.clear();
    this.deferredTips = [];
    if (first && match?.currentVisit && this.scoringPlayerId(match)) {
      // On a restored match the scoring session starts after some of its darts were accepted.
      for (const dart of match.currentVisit.darts) {
        if (!dart.detection) continue;
        const device = [...this.cameras].find(id => this.opts.scorerId(id) === dart.detection!.winningScorerId);
        const [x, y] = dart.detection.originalTip ?? [dart.x, dart.y];
        this.tracker.remember(x, y, dart.detection.winningConfidence, device);
      }
    }
  }

  // ============================================================
  // Who, and when
  // ============================================================

  private playableMatch(): MatchState | null {
    const match = this.opts.getMatch();
    if (!match || match.status !== 'in_progress') return null;
    if (match.players.length === 0) return null;
    if (match.manualScoringBoards?.includes(this.opts.ownerPlayerIds[0])) return null;
    return match;
  }

  /**
   * Whose darts these are, or null when they are nobody's.
   *
   * A camera watches one board, and a board is one user's — so it scores whenever any of that
   * user's players is up, and never otherwise. A user holding every player therefore scores for
   * whoever is up, which is what a single-board match looks like from here; it needs no case of its
   * own, because owning all of them is not a different rule from owning some.
   */
  private scoringPlayerId(match: MatchState): string | null {
    const current = match.players[match.currentPlayerIndex];
    if (!current) return null;
    return this.opts.ownerPlayerIds.includes(current.id) ? current.id : null;
  }

  /**
   * How many darts must be in the visit before an empty board is believed to be a takeout.
   *
   * One camera has to be wrong about two darts at once, so it arms at two. With several cameras an
   * empty board they all agree on is strong enough that one dart is enough. A visit the mode has
   * locked — nothing more may be thrown into it — arms at one either way, because a player in that
   * position pulls their darts early.
   *
   * `locked` is the whole question, and it is the mode's answer. This used to re-derive x01's bust
   * arithmetic here, which meant the camera layer knew what a double-out was.
   */
  private armThreshold(match: MatchState): number {
    if (match.currentVisit?.locked) return 1;
    return this.cameras.size <= 1 ? 2 : 1;
  }
}
