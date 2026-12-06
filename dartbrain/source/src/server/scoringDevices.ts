import type { RecognitionUncertainty } from '../shared/vision/types';
import { PRIVATE_PREVIEW_LEASE_MS, validPrivatePreviewId, validPrivatePreviewSignal } from '../shared/privateCameraPreview';
import { pendingCheckout, pendingBust } from './match';
import { logMatchMutation, logSessionEvent, sessionLoggingEnabled } from './sessionLog';
import { sanitizeSessionDiagnostic } from '../shared/sessionDiagnostics';
import { registerCameraPreview } from './cameraPreview';
import { validCameraControlAction,validCameraControlSnapshot } from '../shared/cameraControl';
// The scoring-device half of the socket layer.
//
// A scoring device is a phone pointed at the board. It pairs with a frontend, publishes what its
// camera saw, and is told where it stands — and none of that touches a lobby, a visit or a game
// mode. It lives apart from the gameplay handlers because the two share only a socket registry:
// what they have in common is in connections.ts, and everything below is about devices.
//
// The one place the two meet is `commitScoredMatch`, which is how a match moves whether the darts
// were clicked or seen.

import type { WebSocket } from 'ws';
import {randomUUID} from 'node:crypto';
import {scoreFromBoardCoords} from '../shared/scoring';
import { addedDartHits, finalizedVisitEvent } from '../shared/dartEvents';
import { mqttBoardKey, publishDartEvent, publishMqttState } from './mqtt';
import type { GameEvent } from '../shared/gameEvents';
import { standingsOf, turnKeyOf } from '../shared/matchFormat';
import type { DiagnosticCaptureKind, DiagnosticCaptureReceipt } from '../shared/collection';
import { beginCollectionCapture, beginDiagnosticCapture, trainingEnabledFor } from './trainingStore';
import type { AcceptedFrameHandler } from './scoring/session';
import type { MatchState } from '../shared/types';
import type { Client } from './types';
import { getMatch, updateMatch } from './store';
import { sanitizeCameraError, sanitizeName, sanitizeScorerName, validateDeviceClaims, validateTips } from './validation';
import { existingScoringSession, getScoringSession, dropScoringSessions, scoringContextId } from './scoring/store';
import { cameraScoringDiagnostic } from './cameraDiagnostics';
import { SUMMARY_TTL_MS, touch } from './lifecycle';
import { recordProfileMatch } from './profiles';
import { archiveApiMatch } from './apiMatches';
import {
  finishMediaForMatch,
  publishMediaForOwner,
  revalidateMediaDeviceOwner,
  withdrawMediaDevice,
} from './media';
import { canAcceptDevice } from './capacity';
import {
  allClients,
  broadcastToMatch,
  findSessionSocket,
  getClient,
  matchMessage,
  playersOf,
  send,
} from './connections';
import {
  scorerLabel,
  claimDevice,
  createPairingCode,
  devicesForSession,
  isCameraActive,
  isIntegratedCamera,
  ownerOf,
  redeemPairingCode,
  releaseDevice,
  releaseSession,
  setCameraActive,
  setRecognitionUncertain,
  setDeviceName,
  unclaimDevice,
  verifyDevice,
} from './devices';

/** Whichever side of the pairing this connection was, let go of it. */
export function releaseScoringState(client: Client): void {
  releasePrivateCameraPreviews(client);
  if (client.deviceId) {
    cameraScoringDiagnostic('scorer.disconnect', { camera: client.deviceId.slice(0, 8), active: isCameraActive(client.deviceId) });
    const owner = ownerOf(client.deviceId);
    const target = owner ? resolveScoringTarget(owner) : null;
    if (target) logSessionEvent(target.match.id, 'camera.disconnected', 'camera', {
      cameraId: client.deviceId, cameraName: scorerLabel(client.deviceId), active: isCameraActive(client.deviceId),
    });
    deviceSockets.delete(client.deviceId);
    releaseDevice(client.deviceId);
    if (owner) publishDevicesState(owner);
    return;
  }
  for (const deviceId of releaseSession(client.sessionId)) {
    publishScorerState(deviceId);
  }
}

/** Live scoring-device sockets, by device id. The registry in devices.ts holds no sockets. */
const deviceSockets = new Map<string, WebSocket>();

export function refreshTrainingScorers(): void {
  for (const deviceId of deviceSockets.keys()) publishScorerState(deviceId);
}

function ownerBoardKey(deviceId: string): string | undefined {
  const owner = ownerOf(deviceId);
  const socket = owner && findSessionSocket(owner);
  return socket ? getClient(socket)?.boardKey ?? undefined : undefined;
}

const requestTrainingFrame: AcceptedFrameHandler = (match, dart, deviceId, frame, reports = []) => {
  const owner=ownerOf(deviceId);
  const board=ownerBoardKey(deviceId);
  if(!owner||!board||!dart.id||!match.currentVisit?.id)return;
  if(!trainingEnabledFor(match,board))return;
  for(const camera of collectionCameras(owner)) {
    const socket=deviceSockets.get(camera);
    if(!socket)continue;
    const report=reports.find(r=>r.deviceId===camera);
    const index=camera===deviceId?frame?.tipIndex??null:report?.matchedTipIndex??null;
    const tip=index===null?undefined:report?.tips[index];
    try {
      const permission=beginCollectionCapture(board,{throwId:dart.id,dartId:dart.id,matchId:match.id,visitId:match.currentVisit.id,
        kind:'detected',cameraId:camera,cameraName:scorerLabel(camera),frameId:report?.frameId??(camera===deviceId?frame?.id??'latest':'latest'),
        tipIndex:index,confidence:tip?.confidence??0,selectedForScore:camera===deviceId,
        ...(tip&&{expected:{x:tip.x,y:tip.y,label:scoreFromBoardCoords(tip.x,tip.y).label}})});
      if(permission)send(socket,{type:'training_frame_request',frameId:report?.frameId??(camera===deviceId?frame?.id??'latest':'latest'),
        tipIndex:index??-1,token:permission.token,beforeToken:permission.beforeToken});
    } catch {console.warn('DartBrain could not reserve a camera training view.');}
  }
};

