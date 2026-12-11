import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { BOARD_CENTER } from '../../src/shared/scoring';
import { ScoringSession } from '../../src/server/scoring/session';
import { THROW_WINDOW_MAX_MS } from '../../src/server/scoring/throwWindow';
import { submitVisitToMatch } from '../../src/server/match';
import type { MatchState } from '../../src/shared/types';
import type { BoardTip } from '../../src/shared/vision/types';
import { makeMatch } from '../helpers';

// ============================================================
// Helpers
// ============================================================

function polar(radiusUnits: number, bearingDeg: number): [number, number] {
  const theta = (bearingDeg * Math.PI) / 180;
  return [
    Math.round(BOARD_CENTER + radiusUnits * Math.sin(theta)),
    Math.round(BOARD_CENTER + radiusUnits * Math.cos(theta)),
  ];
}

function tip(at: [number, number], confidence = 0.9): BoardTip {
  return { x: at[0], y: at[1], confidence };
}

const T20 = polar(226_000, 0);
const T20_GROUP: [number, number][] = [polar(226_000, -6), polar(226_000, 0), polar(232_000, 6)];
const S20 = polar(150_000, 0);
const D20 = polar(365_000, 0);
const S1 = polar(150_000, 18);

/** What each test camera calls itself. */
const SCORER_NAMES: Record<string, string> = { 'cam-a': 'Left', 'cam-b': 'Right' };

/**
 * A live match plus a session watching it, wired the way the server wires them: the session
 * re-resolves the match every time, and commits replace it.
 */
/**
 * `owner` is the players the frontend behind these cameras controls. The default is **both** of
 * `makeMatch`'s players — one user holding the whole roster, which is what a single-board match is.
 * An empty list is a frontend that holds none, and scores nothing.
 */
function harness(overrides: Parameters<typeof makeMatch>[0] = {}, owner: string[] = ['p1', 'p2']) {
  let match = makeMatch({ ...overrides });
  const commits: MatchState[] = [];
  const requestExtraTipCheck = vi.fn();
  const commit = vi.fn((next: MatchState) => {
    match = next;
    commits.push(next);
  });
  const session = new ScoringSession({
    getMatch: () => match,
    ownerPlayerIds: owner,
    commit,
    scorerLabel: (deviceId) => SCORER_NAMES[deviceId] ?? '',
    scorerId: (deviceId) => `public-${deviceId}`,
    requestExtraTipCheck,
  });
  session.setCameraActive('cam-a', true);

  return {
    session,
    commits,
    commit,
    requestExtraTipCheck,
    get match() {
      return match;
    },
    /** One inference from one camera, closing the window synchronously while it is the only one. */
    see(deviceId: string, ...tips: BoardTip[]) {
      session.addTips(deviceId, tips);
    },
    /** What a human pressing Submit in the UI does. */
    confirmEmpty() {const next=session.confirmEmpty(match);if(next)match=next;return Boolean(next);},
    manualSubmit() {
      const result = submitVisitToMatch(match);
      if (result.success) match = session.afterManualSubmit(match, result.match);
    },
    labels() {
      return (match.currentVisit?.darts ?? []).map((d) => d.score.label);
    },
  };
}

// ============================================================
// Darts in
// ============================================================

describe('ScoringSession — darts', () => {
  it('turns a throw into darts in the current visit', () => {
    const h = harness();
    h.see('cam-a', ...T20_GROUP.map((p) => tip(p)));
    expect(h.labels()).toEqual(['T20', 'T20', 'T20']);
    expect(h.commits).toHaveLength(1);
  });

  it('does not count darts that are still in the board on the next inference', () => {
    const h = harness();
    h.see('cam-a', tip(T20));
    h.see('cam-a', tip(T20));
    h.see('cam-a', tip(T20));
    expect(h.labels()).toEqual(['T20']);
  });

  it('never adds a fourth dart', () => {
    const h = harness();
    h.see('cam-a', ...T20_GROUP.map((p) => tip(p)));
    h.see('cam-a', ...T20_GROUP.map((p) => tip(p)), tip(S1));
    expect(h.labels()).toHaveLength(3);
  });

  it('ignores a device that has not declared its camera', () => {
    const h = harness();
    h.see('cam-ghost', tip(T20));
    expect(h.match.currentVisit).toBeUndefined();
  });

  it('does nothing when the match is not in progress', () => {
    const h = harness({ status: 'finished' });
    h.see('cam-a', tip(T20));
    expect(h.commits).toHaveLength(0);
  });
});

