import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { WebSocket } from 'ws';
import { handleMessage, registerClient, removeClient } from '../../src/server/wsHandler';
import { resetDeviceRegistry } from '../../src/server/devices';
import { resetScoringSessions } from '../../src/server/scoring/store';
import { releaseRateLimit } from '../../src/server/rateLimit';
import { turnKeyOf } from '../../src/shared/matchFormat';
import { BOARD_CENTER } from '../../src/shared/scoring';
import { validateTips } from '../../src/server/validation';
import type { MatchState } from '../../src/shared/types';
import type { ServerMessage } from '../../src/shared/protocol';
import type { BoardTip } from '../../src/shared/vision/types';
import '../helpers'; // registers the x01 mode

// ============================================================
// Harness
// ============================================================

let sessionCounter = 0;
const openSockets: WebSocket[] = [];

function connect() {
  const sessionId = `s${++sessionCounter}`;
  const received: ServerMessage[] = [];
  const ws = {
    readyState: 1,
    OPEN: 1,
    send: (raw: string) => received.push(JSON.parse(raw)),
  } as unknown as WebSocket;

  registerClient(ws, { sessionId, lobbyId: null, matchId: null, isSpectator: false, deviceId: null });
  openSockets.push(ws);

  return {
    ws,
    sessionId,
    received,
    send(msg: object) {
      releaseRateLimit(sessionId, null);
      handleMessage(ws, JSON.stringify(msg));
    },
    last<T extends ServerMessage['type']>(type: T) {
      const hits = received.filter((m) => m.type === type);
      return hits[hits.length - 1] as Extract<ServerMessage, { type: T }> | undefined;
    },
  };
}

type Conn = ReturnType<typeof connect>;

/** Pair a scoring device to a frontend connection and grab it for that session. */
function pairTo(frontend: Conn) {
  frontend.send({ type: 'create_pairing_code' });
  const code = frontend.last('pairing_code')!.code;

  const scorer = connect();
  scorer.send({ type: 'scorer_pair', code });
  const { deviceId, token } = scorer.last('scorer_paired')!;
  const { tokenHash } = frontend.last('device_paired')!;
  frontend.send({ type: 'activate_devices', devices: [{ deviceId, tokenHash, grabbedAt: 1 }] });

  return { scorer, deviceId, token, tokenHash };
}

/**
 * A frontend, a scoring device paired to it, and a match the frontend is playing in — built
 * through the real handlers, so the client bookkeeping is the real bookkeeping.
 *
 * `startScore` must be a legal one (101–999); anything else is silently ignored by validateSettings
 * and the match quietly starts at 501.
 */
function setup(options: { oneBoard?: boolean; startScore?: number; reverseOrder?: boolean } = {}) {
  const oneBoard = options.oneBoard !== false;
  const frontend = connect();
  const { scorer, deviceId, token, tokenHash } = pairTo(frontend);

  frontend.send({ type: 'create_lobby', acceptsJoins: !oneBoard });
  frontend.send({ type: 'add_local_player', playerName: 'Alice' });

  let opponent: Conn | null = null;
  if (oneBoard) {
    frontend.send({ type: 'add_local_player', playerName: 'Bob' });
  } else {
    // Two boards means two users, so the opponent needs a connection of their own.
    const inviteCode = frontend.last('lobby_state')!.lobby.inviteCode!;
    opponent = connect();
    opponent.send({ type: 'join_lobby', inviteCode });
    opponent.send({ type: 'add_local_player', playerName: 'Bob' });
  }

  if (options.reverseOrder) {
    const second = frontend.last('lobby_state')!.lobby.players[1];
    frontend.send({ type: 'reorder_player', playerId: second.id, direction: 'up' });
  }
  if (options.startScore) {
    frontend.send({
      type: 'update_settings',
      settings: { mode: 'x01', modeSettings: { startScore: options.startScore, doubleIn: false, doubleOut: true } },
    });
  }
  frontend.send({ type: 'start_match' });

  const match = () => frontend.last('match_state')?.match ?? frontend.last('match_started')!.match;

  scorer.send({ type: 'scorer_camera', active: true });

  return { frontend, opponent, scorer, deviceId, token, tokenHash, match };
}