/** A manual capture requests photographs only; it never enters tips into the match. */
export function requestMissedTrainingCapture(board:string,kind:'missed'|'empty'):{throwId:string;cameras:number} {
  const entry=[...allClients()].find(([,client])=>!client.deviceId&&client.boardKey===board&&resolveScoringTarget(client.sessionId));
  const owner=entry&&getClient(entry[0])?.sessionId;
  const target=owner?resolveScoringTarget(owner):null;
  if(!owner||!target||!trainingEnabledFor(target.match,board))throw new Error('Für diese Spielanzeige ist keine Aufnahme in einer laufenden Partie aktiv.');
  const throwId='capture_'+randomUUID();let cameras=0;
  for(const camera of collectionCameras(owner)) {
    const socket=deviceSockets.get(camera);if(!socket)continue;
    const permission=beginCollectionCapture(board,{throwId,matchId:target.match.id,visitId:target.match.currentVisit?.id??null,
      kind,cameraId:camera,cameraName:scorerLabel(camera),frameId:'latest',tipIndex:null});
    if(permission){send(socket,{type:'training_frame_request',frameId:'latest',tipIndex:-1,token:permission.token,beforeToken:permission.beforeToken});cameras++;}
  }
  if(!cameras)throw new Error('Keine aktive Kamera mit Medienfreigabe verfügbar.');
  return {throwId,cameras};
}

export function requestDiagnosticCapture(board: string, turn: string, kind: DiagnosticCaptureKind): DiagnosticCaptureReceipt {
  const [matchId] = turn.split(':', 1);
  const entry = [...allClients()].find(([socket, client]) => socket.readyState === socket.OPEN
    && !client.deviceId && !client.isSpectator && client.boardKey === board && client.matchId === matchId);
  const owner = entry?.[1].sessionId;
  const target = owner && resolveScoringTarget(owner);
  if (!owner || !target || !target.match.localMatch || target.match.apiManaged || turnKeyOf(target.match) !== turn
      || !target.ownerPlayerIds.includes(target.match.players[target.match.currentPlayerIndex]?.id)) {
    throw new Error('Die Aufnahme hat gewechselt oder ist auf dieser Spielanzeige nicht verfügbar.');
  }
  const cameras = collectionCameras(owner).flatMap(cameraId => {
    const socket = deviceSockets.get(cameraId);
    return socket && socket.readyState === socket.OPEN ? [{ socket, cameraId, cameraName: scorerLabel(cameraId) }] : [];
  });
  if (!cameras.length) throw new Error('Keine aktive Kamera mit Medienfreigabe verfügbar.');
  const throwId = 'diagnostic_' + randomUUID();
  const tokens = beginDiagnosticCapture(board, cameras.map(({ cameraId, cameraName }) => ({
    throwId, matchId: target.match.id, visitId: target.match.currentVisit?.id ?? null,
    kind, cameraId, cameraName, frameId: 'latest', tipIndex: null,
  })));
  cameras.forEach(({ socket }, index) => send(socket, {
    type: 'training_frame_request', frameId: 'latest', tipIndex: -1, token: tokens[index],
  }));
  return { throwId, requested: cameras.map(camera => camera.cameraName) };
}

/**
 * Tell a frontend how its devices are doing.
 *
 * Exported because a device's willingness to share its view travels in the same list, and that is
 * media's to record — the owner's picker is built from this message and has to see a tier change
 * as soon as the phone makes one.
 */
export function publishDevicesState(sessionId: string): void {
  // An ownership change revokes native tracks immediately, not only the next SDP message.
  prunePrivateCameraPreviews();
  const ws = findSessionSocket(sessionId);
  if (!ws) return;
  send(ws, { type: 'devices_state', devices: devicesForSession(sessionId) });
}

/**
 * Tell a scoring device where it stands. A retained topic: pushed on connect and on every change.
 *
 * `scoring` is the one the device acts on. It comes from `resolveScoringTarget` — the same call
 * that decides whether tips are accepted — so a device powering its camera down because it is not
 * scoring can never be a device whose tips would have been taken.
 */
function publishScorerState(deviceId: string): void {
  const ws = deviceSockets.get(deviceId);
  if (!ws) return;
  const owner = ownerOf(deviceId);
  const target = owner ? resolveScoringTarget(owner) : null;
  send(ws, {
    type: 'scorer_state',
    loggingEnabled: sessionLoggingEnabled(),
    status: owner ? 'active' : 'waiting',
    scoring: target !== null,
    awaitingBoardClear: Boolean(target && target.match.cameraBoardsAwaitingClear?.includes(target.ownerPlayerIds[0])),
    ...(target && trainingEnabledFor(target.match, ownerBoardKey(deviceId)) && { training: true as const }),
    scoringContextId: target ? scoringContextId(target.match.id, target.ownerPlayerIds[0] ?? null) : null,
    cameras: owner ? activeCameras(owner).length : 0,
  });
}

function requestExtraTipCheck(deviceIds: string[]): void {
  for (const id of deviceIds) {
    const socket = deviceSockets.get(id);
    if (socket) send(socket, { type: 'scorer_extra_tip_check' });
  }
}

/** Push to a set of devices captured earlier — see `devicesScoringInto`. */
export function publishScorerStateFor(deviceIds: readonly string[]): void {
  for (const deviceId of deviceIds) publishScorerState(deviceId);
}

function collectionCameras(owner:string):string[] {
  return devicesForSession(owner).filter(d=>d.online&&d.cameraActive&&d.media!=='disabled').map(d=>d.deviceId);
}

/** The devices this frontend has active with a running camera. */
function activeCameras(ownerSessionId: string): string[] {
  return devicesForSession(ownerSessionId)
    .filter((d) => d.online && d.cameraActive)
    .map((d) => d.deviceId);
}