describe('ScoringSession — failed writes and camera changes', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('retries a transient persistence failure from the window timer without losing or doubling the dart', () => {
    const h = harness();
    h.session.setCameraActive('cam-b', true);
    h.commit.mockImplementationOnce(() => { throw new Error('test persistence failure'); });
    h.see('cam-a', tip(T20));
    vi.advanceTimersByTime(THROW_WINDOW_MAX_MS);
    expect(h.labels()).toEqual([]);
    expect(h.session.trackedDarts).toBe(0);
    vi.advanceTimersByTime(200);
    expect(h.labels()).toEqual(['T20']);
    expect(h.session.trackedDarts).toBe(1);
    h.see('cam-a', tip(T20));
    h.see('cam-b', tip(T20));
    expect(h.commit).toHaveBeenCalledTimes(2);
  });

  it('does not replay a failed camera window after a manual advance', () => {
    const h = harness();
    h.commit.mockImplementationOnce(() => { throw new Error('test persistence failure'); });
    h.see('cam-a', tip(T20));
    h.manualSubmit();
    vi.advanceTimersByTime(500);
    expect(h.labels()).toEqual([]);
    expect(h.commit).toHaveBeenCalledTimes(1);
  });

  it('commits the failed observation before processing a newer camera report', () => {
    const h = harness();
    h.commit.mockImplementationOnce(() => { throw new Error('test persistence failure'); });
    h.see('cam-a', tip(T20));
    h.see('cam-a', tip(T20), tip(S20));
    expect(h.labels()).toEqual([]);
    vi.advanceTimersByTime(200);
    expect(h.labels()).toEqual(['T20', 'S20']);
    expect(h.commits).toHaveLength(2);
  });

  it('does not retry after the commit updated the match and a subsequent callback failed', () => {
    const h = harness();
    const commit = h.commit.getMockImplementation()!;
    h.commit.mockImplementationOnce(next => {
      commit(next);
      throw new Error('test post-commit failure');
    });
    h.see('cam-a', tip(T20));
    vi.advanceTimersByTime(700);
    h.see('cam-a', tip(T20));
    expect(h.labels()).toEqual(['T20']);
    expect(h.commit).toHaveBeenCalledTimes(1);
  });

  it('bounds retries and leaves the board ready for a fresh observation', () => {
    const h = harness();
    for (let attempt = 0; attempt < 3; attempt++) {
      h.commit.mockImplementationOnce(() => { throw new Error('test persistence failure'); });
    }
    h.see('cam-a', tip(T20));
    vi.advanceTimersByTime(1000);
    expect(h.labels()).toEqual([]);
    expect(h.session.trackedDarts).toBe(0);
    expect(h.commit).toHaveBeenCalledTimes(3);
    h.see('cam-a', tip(T20));
    expect(h.labels()).toEqual(['T20']);
    expect(h.commit).toHaveBeenCalledTimes(4);
  });

  it('discards the departing camera’s observation and keeps waiting for the active camera', () => {
    const h = harness();
    h.session.setCameraActive('cam-b', true);
    h.see('cam-b', tip(T20, .99));
    h.session.setCameraActive('cam-b', false);
    expect(h.labels()).toEqual([]);
    h.see('cam-a', tip(S20));
    expect(h.labels()).toEqual(['S20']);
    expect(h.match.currentVisit?.darts[0].detection?.winningScorerId).toBe('public-cam-a');
  });

  it('evaluates a replacement roster before closing the window', () => {
    const h = harness();
    h.session.setCameras(['cam-a', 'cam-b']);
    h.see('cam-a', tip(T20, .9));
    h.session.setCameras(['cam-a', 'cam-c']);
    expect(h.labels()).toEqual([]);
    h.see('cam-c', tip(T20, .99));
    expect(h.labels()).toEqual(['T20']);
    expect(h.match.currentVisit?.darts[0].detection?.winningScorerId).toBe('public-cam-c');
  });
});