function tips(scorer: Conn, ...points: [number, number][]) {
  scorer.send({
    type: 'scorer_tips',
    tips: points.map(([x, y]): BoardTip => ({ x, y, confidence: 0.9 })),
  });
}

function polar(radiusUnits: number, bearingDeg: number): [number, number] {
  const theta = (bearingDeg * Math.PI) / 180;
  return [
    Math.round(BOARD_CENTER + radiusUnits * Math.sin(theta)),
    Math.round(BOARD_CENTER + radiusUnits * Math.cos(theta)),
  ];
}

const T20_GROUP: [number, number][] = [polar(226_000, -6), polar(226_000, 0), polar(232_000, 6)];
const T20 = polar(226_000, 0);
const DB: [number, number] = [BOARD_CENTER, BOARD_CENTER];

function visitLabels(match: MatchState): string[] {
  return (match.currentVisit?.darts ?? []).map((d) => d.score.label);
}

beforeEach(() => {
  resetDeviceRegistry();
  resetScoringSessions();
});

afterEach(() => {
  for (const ws of openSockets.splice(0)) removeClient(ws);
  resetDeviceRegistry();
  resetScoringSessions();
});

// ============================================================
// The path that works
// ============================================================

describe('camera darts', () => {
  it('preserves verified recognition metadata only from the winning camera', () => {
    const { frontend, scorer, match } = setup();
    const other = pairTo(frontend).scorer;
    other.send({ type: 'scorer_camera', active: true });
    const [x, y] = T20;
    const recognition = { model: 's_1280', confidence: 0.94, tipDetector: 'deepdarts_d2', tipDetectorQueried: true, tipConfidence: 0.81 };
    scorer.send({ type: 'scorer_tips', tips: [{ x, y, confidence: 0.9,
      recognition: { model: 's_960', confidence: 0.9 } }] });
    other.send({ type: 'scorer_tips', tips: [{ x, y, confidence: 0.94, recognition: { ...recognition, token: 'private' } }] });
    expect(visitLabels(match())).toEqual(['T20']);
    expect(match().currentVisit!.darts[0].detection).toMatchObject({ winningConfidence: 0.94, recognition });
    expect(match().currentVisit!.darts[0].detection?.recognition).toEqual(recognition);
    expect(validateTips([{ x, y, confidence: 0.9, recognition: { model: '<bad>', confidence: 20 } }]))
      .toEqual([{ x, y, confidence: 0.9 }]);
    expect(validateTips([{ x, y, confidence: 0.9, recognition: { ...recognition, tipConfidence: 2 } }])?.[0].recognition)
      .toEqual({ model: 's_1280', confidence: 0.94, tipDetector: 'deepdarts_d2', tipDetectorQueried: true });
  });

  it('only asks the active cameras of this board to recheck a disputed extra tip', () => {
    const { frontend, scorer, match } = setup();
    const other = pairTo(frontend).scorer;
    other.send({ type: 'scorer_camera', active: true });
    const idle = pairTo(frontend).scorer;
    tips(scorer); tips(other);
    tips(scorer, [640_000, 523_000]);
    tips(other, [641_000, 525_000], [755_000, 767_000]);
    expect(visitLabels(match())).toEqual(['S13']);
    expect(scorer.last('scorer_extra_tip_check')).toEqual({ type: 'scorer_extra_tip_check' });
    expect(other.last('scorer_extra_tip_check')).toEqual({ type: 'scorer_extra_tip_check' });
    expect(idle.last('scorer_extra_tip_check')).toBeUndefined();
  });

  it('switches to manual input without counting queued or recovering camera tips', () => {
    vi.useFakeTimers();
    try {
      const { frontend, scorer, match } = setup();
      const other = pairTo(frontend).scorer;
      other.send({ type: 'scorer_camera', active: true });
      tips(scorer, T20);
      expect(visitLabels(match())).toEqual([]);

      const setManual = (manual: boolean) => frontend.send({
        type: 'set_manual_scoring', manual, expectedTurn: turnKeyOf(match()),
      });
      setManual(true);
      vi.advanceTimersByTime(800);
      expect(visitLabels(match())).toEqual([]);
      expect(match().manualScoringBoards).toEqual([match().players[0].id]);

      // Enter a dart while both cameras are producing reports again.
      frontend.send({ type: 'add_dart', dart: { x: T20[0], y: T20[1] } });
      tips(scorer, ...T20_GROUP);
      tips(other, ...T20_GROUP);
      expect(visitLabels(match())).toEqual(['T20']);
      setManual(false);
      expect(frontend.last('error')?.message).toContain('laufende Aufnahme');
      expect(match().manualScoringBoards).toHaveLength(1);

      frontend.send({ type: 'submit_visit', expectedTurn: turnKeyOf(match()) });
      expect(match().visits).toHaveLength(1);
      expect(match().cameraBoardsAwaitingClear).toEqual([]);
      setManual(false);
      expect(match().manualScoringBoards).toEqual([]);
      expect(match().cameraBoardsAwaitingClear).toHaveLength(1);
      tips(scorer, T20);
      tips(other, T20);
      expect(visitLabels(match())).toEqual([]);
      tips(scorer);
      tips(other);
      expect(match().cameraBoardsAwaitingClear).toEqual([]);

      tips(scorer, T20);
      tips(other, T20);
      expect(visitLabels(match())).toEqual(['T20']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not change input mode for another board or an obsolete turn', () => {
    const { frontend, opponent, match } = setup({ oneBoard: false });
    opponent!.send({ type: 'set_manual_scoring', manual: true, expectedTurn: turnKeyOf(match()) });
    expect(match().manualScoringBoards).toBeUndefined();
    expect(opponent!.last('error')?.message).toContain('aktuelle Aufnahme');
    frontend.send({ type: 'set_manual_scoring', manual: true, expectedTurn: 'stale turn' });
    expect(match().manualScoringBoards).toBeUndefined();
  });

  it('a throw the camera sees becomes darts in the visit', () => {
    const { scorer, match } = setup();
    tips(scorer, ...T20_GROUP);

    expect(visitLabels(match())).toEqual(['T20', 'T20', 'T20']);
  });

  it('the frontend is told, exactly as it would be for a manual dart', () => {
    const { frontend, scorer } = setup();
    const before = frontend.received.filter((m) => m.type === 'match_state').length;
    tips(scorer, ...T20_GROUP);
    expect(frontend.received.filter((m) => m.type === 'match_state').length).toBe(before + 1);
  });

  it('clearing the board submits the visit', () => {
    const { scorer, match } = setup();
    tips(scorer, ...T20_GROUP);
    tips(scorer);

    expect(match().visits).toHaveLength(1);
    expect(match().visits[0].darts.map((d) => d.score.label)).toEqual(['T20', 'T20', 'T20']);
    expect(match().currentPlayerIndex).toBe(1);
  });

  it('waits for explicit checkout confirmation after camera takeout and ends at three set wins', () => {
    // 110: T20 then bull, which is a legal double-out finish.
    const { frontend, scorer, match } = setup({ startScore: 110 });
    const [alice, bob] = match().players;
    tips(scorer, T20, DB);
    expect(match().currentVisit!.locked).toBe(true);

    tips(scorer);
    tips(scorer);
    expect(match().status).toBe('in_progress');
    expect(match().legs).toHaveLength(0);
    expect(frontend.last('match_state')!.view.checkout?.winnerId).toBe(alice.id);
    frontend.send({ type: 'submit_visit' });
    expect(match().legs.map(leg => leg.winnerId)).toEqual([alice.id]);
    expect(match().visits).toEqual([]);
    expect(match().currentVisit).toBeUndefined();
    expect(match().players[match().currentPlayerIndex].id).toBe(bob.id);

    // Bob starts the second leg and gives up the throw with two singles.
    tips(scorer, polar(150_000, 0), polar(150_000, 18));
    tips(scorer);
    expect(match().visits.map(visit => visit.playerId)).toEqual([bob.id]);
    expect(match().players[match().currentPlayerIndex].id).toBe(alice.id);
    tips(scorer, T20, DB);
    expect(match().currentVisit!.locked).toBe(true);
    tips(scorer);
    frontend.send({ type: 'submit_visit' });
    expect(match().legs.map(leg => leg.winnerId)).toEqual([alice.id, alice.id]);
    for (let leg = 3; leg <= 6; leg++) {
      expect(match().status).toBe('in_progress');
      if (match().players[match().currentPlayerIndex].id === bob.id) {
        tips(scorer, polar(150_000, 0), polar(150_000, 18));
        tips(scorer);
      }
      tips(scorer, T20, DB);
      tips(scorer);
      frontend.send({ type: 'submit_visit' });
      expect(match().legs).toHaveLength(leg);
    }
    expect(match().status).toBe('finished');
    expect(match().winnerId).toBe(alice.id);
  });

  it('the scoring device knows it is actively scoring', () => {
    const { scorer } = setup({ startScore: 501 });
    tips(scorer, ...T20_GROUP);

    const state = scorer.last('scorer_state')!;
    expect(state.status).toBe('active');
    expect(state.cameras).toBe(1);
  });

  it('manual and camera darts share one visit', () => {
    const { frontend, scorer, match } = setup();
    frontend.send({ type: 'add_dart', dart: { x: polar(150_000, 0)[0], y: polar(150_000, 0)[1] } });
    tips(scorer, T20_GROUP[0]);

    expect(visitLabels(match())).toEqual(['S20', 'T20']);
  });

  it('a camera dart records its window and the scorer\'s name; a manual one records none', () => {
    const { frontend, scorer, match } = setup();
    scorer.send({ type: 'scorer_name', name: 'Left phone' });
    frontend.send({ type: 'add_dart', dart: { x: polar(150_000, 0)[0], y: polar(150_000, 0)[1] } });
    tips(scorer, T20);

    scorer.send({ type: 'media_ready', tier: 'stills' });
    frontend.send({ type: 'media_join', matchId: match().id, tier: 'video', boardCamera: null });
    const [manual, camera] = match().currentVisit!.darts;
    expect(frontend.last('media_peers')!.peers.find((peer) => peer.kind === 'device')?.scorerId)
      .toBe(camera.detection?.winningScorerId);
    expect(manual.detection).toBeUndefined();
    expect(camera.detection).toEqual(
      { expectedScorers: 1, reportingScorers: 1, contributingScorers: 1, winningScorer: 'Left phone', winningScorerId: expect.any(String), winningConfidence: 0.9 },
    );
  });

  it('requires a cleared board after manual submission before accepting the next player’s darts', () => {
    const { frontend, scorer, match } = setup();
    tips(scorer, ...T20_GROUP);
    const submit = { type: 'submit_visit', expectedTurn: turnKeyOf(match()) };
    frontend.send(submit);
    frontend.send(submit);
    resetScoringSessions(); // Recreate the tracker, retaining only persisted match state.
    tips(scorer, ...T20_GROUP);
    expect(match().currentPlayerIndex).toBe(1);
    expect(match().currentVisit).toBeUndefined();
    expect(match().visits).toHaveLength(1);

    tips(scorer);
    tips(scorer, ...T20_GROUP);
    expect(match().currentVisit?.playerId).toBe(match().players[1].id);
    expect(visitLabels(match())).toEqual(['T20', 'T20', 'T20']);
  });

  it('reports the current board’s named camera checks and their age only to its owner', () => {
    vi.useFakeTimers();
    try {
      const { frontend, scorer, deviceId, match } = setup();
      const phone = pairTo(frontend);
      scorer.send({ type: 'scorer_name', name: 'USB-Kamera' });
      phone.scorer.send({ type: 'scorer_name', name: 'iPhone' });
      phone.scorer.send({ type: 'scorer_camera', active: true });
      tips(scorer, T20);
      tips(phone.scorer, T20);
      frontend.send({ type: 'submit_visit', expectedTurn: turnKeyOf(match()) });
      const turn = turnKeyOf(match());
      const request = { type: 'read_board_clear', turn };

      frontend.send(request);
      expect(frontend.last('board_clear_state')?.cameras).toEqual(expect.arrayContaining([
        { cameraId: deviceId, label: 'USB-Kamera', lastCheck: null },
        { cameraId: phone.deviceId, label: 'iPhone', lastCheck: null },
      ]));

      tips(scorer, T20);
      tips(phone.scorer);
      vi.advanceTimersByTime(4500);
      tips(scorer, T20);
      vi.advanceTimersByTime(750);
      frontend.send(request);
      const status = frontend.last('board_clear_state')!;
      expect(status.turn).toBe(turn);
      expect(status.cameras).toEqual(expect.arrayContaining([
        { cameraId: deviceId, label: 'USB-Kamera', lastCheck: { empty: false, ageMs: expect.any(Number) } },
        { cameraId: phone.deviceId, label: 'iPhone', lastCheck: { empty: true, ageMs: 5250 } },
      ]));
      expect(status.cameras.find(camera => camera.cameraId === deviceId)?.lastCheck?.ageMs).toBeLessThan(1000);

      const watcher = connect();
      watcher.send({ type: 'spectate', id: match().id });
      watcher.send(request);
      expect(watcher.last('board_clear_state')).toBeUndefined();
      scorer.send(request);
      expect(scorer.last('board_clear_state')).toBeUndefined();
      frontend.send({ ...request, turn: 'obsolete' });
      expect(frontend.last('board_clear_state')).toBe(status);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a reordered shared roster on the same public board across a manual advance', () => {
    const { frontend, scorer, match } = setup({ reverseOrder: true });
    expect(match().players.map(player => player.name)).toEqual(['Bob', 'Alice']);
    tips(scorer, T20);
    frontend.send({ type: 'submit_visit', expectedTurn: turnKeyOf(match()) });
    expect(match().cameraBoardsAwaitingClear).toEqual([match().players[1].boardId]);
    tips(scorer, T20);
    expect(match().currentVisit).toBeUndefined();
  });

  it('keeps the takeout gate on the submitting physical board while the other board plays', () => {
    const { frontend, opponent, scorer, match } = setup({ oneBoard: false });
    const other = pairTo(opponent!).scorer;
    other.send({ type: 'scorer_camera', active: true });
    tips(scorer, T20);
    frontend.send({ type: 'submit_visit', expectedTurn: turnKeyOf(match()) });
    opponent!.send({ type: 'read_board_clear', turn: turnKeyOf(match()) });
    expect(opponent!.last('board_clear_state')).toBeUndefined();
    tips(other, T20);
    expect(match().currentVisit?.playerId).toBe(match().players[1].id);
    tips(scorer, T20);
    tips(scorer);
    expect(visitLabels(match())).toEqual(['T20']);
    expect(match().cameraBoardsAwaitingClear ?? []).toEqual([]);
  });

  it('discards a pending multicamera window when a player manually submits an empty turn', () => {
    const { frontend, scorer, match } = setup();
    const second = pairTo(frontend).scorer;
    second.send({ type: 'scorer_camera', active: true });
    tips(scorer, T20);
    const first = { type: 'submit_visit', expectedTurn: turnKeyOf(match()) };
    frontend.send(first);
    tips(second, T20);
    tips(scorer, T20);
    frontend.send(first);
    expect(match().visits).toHaveLength(1);
    expect(match().currentVisit).toBeUndefined();
    tips(scorer);
    tips(second);
    tips(scorer, T20);
    tips(second, T20);
    expect(visitLabels(match())).toEqual(['T20']);
  });

  it('accepts one hit and two explicitly confirmed misses on a repeatedly empty board', () => {
    const { frontend, scorer, match } = setup();
    tips(scorer, T20);
    tips(scorer);
    tips(scorer);
    expect(match().visits).toHaveLength(0);
    expect(match().currentVisit?.confirmCameraMisses).toBe(true);
    frontend.send({ type: 'submit_visit', expectedTurn: turnKeyOf(match()) });
    expect(match().visits[0].darts.map(d => d.score.label)).toEqual(['T20', 'miss', 'miss']);
    expect(match().cameraBoardsAwaitingClear ?? []).toEqual([]);
    tips(scorer, T20);
    expect(visitLabels(match())).toEqual(['T20']);
  });

  it('ignores a manual submit arriving after automatic takeout and allows a new intentional zero', () => {
    const { frontend, scorer, match } = setup();
    const first = { type: 'submit_visit', expectedTurn: turnKeyOf(match()) };
    tips(scorer, ...T20_GROUP);
    tips(scorer);
    frontend.send(first);
    expect(match().visits).toHaveLength(1);
    const second = { type: 'submit_visit', expectedTurn: turnKeyOf(match()) };
    frontend.send(second);
    frontend.send(second);
    expect(match().visits).toHaveLength(2);
    expect(match().visits[1].darts.map(d => d.score.points)).toEqual([0, 0, 0]);
  });

  it('restores a corrected camera tip at its physical position when the scoring session restarts', () => {
    const { frontend, scorer, match } = setup();
    tips(scorer, T20);
    const visit = match().currentVisit!;
    frontend.send({ type: 'correct_dart', visitId: visit.id, dartId: visit.darts[0].id,
      dart: { x: DB[0], y: DB[1] } });
    resetScoringSessions();
    tips(scorer, T20);
    expect(visitLabels(match())).toEqual(['DB']);
    tips(scorer, T20, polar(150_000, 0));
    expect(visitLabels(match())).toEqual(['DB', 'S20']);
  });

  it('names the winning scorer by its label, so two phones called the same are told apart', () => {
    const { frontend, scorer, match } = setup();
    const second = pairTo(frontend);
    scorer.send({ type: 'scorer_name', name: 'Phone' });
    second.scorer.send({ type: 'scorer_name', name: 'Phone' });
    second.scorer.send({ type: 'scorer_camera', active: true });

    tips(scorer); // one window, both cameras: only the second one sees the dart
    tips(second.scorer, T20);

    expect(match().currentVisit!.darts[0].detection).toEqual(
      { expectedScorers: 2, reportingScorers: 2, contributingScorers: 1, winningScorer: 'Phone (2)', winningScorerId: expect.any(String), winningConfidence: 0.9 },
    );
  });

  it('a dart corrected by hand is not re-added by the camera that misread it', () => {
    const { frontend, scorer, match } = setup();
    tips(scorer, T20_GROUP[0]);
    expect(visitLabels(match())).toEqual(['T20']);

    frontend.send({ type: 'undo_dart' });
    frontend.send({ type: 'add_dart', dart: { x: polar(150_000, 0)[0], y: polar(150_000, 0)[1] } });
    expect(visitLabels(match())).toEqual(['S20']);

    // The physical dart is still in the board and the camera still sees it.
    tips(scorer, T20_GROUP[0]);
    expect(visitLabels(match())).toEqual(['S20']);
  });
});

// ============================================================
// Everything that must not score
// ============================================================

describe('camera darts — refusals', () => {
  it('tips from a socket that never identified itself do nothing', () => {
    const { match } = setup();
    const stranger = connect();
    stranger.send({ type: 'scorer_tips', tips: [{ x: T20_GROUP[0][0], y: T20_GROUP[0][1], confidence: 0.9 }] });

    expect(match().currentVisit).toBeUndefined();
  });

  it('tips from a paired device no frontend is holding do nothing', () => {
    const { frontend, scorer, deviceId, match } = setup();
    frontend.send({ type: 'deactivate_device', deviceId });

    tips(scorer, ...T20_GROUP);
    expect(match().currentVisit).toBeUndefined();
  });

  it('tips do nothing while the owner is not in a match', () => {
    const frontend = connect();
    frontend.send({ type: 'create_pairing_code' });
    const scorer = connect();
    scorer.send({ type: 'scorer_pair', code: frontend.last('pairing_code')!.code });
    const { deviceId } = scorer.last('scorer_paired')!;
    frontend.send({
      type: 'activate_devices',
      devices: [{ deviceId, tokenHash: frontend.last('device_paired')!.tokenHash, grabbedAt: 1 }],
    });
    scorer.send({ type: 'scorer_camera', active: true });

    tips(scorer, ...T20_GROUP);
    expect(scorer.last('scorer_state')!.status).toBe('active');
  });

  it('a spectator with a camera is not a scorer', () => {
    const { frontend, scorer, match } = setup();
    const matchId = match().id;

    // The owner is now watching someone else's match rather than playing in one.
    const watcher = connect();
    watcher.send({ type: 'spectate', id: matchId });

    // Its own devices are the ones under test: re-pair to the spectating connection.
    watcher.send({ type: 'create_pairing_code' });
    const spy = connect();
    spy.send({ type: 'scorer_pair', code: watcher.last('pairing_code')!.code });
    const paired = spy.last('scorer_paired')!;
    watcher.send({
      type: 'activate_devices',
      devices: [{ deviceId: paired.deviceId, tokenHash: watcher.last('device_paired')!.tokenHash, grabbedAt: 1 }],
    });
    spy.send({ type: 'scorer_camera', active: true });

    tips(spy, ...T20_GROUP);
    expect(match().currentVisit).toBeUndefined();

    // And the real device still works.
    tips(scorer, T20_GROUP[0]);
    expect(visitLabels(match())).toEqual(['T20']);
    void frontend;
  });

  it('an online camera does not score on the opponent\'s turn', () => {
    const { frontend, scorer, match } = setup({ oneBoard: false });
    expect(match().players).toHaveLength(2);

    // It is Alice's turn and the camera belongs to Alice's browser, so her throw lands.
    tips(scorer, ...T20_GROUP);
    expect(visitLabels(match())).toEqual(['T20', 'T20', 'T20']);

    // She clears the board, which ends her visit and hands the turn to Bob.
    tips(scorer);
    expect(match().currentPlayerIndex).toBe(1);

    // Whatever Alice's camera sees now is not Bob's throw — he is at his own board.
    tips(scorer, T20);
    expect(match().currentVisit).toBeUndefined();
    void frontend;
  });

  it('a device that stopped its camera stops being counted', () => {
    const { scorer, match } = setup();
    scorer.send({ type: 'scorer_camera', active: false });
    tips(scorer, ...T20_GROUP);
    expect(match().currentVisit).toBeUndefined();
  });
});

// ============================================================
// The wire itself
// ============================================================

describe('validateTips', () => {
  const good = { x: 500_000, y: 500_000, confidence: 0.9 };

  it('accepts an empty report — that is the takeout signal, not an error', () => {
    expect(validateTips([])).toEqual([]);
  });

  it('accepts a well-formed report', () => {
    expect(validateTips([good])).toEqual([good]);
  });

  it('drops the whole report rather than salvaging part of it', () => {
    // The critical property: a bad report must never come back as [], which would read as a takeout.
    for (const bad of [
      [good, { x: 'nope', y: 1, confidence: 0.5 }],
      [good, { x: NaN, y: 1, confidence: 0.5 }],
      [good, { x: Infinity, y: 1, confidence: 0.5 }],
      [good, { x: -1, y: 1, confidence: 0.5 }],
      [good, { x: 1_000_001, y: 1, confidence: 0.5 }],
      [good, { x: 1, y: -0.001, confidence: 0.5 }],
      [good, { x: 1, y: 1, confidence: 1.5 }],
      [good, { x: 1, y: 1, confidence: -0.1 }],
      [good, null],
      [good, 'tip'],
      [good, []],
    ]) {
      expect(validateTips(bad)).toBeNull();
    }
  });

  it('rejects things that are not reports', () => {
    expect(validateTips(null)).toBeNull();
    expect(validateTips('[]')).toBeNull();
    expect(validateTips({ tips: [] })).toBeNull();
    expect(validateTips(42)).toBeNull();
  });

  it('rejects a report too large to have come from the model', () => {
    expect(validateTips(Array.from({ length: 25 }, () => good))).toBeNull();
    expect(validateTips(Array.from({ length: 24 }, () => good))).toHaveLength(24);
  });

  it('a malformed report changes nothing and does not end the visit', () => {
    const { scorer, match } = setup();
    tips(scorer, ...T20_GROUP);
    expect(visitLabels(match())).toHaveLength(3);

    scorer.send({ type: 'scorer_tips', tips: [{ x: -5, y: 0, confidence: 0.9 }] });
    scorer.send({ type: 'scorer_tips', tips: 'garbage' });
    scorer.send({ type: 'scorer_tips' });

    expect(match().visits).toHaveLength(0);
    expect(visitLabels(match())).toHaveLength(3);
  });
});


it('only the current playing owner can delete a selected dart and cameras do not recount it', () => {
  const {frontend,opponent,scorer,match}=setup({oneBoard:false});
  tips(scorer,T20,DB);
  const visit=match().currentVisit!, dart=visit.darts[0];
  const command={type:'delete_dart',visitId:visit.id,dartId:dart.id,expected:`${dart.id}/${dart.x}/${dart.y}/${dart.score.label}`};
  opponent!.send(command);expect(match().currentVisit!.darts).toHaveLength(2);
  const observer=connect();observer.send({type:'spectate',matchId:match().id});observer.send(command);
  expect(match().currentVisit!.darts).toHaveLength(2);
  frontend.send(command);expect(visitLabels(match())).toEqual(['DB']);
  tips(scorer,T20,DB);expect(visitLabels(match())).toEqual(['DB']);
  frontend.send(command);expect(visitLabels(match())).toEqual(['DB']);
});