/** The public board ID is the first held player in roster order, including after a lobby reorder. */
function boardPlayers(match: MatchState, held: string[]): string[] {
  return match.players.filter(player => held.includes(player.id)).map(player => player.id);
}

/**
 * Which match a frontend's cameras score into, and for whom.
 *
 * The owner must be an actual player in a running match. Spectators get a `matchId` too, which is
 * exactly why the check is here: a spectator with a paired camera must not become a scorer.
 */
function resolveScoringTarget(ownerSessionId: string): { match: MatchState; ownerPlayerIds: string[] } | null {
  const socket = findSessionSocket(ownerSessionId);
  const client = socket ? getClient(socket) : undefined;
  if (!client || client.isSpectator || !client.matchId) return null;
  const match = getMatch(client.matchId);
  if (!match || match.status !== 'in_progress') return null;
  // Current seat ownership and roster order are deliberately evaluated after the indexed lookup.
  return { match, ownerPlayerIds: boardPlayers(match, playersOf(client)) };
}

/** Clearance observations belong to the owning game display, independently of media sharing. */
export function handleReadBoardClear(ws: WebSocket, turn: string): void {
  const client = getClient(ws);
  if (!client || client.deviceId || findSessionSocket(client.sessionId) !== ws) return;
  const target = resolveScoringTarget(client.sessionId);
  if (!target || turn !== turnKeyOf(target.match)) return;
  const { match, ownerPlayerIds } = target;
  const boardId = ownerPlayerIds[0];
  if (!boardId || !ownerPlayerIds.includes(match.players[match.currentPlayerIndex]?.id)
    || !match.cameraBoardsAwaitingClear?.includes(boardId)) return;
  const session = existingScoringSession(match.id, boardId);
  const now = Date.now();
  const cameras = devicesForSession(client.sessionId).filter(device => device.online && device.cameraActive)
    .map(device => ({ cameraId: device.deviceId, label: device.label,
      lastCheck: session?.lastBoardCheck(device.deviceId, turn, now) ?? null }));
  send(ws, { type: 'board_clear_state', turn, cameras });
}

/**
 * One inference's dart tips from a scoring device.
 *
 * Everything here is a reason to drop the report silently rather than to answer: a scoring device
 * that has lost its right to speak should learn that from `scorer_state`, not from an error frame
 * arriving once per frame.
 */
export function handleScorerTips(ws: WebSocket, msg: any): void {
  const client = getClient(ws);
  if (!client?.deviceId) return;
  const camera = client.deviceId.slice(0, 8);
  const scanId = typeof msg.scanId === 'string' && /^[a-f0-9]{16}\/[1-9]\d{0,14}$/.test(msg.scanId) ? msg.scanId : undefined;

  // A malformed report is dropped whole. It is never salvaged into an empty array, because an
  // empty array means the darts came out.
  const tips = validateTips(msg.tips);
  if (!tips) {
    cameraScoringDiagnostic('score.report-rejected', { camera, scanId, reason: 'invalid-tips' });
    const owner = ownerOf(client.deviceId); const target = owner ? resolveScoringTarget(owner) : null;
    logSessionEvent(target?.match.id, 'score.report-rejected', 'camera', { cameraId: client.deviceId, scanId, reason: 'invalid-tips' });
    return;
  }

  const owner = ownerOf(client.deviceId);
  const target = owner ? resolveScoringTarget(owner) : null;
  if (!owner || !target) {
    cameraScoringDiagnostic('score.report-rejected', { camera, scanId, reason: owner ? 'no-running-match' : 'no-owner', count: tips.length });
    return;
  }
  if (target.match.manualScoringBoards?.includes(target.ownerPlayerIds[0])) return;

  logSessionEvent(target.match.id, 'score.report', 'camera', { cameraId: client.deviceId, cameraName: scorerLabel(client.deviceId), scanId, frameId: typeof msg.frameId === 'string' && /^[a-f0-9]{32}$/.test(msg.frameId) ? msg.frameId : undefined, tips, active: isCameraActive(client.deviceId), ms: typeof msg.ms === 'number' ? msg.ms : undefined });
  const session = getScoringSession(target.match.id, target.ownerPlayerIds, commitScoredMatch, requestTrainingFrame, requestExtraTipCheck);
  session.setCameras(activeCameras(owner));
  cameraScoringDiagnostic('score.report', () => ({ camera, scanId, tips, active: isCameraActive(client.deviceId!),
    cameras: session.cameraCount, ms: typeof msg.ms === 'number' && Number.isFinite(msg.ms) ? msg.ms : undefined }));
  const frameId = typeof msg.frameId === 'string' && /^[0-9a-f]{32}$/.test(msg.frameId)
    && trainingEnabledFor(target.match, ownerBoardKey(client.deviceId)) ? msg.frameId : undefined;
  session.addTips(client.deviceId, tips, frameId, scanId);
}

const diagnosticRates = new WeakMap<WebSocket, { at: number; batches: number }>();
/** Camera telemetry is supplementary: it has its own dropping budget and cannot consume darts. */
export function handleScorerDiagnostic(ws: WebSocket, msg: unknown): void {
  const client = getClient(ws);
  if (!client?.deviceId || deviceSockets.get(client.deviceId) !== ws || !sessionLoggingEnabled()) return;
  const owner = ownerOf(client.deviceId);
  const target = owner ? resolveScoringTarget(owner) : null;
  if (!target || !isCameraActive(client.deviceId)) return;
  const row = msg as { scoringContextId?: unknown; events?: unknown };
  // A camera may still have the previous game's packets in flight when its owner starts a new
  // one. Identity binds the camera; this independently binds the moment the scan was produced.
  if (row.scoringContextId !== scoringContextId(target.match.id, target.ownerPlayerIds[0] ?? null)) return;
  if (!Array.isArray(row.events) || !row.events.length || row.events.length > 32 || Buffer.byteLength(JSON.stringify(msg), 'utf8') > 16384) return;
  const now = Date.now(); const prior = diagnosticRates.get(ws);
  const rate = prior && now - prior.at < 1000 ? prior : { at: now, batches: 0 };
  diagnosticRates.set(ws, rate); if (++rate.batches > 8) return;
  for (const raw of row.events) {
    const event = sanitizeSessionDiagnostic(raw); if (!event) continue;
    logSessionEvent(target.match.id, event.event, 'camera', { ...event.details, sequence: event.sequence, elapsedMs: event.elapsedMs,
      cameraId: client.deviceId, cameraName: scorerLabel(client.deviceId) });
  }
}