describe('ScoringSession — detection record', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function detections(match: MatchState) {
    return (match.currentVisit?.darts ?? []).map((d) => d.detection);
  }

  it('records a lone scorer as the whole window', () => {
    const h = harness();
    h.see('cam-a', tip(T20));
    expect(detections(h.match)).toEqual([
      { expectedScorers: 1, reportingScorers: 1, contributingScorers: 1, winningScorer: 'Left', winningScorerId: 'public-cam-a', winningConfidence: 0.9 },
    ]);
  });

  it('names the scorer with the most confident tip when two agree', () => {
    const h = harness();
    h.session.setCameraActive('cam-b', true);
    h.see('cam-a', tip(T20, 0.8));
    h.see('cam-b', tip(T20, 0.95));
    expect(detections(h.match)).toEqual([
      { expectedScorers: 2, reportingScorers: 2, contributingScorers: 2, winningScorer: 'Right', winningScorerId: 'public-cam-b', winningConfidence: 0.95 },
    ]);
  });

  it.each([
    { left: [444_000, 765_000], right: [457_000, 798_000], elapsed: 240, score: 'S20' },
    { left: [880_000, 672_000], right: [908_000, 705_000], elapsed: 95, score: 'miss' },
  ] as const)('scores disputed first-dart observations as one $score after both views confirmed an empty board', ({ left, right, elapsed, score }) => {
    vi.useFakeTimers();
    const h = harness();
    h.session.setCameraActive('cam-b', true);
    h.see('cam-a');
    h.see('cam-b');
    const a = { x: left[0], y: left[1], confidence: 0.9 };
    const b = { x: right[0], y: right[1], confidence: 0.99 };
    h.see('cam-a', a);
    vi.advanceTimersByTime(elapsed);
    h.see('cam-b', b);
    expect(h.labels()).toEqual([score]);
    expect(detections(h.match)).toMatchObject([{ reportingScorers: 2, contributingScorers: 1, winningScorer: 'Right' }]);
    h.see('cam-a', a);
    h.see('cam-b', b);
    expect(h.labels()).toEqual([score]);
    expect(h.session.trackedDarts).toBe(1);
  });

  it('keeps distinct tips when a camera observes both spots after takeout', () => {
    const h = harness();
    const nearby = tip([T20[0] + 43_000, T20[1]]);
    h.session.setCameraActive('cam-b', true);
    h.see('cam-a');
    h.see('cam-b');
    h.see('cam-a', tip(T20), nearby);
    h.see('cam-b', nearby);
    expect(h.labels()).toHaveLength(2);
    expect(detections(h.match).map(entry => entry?.contributingScorers)).toEqual([2, 1]);
  });

  it.each([false, true])('rechecks a distant extra after the first corroborated dart (second view: %s)', corroborated => {
    vi.useFakeTimers();
    const h = harness();
    const hit = tip([640_000, 523_000], 0.96);
    const extra = tip([755_000, 767_000], 0.95);
    h.session.setCameraActive('cam-b', true);
    h.see('cam-a'); h.see('cam-b');
    h.see('cam-a', hit);
    vi.advanceTimersByTime(256);
    h.see('cam-b', tip([641_000, 526_000]), extra);
    expect(h.labels()).toEqual(['S13']);
    expect(h.requestExtraTipCheck).toHaveBeenCalledExactlyOnceWith(['cam-a', 'cam-b']);

    h.see('cam-b', hit, extra);
    h.see('cam-a', hit, ...(corroborated ? [extra] : []));
    expect(h.labels()).toEqual(corroborated ? ['S13', 'D18'] : ['S13']);
    h.see('cam-a'); h.see('cam-b');
    expect(h.match.visits).toHaveLength(corroborated ? 1 : 0);
    expect(h.match.currentVisit?.confirmCameraMisses).toBe(corroborated ? undefined : true);
    expect(h.requestExtraTipCheck).toHaveBeenCalledTimes(1);
  });

  it.each(['missing empty confirmation', 'slow report', 'large offset'])('does not use the wider first-dart pairing with %s', (condition) => {
    vi.useFakeTimers();
    const h = harness();
    h.session.setCameraActive('cam-b', true);
    if (condition !== 'missing empty confirmation') {
      h.see('cam-a');
      h.see('cam-b');
    }
    h.see('cam-a', tip([444_000, 765_000]));
    if (condition === 'slow report') vi.advanceTimersByTime(310);
    h.see('cam-b', tip(condition === 'large offset' ? T20 : [457_000, 798_000]));
    expect(h.labels()).toHaveLength(2);
  });

  it('counts a scorer that reported but did not see the dart as reporting, not contributing', () => {
    const h = harness();
    h.session.setCameraActive('cam-b', true);
    h.see('cam-a', tip(T20), tip(S1));
    h.see('cam-b', tip(T20));
    const s1 = h.match.currentVisit!.darts.find((d) => d.score.label === 'S1');
    expect(s1?.detection).toEqual(
      { expectedScorers: 2, reportingScorers: 2, contributingScorers: 1, winningScorer: 'Left', winningScorerId: 'public-cam-a', winningConfidence: 0.9 },
    );
  });

  it('shows a window that closed on its timeout as fewer reporting than expected', () => {
    vi.useFakeTimers();
    const h = harness();
    h.session.setCameraActive('cam-b', true);
    h.see('cam-a', tip(T20));
    expect(h.match.currentVisit).toBeUndefined(); // still waiting for cam-b

    vi.advanceTimersByTime(THROW_WINDOW_MAX_MS);
    expect(detections(h.match)).toEqual([
      { expectedScorers: 2, reportingScorers: 1, contributingScorers: 1, winningScorer: 'Left', winningScorerId: 'public-cam-a', winningConfidence: 0.9 },
    ]);
  });

  it('counts the scorers active when the window opened, even one that stops before reporting', () => {
    const h = harness();
    h.session.setCameraActive('cam-b', true);
    h.see('cam-a', tip(T20));
    h.session.setCameraActive('cam-b', false); // releases the window at once
    expect(detections(h.match)).toEqual([
      { expectedScorers: 2, reportingScorers: 1, contributingScorers: 1, winningScorer: 'Left', winningScorerId: 'public-cam-a', winningConfidence: 0.9 },
    ]);
  });

  it('counts a scorer that starts while the window is open, so reporting never exceeds expected', () => {
    const h = harness();
    h.session.setCameraActive('cam-b', true);
    h.see('cam-a', tip(T20));
    h.session.setCameraActive('cam-c', true);
    h.see('cam-b', tip(T20));
    h.see('cam-c', tip(T20));
    expect(detections(h.match)).toEqual([
      { expectedScorers: 3, reportingScorers: 3, contributingScorers: 3, winningScorer: 'Left', winningScorerId: 'public-cam-a', winningConfidence: 0.9 },
    ]);
  });

  it('is a snapshot: a later sighting by another scorer leaves it alone', () => {
    vi.useFakeTimers();
    const h = harness();
    h.session.setCameraActive('cam-b', true);
    h.see('cam-a', tip(T20));
    vi.advanceTimersByTime(THROW_WINDOW_MAX_MS);

    h.see('cam-a', tip(T20));
    h.see('cam-b', tip(T20, 0.99));
    expect(detections(h.match)).toEqual([
      { expectedScorers: 2, reportingScorers: 1, contributingScorers: 1, winningScorer: 'Left', winningScorerId: 'public-cam-a', winningConfidence: 0.9 },
    ]);
  });

  it('survives into the submitted visit, and a padded miss has none', () => {
    const h = harness();
    h.see('cam-a', tip(T20));
    h.manualSubmit();
    const [dart, miss] = h.match.visits[0].darts;
    expect(dart.detection?.winningScorer).toBe('Left');
    expect(miss.score.label).toBe('miss');
    expect(miss.detection).toBeUndefined();
  });
});