const unsavedProfileResults = new WeakSet<MatchState>();

export function archivePlayerResults(match: MatchState): void {
  try {
    recordProfileMatch(match);
    unsavedProfileResults.delete(match);
  } catch (error) {
    unsavedProfileResults.add(match);
    console.warn('Could not save the local player statistics for match', match.id, error);
    broadcastToMatch(match.id, { type: 'error', message: 'Die Profilstatistik konnte nicht gespeichert werden. Bitte den Speicherplatz auf dem DartBrain-Server prüfen.' });
  }
}

/** Give a temporarily busy or unavailable database another chance before the summary expires. */
export function retryPlayerResults(match: MatchState): boolean {
  if (unsavedProfileResults.has(match)) archivePlayerResults(match);
  return !unsavedProfileResults.has(match);
}

/** Keep a manually submitted board disarmed until its old darts have come out. */
export function commitManualVisit(previous: MatchState, next: MatchState, owner: string, players: string[]): void {
  const active = activeCameras(owner);
  const owned = boardPlayers(next, players);
  if (next.status === 'in_progress' && !next.manualScoringBoards?.includes(owned[0])
    && (active.length || previous.currentVisit?.darts.some(d => d.detection))) {
    const session = getScoringSession(next.id, owned, commitScoredMatch, requestTrainingFrame, requestExtraTipCheck);
    next = session.afterManualSubmit(previous, next);
  }
  cameraScoringDiagnostic('score.manual-submit', () => ({ darts: previous.currentVisit?.darts.map(dart => dart.score.label) ?? [],
    waitingForClear: Boolean(next.cameraBoardsAwaitingClear?.length), cameras: active.length, status: next.status }));
  commitScoredMatch(next);
}

/** Leave previews running while changing which input can add darts for this board. */
export function setManualScoring(match: MatchState, owner: string, players: string[], manual: boolean): string | undefined {
  const owned = boardPlayers(match, players);
  const board = owned[0];
  if (!board || match.status !== 'in_progress') return 'Diese Partie kann nicht mehr geändert werden.';
  const manualBoards = match.manualScoringBoards ?? [];
  if (manualBoards.includes(board) === manual) return;
  if (!manual && match.currentVisit?.darts.length) return 'Schließe die laufende Aufnahme ab, bevor du die Kamera-Wertung fortsetzt.';
  if (!manual && activeCameras(owner).length === 0) return 'Verbinde zuerst eine aktive Kamera.';

  const session = getScoringSession(match.id, owned, commitScoredMatch, requestTrainingFrame, requestExtraTipCheck);
  session.resetForInputMode();
  const awaitingClear = (match.cameraBoardsAwaitingClear ?? []).filter(id => id !== board);
  if (!manual) awaitingClear.push(board);
  const currentVisit = match.currentVisit?.confirmCameraMisses
    ? { ...match.currentVisit, confirmCameraMisses: undefined } : match.currentVisit;
  commitScoredMatch({
    ...match,
    currentVisit,
    manualScoringBoards: manual ? [...manualBoards, board] : manualBoards.filter(id => id !== board),
    cameraBoardsAwaitingClear: awaitingClear,
  });
}

export function confirmManualEmpty(match: MatchState, owner: string, players: string[]): boolean {
  const session=getScoringSession(match.id,boardPlayers(match,players),commitScoredMatch,requestTrainingFrame, requestExtraTipCheck);
  session.setCameras(activeCameras(owner));
  const next=session.confirmEmpty(match);if(!next)return false;
  commitScoredMatch(next);return true;
}

/**
 * The match changed: persist it, tell everyone in it, and refresh the scoring devices watching it.
 * Used by manual darts and camera darts alike — there is only one way a match moves.
 */
export function commitScoredMatch(match: MatchState, edit?: 'correction' | 'undo', editedPlayerId?: string): void {
  // Input pushes the idle deadline back; a win or the global visit limit swaps that deadline for
  // the summary clock.
  touch(match, match.status === 'finished' ? SUMMARY_TTL_MS : undefined);
  const previous = getMatch(match.id);
  if (!previous || !updateMatch(match.id, match)) return;
  if (!match.localMatch) archivePlayerResults(match);
  if (match.status === 'finished') {
    archiveApiMatch(match);
    archivePlayerResults(match);
    dropScoringSessions(match.id);
    finishMediaForMatch(match.id);
  }
  logMatchMutation(previous, match, edit);
  const updated = matchMessage('match_state', match);
  broadcastToMatch(match.id, updated);
  const mqttBoard = matchMqttBoard(match);
  if (mqttBoard) publishMqttState(match, updated.view, mqttBoard);
  const boardKeyFor = (playerId: string) => {
    const player = match.players.find((candidate) => candidate.id === playerId);
    const owner = player?.sessionId && findSessionSocket(player.sessionId);
    return owner ? getClient(owner)?.boardKey : undefined;
  };
  const bust = pendingBust(match);
  const alreadyBusted = previous.currentVisit?.id === match.currentVisit?.id && pendingBust(previous);
  for (const hit of addedDartHits(previous, match)) {
    if (hit.source === 'manual') cameraScoringDiagnostic('score.manual-dart', { dartId: hit.dart_id, dart: hit.dart_number, score: hit.label, points: hit.points });
    const checkoutHit = pendingCheckout(match)?.winningDartId === hit.dart_id ? { ...hit, checkout: true as const }
      : bust && match.currentVisit?.darts.at(-1)?.id === hit.dart_id ? { ...hit, bust: true as const } : hit;
    publishDartEvent(checkoutHit, boardKeyFor(hit.player_id));
    broadcastToMatch(match.id, { type: 'dart_hit', hit: checkoutHit });
  }
  if (bust && !alreadyBusted && match.currentVisit) publishGameEvent(match, mqttBoard, 'bust', match.currentVisit.playerId, { leg: match.legs.length + 1, reason: 'bust' });
  const visit = finalizedVisitEvent(previous, match);
  if (visit) {
    cameraScoringDiagnostic('score.visit-finalized', () => ({ leg: visit.leg_number, visit: visit.visit_number, points: visit.total_points,
      voided: visit.voided, legFinished: visit.leg_finished, matchFinished: visit.match_finished,
      darts: visit.darts.map(dart => ({ dartId: dart.dart_id, score: dart.label, points: dart.credited_points, corrected: dart.corrected })) }));
    publishDartEvent(visit, boardKeyFor(visit.player_id));
    if (visit.void_reason === 'bust' && !pendingBust(previous)) publishGameEvent(match, mqttBoard, 'bust', visit.player_id, { leg: visit.leg_number, reason: 'bust' });
    if (visit.leg_finished) {
      const winner = match.legs.at(-1)?.winnerId;
      if (winner) {
        publishGameEvent(match, mqttBoard, 'leg_won', winner, { leg: visit.leg_number, ...(visit.mode === 'x01' && { reason: 'checkout' }) });
        if (updated.standings.setsPlayed > standingsOf(previous.legs, previous.settings).setsPlayed) {
          publishGameEvent(match, mqttBoard, 'set_won', winner, { set: updated.standings.setsPlayed, leg: visit.leg_number });
        }
      }
    }
    if (visit.match_finished && match.winnerId) publishGameEvent(match, mqttBoard, 'match_won', match.winnerId, { leg: visit.leg_number });
  }
  const current = match.players[match.currentPlayerIndex];
  if (match.status === 'in_progress' && current && current.id !== previous.players[previous.currentPlayerIndex]?.id) {
    publishGameEvent(match, mqttBoard, 'player_changed', current.id);
  }
  const correctedPlayer = editedPlayerId ?? current?.id;
  if (edit && correctedPlayer) publishGameEvent(match, mqttBoard, 'visit_corrected', correctedPlayer, { reason: edit });
  publishScorerStateFor(devicesScoringInto(match.id));
}

function matchMqttBoard(match: MatchState): string | null {
  const board = mqttBoardKey();
  if (!board) return null;
  return match.players.some(player => {
    const socket = player.sessionId && findSessionSocket(player.sessionId);
    return socket && getClient(socket)?.boardKey === board;
  }) ? board : null;
}

function publishGameEvent(match: MatchState, board: string | null, kind: GameEvent['event_type'], playerId: string,
  details: Partial<GameEvent> = {}): void {
  const event: GameEvent = { ...details, event_type: kind, match_id: match.id, player_id: playerId,
    player_name: match.players.find(player => player.id === playerId)?.name };
  publishDartEvent(event, board);
  broadcastToMatch(match.id, { type: 'game_event', event });
}

export function publishMatchStarted(match: MatchState): void {
  const board = matchMqttBoard(match);
  if (board) publishMqttState(match, matchMessage('match_started', match).view, board);
  const first = match.players[match.currentPlayerIndex];
  if (first) publishGameEvent(match, board, 'new_match', first.id, {
    players: match.players.map(({ id, name }) => ({ id, name })), settings: match.settings,
  });
}

/**
 * Every scoring device whose owner is playing in this match.
 *
 * Exported because a match ending clears `client.matchId` before anyone can be told, so the callers
 * that tear a match down have to capture the list first and push afterwards.
 */
export function devicesScoringInto(matchId: string): string[] {
  const found: string[] = [];
  for (const [, client] of allClients()) {
    if (client.deviceId || client.matchId !== matchId || client.isSpectator) continue;
    for (const device of devicesForSession(client.sessionId)) {
      if (device.online) found.push(device.deviceId);
    }
  }
  return found;
}

export function handleCreatePairingCode(ws: WebSocket): void {
  const client = getClient(ws);
  if (!client) return;
  const { code, expiresAt } = createPairingCode(client.sessionId);
  send(ws, { type: 'pairing_code', code, expiresAt });
}

/**
 * A frontend taking devices for this session — sent on every connect for whatever this tab has
 * active, which is what re-establishes a pairing after a server restart.
 */
export function handleActivateDevices(ws: WebSocket, msg: any): void {
  const client = getClient(ws);
  if (!client) return;

  for (const claim of validateDeviceClaims(msg.devices)) {
    const previousOwner = ownerOf(claim.deviceId);
    const result = claimDevice(claim.deviceId, claim.tokenHash, client.sessionId, claim.grabbedAt, msg.temporary === true);
    if (result === 'stale') {
      // Another tab of this browser holds it with a newer grab. Say so, so this one stops asking.
      send(ws, { type: 'device_lost', deviceId: claim.deviceId });
      continue;
    }
    if (result !== 'ok') continue;
    if (previousOwner && previousOwner !== client.sessionId) {
      revalidateMediaDeviceOwner(claim.deviceId, client.sessionId);
    }
    if (previousOwner && previousOwner !== client.sessionId) {
      const loser = findSessionSocket(previousOwner);
      if (loser) send(loser, { type: 'device_lost', deviceId: claim.deviceId });
      publishDevicesState(previousOwner);
      publishMediaForOwner(previousOwner);
    }
    publishScorerState(claim.deviceId);
  }

  publishDevicesState(client.sessionId);
  // Every scorer a sharing owner holds may take stills, so a claim is a change of membership.
  publishMediaForOwner(client.sessionId);
}

export function handleDeactivateDevice(ws: WebSocket, msg: any): void {
  const client = getClient(ws);
  if (!client || typeof msg.deviceId !== 'string') return;
  if (!unclaimDevice(msg.deviceId, client.sessionId)) return;
  withdrawMediaDevice(msg.deviceId);
  publishMediaForOwner(client.sessionId);
  publishScorerState(msg.deviceId);
  publishDevicesState(client.sessionId);
}