describe('ScoringSession — whose darts', () => {
  it('scores for the player who is up, when that player is its own', () => {
    const h = harness({ currentPlayerIndex: 0 }, ['p1']);
    h.see('cam-a', tip(T20));
    expect(h.match.currentVisit?.playerId).toBe('p1');
  });

  it('scores for any of its own players, so a user holding two of them scores for both turns', () => {
    // One board, two players standing at it. A user holding the whole roster is the same rule taken
    // to its end, and is what a single-board match looks like from here.
    const h = harness({ currentPlayerIndex: 1 }, ['p1', 'p2']);
    h.see('cam-a', tip(T20));
    expect(h.match.currentVisit?.playerId).toBe('p2');
  });

  it('refuses to score when it is somebody else\'s turn', () => {
    const h = harness({ currentPlayerIndex: 1 }, ['p1']);
    h.see('cam-a', tip(T20));
    expect(h.match.currentVisit).toBeUndefined();
    expect(h.commits).toHaveLength(0);
  });

  it('still tracks a dart it was not allowed to score, so it is not offered later', () => {
    const h = harness({ currentPlayerIndex: 1 }, ['p1']);
    h.see('cam-a', tip(T20));
    expect(h.session.trackedDarts).toBe(1);
  });

  it('refuses to score for an owner with no player', () => {
    const h = harness({}, []);
    h.see('cam-a', tip(T20));
    expect(h.commits).toHaveLength(0);
  });
});