/**
 * A frontend asking one of its devices to start or stop its camera.
 *
 * Nothing is recorded here and nothing is answered. The device reports what actually happened
 * through `scorer_camera`, and that report — not this request — is what the owner's screen shows.
 * Sending an optimistic `devices_state` would put a camera "on" that may never have opened.
 */
export function handleSetDeviceCamera(ws: WebSocket, msg: any): void {
  const device = commandableDevice(ws, msg.deviceId);
  if (!device) return;
  send(device, { type: 'scorer_command', command: msg.active ? 'camera_on' : 'camera_off' });
}

/** A frontend sending one of its devices to standby. One-way: nothing here can bring it back. */
export function handlePowerOffDevice(ws: WebSocket, msg: any): void {
  const device = commandableDevice(ws, msg.deviceId);
  if (!device) return;
  send(device, { type: 'scorer_command', command: 'power_off' });
}

/**
 * The socket of a device this connection is allowed to command, if there is one.
 *
 * The claim is the authority: a device answers to whoever currently holds it and to nobody else, so
 * a stale tab or another user naming a device id gets silence rather than a camera. Silence rather
 * than an error for the same reason the other device handlers are silent — the owner learns what
 * its devices are doing from `devices_state`, which is where a command that did nothing shows up as
 * nothing changing.
 */
function commandableDevice(ws: WebSocket, deviceId: unknown): WebSocket | null {
  const client = getClient(ws);
  if (!client || client.deviceId || typeof deviceId !== 'string') return null;
  if (ownerOf(deviceId) !== client.sessionId) return null;
  return deviceSockets.get(deviceId) ?? null;
}

export function handleScorerPair(ws: WebSocket, msg: any): void {
  const client = getClient(ws);
  if (!client || client.deviceId) return;

  const paired = redeemPairingCode(msg.code, client.sessionId);
  if (!paired) {
    send(ws, { type: 'scorer_refused', reason: 'bad_code' });
    return;
  }

  // Refused for room means the code is spent and the device has no identity to keep — nothing is
  // sent to the frontend either, so nobody is told a pairing exists that does not.
  if (!bindDeviceSocket(ws, client, paired.deviceId)) return;
  send(ws, { type: 'scorer_paired', deviceId: paired.deviceId, token: paired.token });

  // The frontend that showed the code has to persist the hash: the server will not remember it,
  // and it is what proves the pairing again after a restart.
  const owner = findSessionSocket(paired.ownerSessionId);
  if (owner) send(owner, { type: 'device_paired', deviceId: paired.deviceId, tokenHash: paired.tokenHash });
}

export function handleScorerHello(ws: WebSocket, msg: any): void {
  const client = getClient(ws);
  if (!client || client.deviceId) return;

  const device = verifyDevice(msg.deviceId, msg.token);
  if (!device) {
    send(ws, { type: 'scorer_refused', reason: 'unpaired' });
    return;
  }

  const name = isIntegratedCamera(device.id) ? sanitizeScorerName(msg.name) : sanitizeName(msg.name);
  if (name) setDeviceName(device.id, name);
  if (!bindDeviceSocket(ws, client, device.id)) return;
  const owner = ownerOf(device.id);
  if (owner) publishDevicesState(owner);
}

/**
 * A device giving up its pairing.
 *
 * The socket lives on and is unbound, which is the whole point: a connection may only pair while it
 * is nobody's device, so without this the phone would forget its token and then be unable to redeem
 * a new code without a reload. What the frontend holds is left alone — see ScorerUnpairMessage.
 */
export function handleScorerUnpair(ws: WebSocket): void {
  const client = getClient(ws);
  if (!client?.deviceId) return;

  const owner = ownerOf(client.deviceId);
  const previousTarget = owner ? resolveScoringTarget(owner) : null;
  if (previousTarget) logSessionEvent(previousTarget.match.id, 'camera.unpaired', 'camera', {
    cameraId: client.deviceId, cameraName: scorerLabel(client.deviceId), active: isCameraActive(client.deviceId),
  });
  deviceSockets.delete(client.deviceId);
  withdrawMediaDevice(client.deviceId);
  releaseDevice(client.deviceId);
  client.deviceId = null;

  if (!owner) return;
  // A camera that has just left must leave the roster at once, or every throw window afterwards
  // waits for a report that is never coming — the same reason handleScorerCamera does this.
  const target = resolveScoringTarget(owner);
  if (target) {
    getScoringSession(target.match.id, target.ownerPlayerIds, commitScoredMatch, requestTrainingFrame, requestExtraTipCheck).setCameras(activeCameras(owner));
  }
  publishMediaForOwner(owner);
  publishDevicesState(owner);
}

/** A device renaming itself. It owns its own name; a frontend only displays what it is told. */
export function handleScorerName(ws: WebSocket, msg: any): void {
  const client = getClient(ws);
  if (!client?.deviceId) return;

  const name = isIntegratedCamera(client.deviceId) ? sanitizeScorerName(msg.name) : sanitizeName(msg.name);
  setDeviceName(client.deviceId, name ?? '');
  const owner = ownerOf(client.deviceId);
  if (!owner) return;
  publishDevicesState(owner);
  // The owner's roster carries each scorer's label, and a rename can move a clashing sibling's too.
  publishMediaForOwner(owner);
}

export function handleScorerCamera(ws: WebSocket, msg: any): void {
  const client = getClient(ws);
  if (!client?.deviceId) return;

  const active = Boolean(msg.active);
  const error = sanitizeCameraError(msg.error);
  setCameraActive(client.deviceId, active, error ?? undefined);
  cameraScoringDiagnostic('scorer.camera', { camera: client.deviceId.slice(0, 8), active,
    error: error?.replace(/https?:\/\/[^\s]+|[a-f0-9]{32,}/gi, '[redacted]') });
  const owner = ownerOf(client.deviceId);
  if (owner) {
    // A scorer takes stills only with its camera on, so this is a change of membership too.
    publishMediaForOwner(owner);
    // A camera leaving must leave the roster at once, or every throw window afterwards waits for a
    // report that is never coming.
    const target = resolveScoringTarget(owner);
    if (target) {
      logSessionEvent(target.match.id, 'camera.state', 'camera', { cameraId: client.deviceId, cameraName: scorerLabel(client.deviceId), active, error: error?.replace(/https?:\/\/[^\s]+|[a-f0-9]{32,}/gi, '[redacted]') });
      getScoringSession(target.match.id, target.ownerPlayerIds, commitScoredMatch, requestTrainingFrame, requestExtraTipCheck).setCameras(activeCameras(owner));
    }
    publishDevicesState(owner);
  }
  publishScorerState(client.deviceId);
}