// ============================================================
// Takeout
// ============================================================

describe('ScoringSession — takeout', () => {
  it('finishes the match when camera takeout commits visit 500 without a winner', () => {
    const visits = Array.from({ length: 499 }, (_, index) => ({
      darts: [], playerId: 'p1', visitNumber: index + 1, voided: false,
    }));
    const h = harness({ visits });
    h.see('cam-a', ...T20_GROUP.map((p) => tip(p)));
    h.see('cam-a');
    expect(h.match.status).toBe('finished');
    expect(h.match.visits).toHaveLength(500);
    expect(h.match.winnerId).toBeNull();
    h.see('cam-a', ...T20_GROUP.map((p) => tip(p)));
    expect(h.match.currentVisit).toBeUndefined();
    expect(h.match.visits).toHaveLength(500);
  });

  it('submits the visit when the darts come out', () => {
    const h = harness();
    h.see('cam-a', ...T20_GROUP.map((p) => tip(p)));
    expect(h.match.visits).toHaveLength(0);

    h.see('cam-a'); // empty board
    expect(h.match.visits).toHaveLength(1);
    expect(h.match.visits[0].darts.map((d) => d.score.label)).toEqual(['T20', 'T20', 'T20']);
    expect(h.match.currentVisit).toBeUndefined();
  });

  it('does NOT submit a full visit while the darts are still in the board', () => {
    const h = harness();
    h.see('cam-a', ...T20_GROUP.map((p) => tip(p)));
    h.see('cam-a', ...T20_GROUP.map((p) => tip(p)));
    expect(h.match.visits).toHaveLength(0);
    expect(h.labels()).toHaveLength(3);
  });

  it('never submits an empty visit — a camera on an empty board does not play the match', () => {
    const h = harness();
    for (let i = 0; i < 20; i++) h.see('cam-a');
    expect(h.match.visits).toHaveLength(0);
    expect(h.match.currentPlayerIndex).toBe(0);
    expect(h.commits).toHaveLength(0);
  });

  it('two empty windows in a row still produce one submit', () => {
    const h = harness();
    h.see('cam-a', ...T20_GROUP.map((p) => tip(p)));
    h.see('cam-a');
    h.see('cam-a');
    h.see('cam-a');
    expect(h.match.visits).toHaveLength(1);
  });

  it('arms at two darts with one camera', () => {
    const h = harness();
    h.see('cam-a', tip(T20));
    h.see('cam-a'); // one dart is not enough to believe an empty board
    expect(h.match.visits).toHaveLength(0);

    h.see('cam-a', tip(T20), tip(S1));
    h.see('cam-a');
    expect(h.match.visits).toHaveLength(1);
  });

  it('arms at one dart with two cameras agreeing', () => {
    const h = harness();
    h.session.setCameraActive('cam-b', true);
    h.see('cam-a', tip(T20));
    h.see('cam-b', tip(T20));
    expect(h.labels()).toEqual(['T20']);

    h.see('cam-a');
    expect(h.match.visits).toHaveLength(0); // one camera's word is not enough
    h.see('cam-b');
    expect(h.match.visits).toHaveLength(1);
  });

  it('arms at one dart once the visit is locked by a checkout', () => {
    const h = harness({ settings: { mode: 'x01', doubleIn: false, doubleOut: true, startScore: 40 } });
    h.see('cam-a', tip(D20));
    expect(h.match.currentVisit?.locked).toBe(true);

    h.see('cam-a');
    // The checkout won the leg, so it is that leg's last visit rather than a loose one.
    expect(h.match.visits).toHaveLength(0);
    expect(h.match.legs[0].visits).toHaveLength(1);
    expect(h.match.status).toBe('finished');
    expect(h.match.winnerId).toBe('p1');
  });

  it('arms at one dart when the visit is already arithmetically bust', () => {
    // 21 left, a single 20 leaves 1 — bust, and the player pulls early.
    const h = harness({ settings: { mode: 'x01', doubleIn: false, doubleOut: true, startScore: 21 } });
    h.see('cam-a', tip(S20));
    expect(h.labels()).toEqual(['S20']);

    h.see('cam-a');
    expect(h.match.visits).toHaveLength(1);
    expect(h.match.visits[0].voided).toBe(true);
    expect(h.match.currentPlayerIndex).toBe(1);
  });

  it('does not take a single camera\'s word for an empty board when two are watching', () => {
    const h = harness();
    h.session.setCameraActive('cam-b', true);
    h.see('cam-a', tip(T20));
    h.see('cam-b', tip(T20));
    h.see('cam-a', tip(T20)); // cam-a still sees it
    h.see('cam-b'); // cam-b lost the board
    expect(h.match.visits).toHaveLength(0);
  });

  it('a camera that goes away releases the visit it was holding open', () => {
    const h = harness();
    h.session.setCameraActive('cam-b', true);
    h.see('cam-a', tip(T20));
    h.see('cam-b', tip(T20));
    h.see('cam-a', tip(S1));
    h.see('cam-b', tip(S1));
    expect(h.labels()).toEqual(['T20', 'S1']);

    // The board is cleared, but cam-b's phone has gone to sleep and its report never arrives.
    h.see('cam-a');
    expect(h.match.visits).toHaveLength(0);

    // Once it is gone for good the window it was blocking closes, and unanimity is now a claim
    // about cam-a alone — which has already said the board is empty.
    h.session.setCameraActive('cam-b', false);
    expect(h.match.visits).toHaveLength(1);
  });
});

// ============================================================
// Living alongside the human
// ============================================================

describe('ScoringSession — alongside manual scoring', () => {
  it('an early manual submit waits for a cleared board before scoring for the next player', () => {
    const h = harness();
    h.see('cam-a', ...T20_GROUP.map((p) => tip(p)));
    h.manualSubmit();
    expect(h.match.currentPlayerIndex).toBe(1);

    h.see('cam-a', ...T20_GROUP.map((p) => tip(p)));
    expect(h.labels()).toEqual([]);
    expect(h.match.cameraBoardsAwaitingClear).toEqual(['p1']);
    h.see('cam-a');
    h.see('cam-a', ...T20_GROUP.map((p) => tip(p)));
    expect(h.match.currentVisit?.playerId).toBe('p2');
    expect(h.labels()).toEqual(['T20', 'T20', 'T20']);
  });

  it('a manually submitted bust also waits for the darts to be removed', () => {
    // A bust ends the visit through the ordinary rules rather than through a takeout.
    const h = harness({ settings: { mode: 'x01', doubleIn: false, doubleOut: true, startScore: 121 } });
    h.see('cam-a', ...T20_GROUP.map((p) => tip(p))); // 180 into 121 — bust
    h.manualSubmit();
    expect(h.match.visits[0].voided).toBe(true);

    h.see('cam-a', tip(T20_GROUP[0]));
    expect(h.labels()).toEqual([]);
    h.see('cam-a');
    h.see('cam-a', tip(T20_GROUP[0]));
    expect(h.match.currentVisit?.playerId).toBe('p2');
    expect(h.labels()).toEqual(['T20']);
  });

  it('an empty board it did not believe leaves the tracking alone', () => {
    const h = harness();
    h.see('cam-a', tip(T20));
    h.see('cam-a'); // one dart is below the arm threshold, so nothing is submitted
    expect(h.match.visits).toHaveLength(0);
    // The visit did not end, so neither did the tracking. Forgetting the dart here would mean
    // believing a read we have just refused to believe.
    expect(h.session.trackedDarts).toBe(1);
    expect(h.match.currentVisit?.confirmCameraMisses).toBe(true);

    // Which matters because the likely explanation is that the dart is still in the board and this
    // one inference missed it. The next one sees it again, and it must not score twice.
    h.see('cam-a', tip(T20));
    expect(h.labels()).toEqual(['T20']);
    expect(h.match.currentVisit?.confirmCameraMisses).toBeUndefined();
  });

  it('after a manual submit and a real takeout, the next player scores normally', () => {
    const h = harness();
    h.see('cam-a', ...T20_GROUP.map((p) => tip(p)));
    h.manualSubmit();
    h.see('cam-a'); // board cleared, and the new visit has nothing to submit
    expect(h.match.visits).toHaveLength(1);

    h.see('cam-a', tip(S20));
    expect(h.match.currentVisit?.playerId).toBe('p2');
    expect(h.labels()).toEqual(['S20']);
  });

  it('a corrected dart is not re-added by the camera that misread it', () => {
    const h = harness();
    h.see('cam-a', tip(T20));
    // The scorer decides it was actually an S20 and fixes it by hand: undo, then enter the right
    // one. The physical dart is still in the board and still tracked.
    const undone = { ...h.match, currentVisit: undefined };
    h.commits.push(undone);

    h.see('cam-a', tip(T20));
    expect(h.session.trackedDarts).toBe(1);
  });
});