/** Only this device's live authenticated socket may update its owner's warning. */
export function handleScorerWarning(ws: WebSocket, msg: any): void {
  const client = getClient(ws);
  if (!client?.deviceId || deviceSockets.get(client.deviceId) !== ws || typeof msg.uncertain !== 'boolean') return;
  const raw = msg.recognition as Partial<RecognitionUncertainty> | undefined;
  const probability = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
  const recognition = msg.uncertain && raw
    && (raw.reason === 'low-confidence' || raw.reason === 'ambiguous' || raw.reason === 'field-conflict')
    && probability(raw.confidence) && probability(raw.threshold)
    ? { reason: raw.reason, confidence: raw.confidence, threshold: raw.threshold } : undefined;
  const change = setRecognitionUncertain(client.deviceId, msg.uncertain, recognition);
  if (!change) return;
  const owner = ownerOf(client.deviceId);
  if (!owner) return;
  const target = resolveScoringTarget(owner);
  if (target && change === 'state') logSessionEvent(target.match.id, 'vision.uncertain', 'camera', {
    cameraId: client.deviceId, cameraName: scorerLabel(client.deviceId), reason: msg.uncertain ? 'review-required' : 'resolved',
    ...(recognition && { confidence: recognition.confidence, tipThreshold: recognition.threshold, state: recognition.reason }),
  });
  publishDevicesState(owner);
}

/** One socket per device: a second connection for the same id displaces the first. */
/**
 * Whether there is room for another scoring device.
 *
 * Counted from the live sockets rather than from the registry, because it is the connection that
 * costs something. Asked here because binding is the first moment a connection is known to be a
 * device at all — at the handshake it is just a socket.
 */
function deviceConnectionCount(): number {
  return deviceSockets.size;
}

function bindDeviceSocket(ws: WebSocket, client: Client, deviceId: string): boolean {
  const existing = deviceSockets.get(deviceId);
  // A device already holding a slot is reconnecting into it, not asking for another.
  if (!existing && !canAcceptDevice(deviceConnectionCount())) {
    send(ws, { type: 'scorer_refused', reason: 'server_full' });
    return false;
  }
  if (existing && existing !== ws) {
    const stale = getClient(existing);
    if (stale) stale.deviceId = null;
    send(existing, { type: 'scorer_refused', reason: 'unpaired' });
  }
  client.deviceId = deviceId;
  deviceSockets.set(deviceId, ws);
  const owner = ownerOf(deviceId);
  const target = owner ? resolveScoringTarget(owner) : null;
  if (target) logSessionEvent(target.match.id, 'camera.connected', 'camera', {
    cameraId: deviceId, cameraName: scorerLabel(deviceId), active: isCameraActive(deviceId),
  });
  publishScorerState(deviceId);
  return true;
}


// A command is addressed to one live socket incarnation and one current claiming owner.
const cameraControlPending=new Map<string,{owner:string;ownerSocket:WebSocket;deviceId:string;deviceSocket:WebSocket;requestId:string;expires:number}>();
function pruneCameraControls(){for(const [id,p] of cameraControlPending)if(p.expires<Date.now()||ownerOf(p.deviceId)!==p.owner||deviceSockets.get(p.deviceId)!==p.deviceSocket)cameraControlPending.delete(id);}
export function handleCameraControl(ws:WebSocket,msg:any):void{
 pruneCameraControls();const client=getClient(ws);
 if(!client||client.deviceId||typeof msg.deviceId!=='string'||typeof msg.requestId!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(msg.requestId))return;
 const device=devicesForSession(client.sessionId).find(d=>d.deviceId===msg.deviceId);
 const socket=deviceSockets.get(msg.deviceId);
 const error=(message:string)=>send(ws,{type:'camera_control_state',deviceId:msg.deviceId,label:device?.label??'',requestId:msg.requestId,error:message});
 if(!validCameraControlAction(msg.action)){error('Ungültige Kameraeinstellung.');return;}
 if(!device||ownerOf(msg.deviceId)!==client.sessionId){error('Diese Kamera ist dieser Spielanzeige nicht zugeordnet.');return;}
 if(!socket||!device.online){error('Die Kamera ist nicht verbunden.');return;}
 // Private owner controls and preview do not publish to match participants.
 if([...cameraControlPending.values()].some(p=>p.owner===client.sessionId&&p.requestId===msg.requestId))return;
 if([...cameraControlPending.values()].filter(p=>p.owner===client.sessionId&&p.deviceId===msg.deviceId).length>=4){error('Die Kamera bearbeitet noch eine Anfrage.');return;}
 const id=randomUUID();cameraControlPending.set(id,{owner:client.sessionId,ownerSocket:ws,deviceId:msg.deviceId,deviceSocket:socket,requestId:msg.requestId,expires:Date.now()+15000});
 const board=client.boardKey;
 const capture=['preview','calibration_begin','calibration_capture'].includes(msg.action.kind);
 if(capture&&board)registerCameraPreview(id,board,msg.deviceId,()=>ownerOf(msg.deviceId)===client.sessionId&&deviceSockets.get(msg.deviceId)===socket&&findSessionSocket(client.sessionId)===ws&&socket.readyState===socket.OPEN&&ws.readyState===ws.OPEN&&devicesForSession(client.sessionId).some(d=>d.deviceId===msg.deviceId&&d.online),()=>cameraControlPending.has(id));
 send(socket,{type:'camera_control_request',requestId:id,action:msg.action,...(capture&&board?{previewToken:id}:{})});
}
export function handleCameraControlResult(ws:WebSocket,msg:any):void{
 pruneCameraControls();if(typeof msg.requestId!=='string')return;
 const p=cameraControlPending.get(msg.requestId);if(!p||p.deviceSocket!==ws||getClient(ws)?.deviceId!==p.deviceId)return;
 cameraControlPending.delete(msg.requestId);
 if(ownerOf(p.deviceId)!==p.owner||findSessionSocket(p.owner)!==p.ownerSocket)return;
 const device=devicesForSession(p.owner).find(d=>d.deviceId===p.deviceId);if(!device)return;
 const error=typeof msg.error==='string'?msg.error.slice(0,250):undefined;
 const state=msg.state;
 if(typeof state?.previewFrame?.image==='string'&&state.previewFrame.image.startsWith('/api/')&&state.previewFrame.image!=='/api/dartbrain/camera-preview/'+msg.requestId){send(p.ownerSocket,{type:'camera_control_state',deviceId:p.deviceId,label:device.label,requestId:p.requestId,error:'Die Bildreferenz gehört zu einer anderen Kameraanfrage.'});return;}
 if(state!==undefined&&!validCameraControlSnapshot(state)){send(p.ownerSocket,{type:'camera_control_state',deviceId:p.deviceId,label:device.label,requestId:p.requestId,error:'Die Kamera hat ungültige Einstellungen gemeldet.'});return;}
 send(p.ownerSocket,{type:'camera_control_state',deviceId:p.deviceId,label:device.label,requestId:p.requestId,...(error?{error}:{}),...(state?{state}:{})});
}


/** Private preview sessions never enter a public media roster or match broadcast. */
const privateCameraPreviews = new Map<
  string,
  { owner: string; ownerSocket: WebSocket; deviceId: string; deviceSocket: WebSocket; expires: number }
>();
function stopPrivateCameraPreview(id: string, reason?: string) {
  const entry = privateCameraPreviews.get(id);
  if (!entry) return;
  privateCameraPreviews.delete(id);
  send(entry.deviceSocket, { type: 'camera_preview_request', previewId: id, active: false });
  send(entry.ownerSocket, {
    type: 'camera_preview_signal',
    previewId: id,
    deviceId: entry.deviceId,
    error: reason ?? 'Die private Vorschau wurde beendet.',
  });
}
function releasePrivateCameraPreviews(client: Client) {
  for (const [id, entry] of privateCameraPreviews)
    if (client.deviceId === entry.deviceId || (!client.deviceId && client.sessionId === entry.owner))
      stopPrivateCameraPreview(id);
}
function prunePrivateCameraPreviews() {
  for (const [id, entry] of privateCameraPreviews)
    if (
      entry.expires < Date.now() ||
      ownerOf(entry.deviceId) !== entry.owner ||
      findSessionSocket(entry.owner) !== entry.ownerSocket ||
      deviceSockets.get(entry.deviceId) !== entry.deviceSocket
    )
      stopPrivateCameraPreview(id);
}
export function handlePrivateCameraPreview(ws: WebSocket, msg: any): void {
  prunePrivateCameraPreviews();
  const client = getClient(ws);
  if (!client || !validPrivatePreviewId(msg.previewId)) return;
  if (msg.type === 'camera_preview_start') {
    if (client.deviceId || findSessionSocket(client.sessionId) !== ws || typeof msg.deviceId !== 'string')
      return;
    const device = devicesForSession(client.sessionId).find((d) => d.deviceId === msg.deviceId),
      socket = deviceSockets.get(msg.deviceId);
    if (!device || !device.online || ownerOf(msg.deviceId) !== client.sessionId || !socket) {
      send(ws, {
        type: 'camera_preview_signal',
        previewId: msg.previewId,
        deviceId: msg.deviceId,
        error: 'Diese Kamera ist nicht für diese Anzeige verfügbar.',
      });
      return;
    }
    const previous = privateCameraPreviews.get(msg.previewId);
    if (
      previous &&
      (previous.ownerSocket !== ws || previous.deviceSocket !== socket || previous.deviceId !== msg.deviceId)
    )
      return;
    // One camera-to-display stream, even if a stale component requests a second session.
    for (const [id, entry] of privateCameraPreviews)
      if (entry.ownerSocket === ws && entry.deviceId === msg.deviceId && id !== msg.previewId)
        stopPrivateCameraPreview(id);
    if (
      !previous &&
      [...privateCameraPreviews.values()].filter((e) => e.owner === client.sessionId).length >= 4
    )
      return;
    privateCameraPreviews.set(msg.previewId, {
      owner: client.sessionId,
      ownerSocket: ws,
      deviceId: msg.deviceId,
      deviceSocket: socket,
      expires: Date.now() + PRIVATE_PREVIEW_LEASE_MS,
    });
    send(socket, { type: 'camera_preview_request', previewId: msg.previewId, active: true });
    return;
  }
  const entry = privateCameraPreviews.get(msg.previewId);
  if (!entry) return;
  if (msg.type === 'camera_preview_stop') {
    if (entry.ownerSocket === ws && !client.deviceId && msg.deviceId === entry.deviceId)
      stopPrivateCameraPreview(msg.previewId);
    return;
  }
  if (!validPrivatePreviewSignal(msg)) return;
  const source = entry.deviceSocket === ws && client.deviceId === entry.deviceId;
  const owner = entry.ownerSocket === ws && !client.deviceId && client.sessionId === entry.owner;
  if (!source && !owner) return;
  if (msg.description && msg.description.type !== (source ? 'offer' : 'answer')) return;
  const result = {
    type: 'camera_preview_signal' as const,
    previewId: msg.previewId,
    deviceId: entry.deviceId,
    ...(msg.description ? { description: msg.description } : { error: msg.error }),
  };
  send(source ? entry.ownerSocket : entry.deviceSocket, result);
}