describe('ScoringSession — verified empty at checkout confirmation', () => {
  it.each([false,true])('preserves the two-camera empty quorum unless a new nonempty report is pending (%s)', nonempty => {
    const h = harness({localMatch:true,settings:{startScore:40,doubleOut:true,legsToWinSet:2}});
    h.session.setCameraActive('cam-b',true);
    h.see('cam-a',tip(D20));h.see('cam-b',tip(D20));
    expect(h.match.currentVisit?.locked).toBe(true);
    h.see('cam-a');h.see('cam-b');
    expect(h.match.currentVisit?.locked).toBe(true);
    h.see('cam-a',...(nonempty?[tip(D20)]:[]));
    h.manualSubmit();
    expect(h.match.legs).toHaveLength(1);
    expect(h.match.cameraBoardsAwaitingClear?.includes('p1')??false).toBe(nonempty);
    h.session.stop();
  });
});

it('explicit empty confirmation removes only its waiting flag, discards pending windows and suppresses known false tips',()=>{
 const h=harness();h.see('cam-a',tip(T20));h.manualSubmit();
 h.see('cam-a',tip(T20));
 const points=h.match.visits;
 expect(h.confirmEmpty()).toBe(true);expect(h.match.visits).toBe(points);
 expect(h.match.cameraBoardsAwaitingClear).toEqual([]);
 h.see('cam-a',tip(T20));expect(h.labels()).toEqual([]);
 h.see('cam-a',tip(T20),tip(S1));expect(h.labels()).toEqual(['S1']);
 expect(h.confirmEmpty()).toBe(false);h.session.stop();
});
