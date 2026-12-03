import type { WebSocket } from 'ws';
import type { MatchState } from '../shared/types';
import type { Client } from './types';
import { turnKeyOf } from '../shared/matchFormat';
import type { SetDartSlotMessage } from '../shared/protocol';
import { logSessionEvent } from './sessionLog';
import { cameraScoringDiagnostic } from './cameraDiagnostics';
import { boardPointForAnnotation,recordTrainingCorrection,withdrawTrainingSample } from './trainingStore';
import { validateDartThrow } from './validation';
import { addDartToMatch,correctDartInMatch,deleteDartFromMatch,setX01DartSlot,undoDartFromMatch,submitVisitToMatch,visitAt } from './match';
import { send,holdsPlayer,playersOf,matchMessage } from './connections';
import { commitScoredMatch,commitManualVisit } from './scoringDevices';

/** Gameplay mutations share the transport's seat check without owning connection lifetimes. */
export function createDartHandlers(requireMatch:(ws:WebSocket)=>{client:Client;match:MatchState}|null) {
function handleAddDart(ws: WebSocket, msg: any): void {
  const req = requireMatch(ws);
  if (!req) return;
  const { client, match } = req;

  const dart = validateDartThrow(msg.dart);
  if (!dart) { logSessionEvent(match.id, 'dart.rejected', 'game', { reason: 'invalid-coordinates' }); send(ws, { type: 'error', message: 'Invalid dart coordinates' }); return; }

  const current = match.players[match.currentPlayerIndex];
  if (!current) { send(ws, { type: 'error', message: 'No current player' }); return; }
  if (!holdsPlayer(client, current.id)) {
    send(ws, { type: 'error', message: 'You can only throw darts for your own player' });
    return;
  }

  const result = addDartToMatch(match, current.id, dart);
  if (!result.success) { logSessionEvent(match.id, 'dart.rejected', 'game', { reason: result.error }); send(ws, { type: 'error', message: result.error }); return; }

  commitScoredMatch(result.match);
}

function handleCorrectDart(ws: WebSocket, msg: any): void {
  const req = requireMatch(ws);
  if (!req) return;
  const { client, match } = req;
  const player = match.players[match.currentPlayerIndex];
  if (!player || !holdsPlayer(client, player.id)) {
    send(ws, { type: 'error', message: 'You can only correct your own darts' });
    return;
  }
  let input = msg.dart;
  if (msg.imageTip !== undefined) {
    try {
      const [x, y] = boardPointForAnnotation(msg.dartId, client.boardKey, msg.imageTip, msg.imageId);
      input = { x, y };
    } catch {
      send(ws, { type: 'error', message: 'Die Spitze konnte keinem freigegebenen Originalbild zugeordnet werden.' });
      return;
    }
  }
  const dart = validateDartThrow(input);
  if (!dart) { send(ws, { type: 'error', message: 'Invalid dart coordinates' }); return; }
  const result = correctDartInMatch(match, msg.visitId, msg.dartId, dart);
  if (!result.success) { send(ws, { type: 'error', message: result.error }); return; }
  const visit = result.match.currentVisit!;
  const index = visit.darts.findIndex(item => item.id === msg.dartId);
  const original = match.currentVisit!.darts[index];
  const samePoint = msg.imageTip !== undefined && original.x === dart.x && original.y === dart.y;
  const revised = { ...(samePoint ? original : visit.darts[index]) };
  delete revised.tipConfirmed;
  {
    try {
      const saved = recordTrainingCorrection(revised, client.boardKey, msg.imageTip, msg.imageId);
      if (saved && msg.imageTip !== undefined) revised.tipConfirmed = true;
    } catch { send(ws, { type: 'error', message: 'Wurf übernommen. Die Trainingsmarkierung konnte nicht gespeichert werden.' }); }
  }
  const darts = visit.darts.map((item, i) => i === index ? revised : item);
  logSessionEvent(match.id, 'dart.corrected', 'game', { dartId: revised.id, visitId: visit.id, imageId: typeof msg.imageId === 'string' ? msg.imageId : undefined, before: { label: original.score.label, points: original.score.points, x: original.x, y: original.y }, after: { label: revised.score.label, points: revised.score.points, x: revised.x, y: revised.y }, tipConfirmed: revised.tipConfirmed === true });
  cameraScoringDiagnostic('score.dart-corrected', { dartId: revised.id, dart: index + 1, from: original.score.label,
    to: revised.score.label, x: revised.x, y: revised.y });
  commitScoredMatch({ ...result.match, currentVisit: { ...visit, darts } }, 'correction');
}

function handleSetDartSlot(ws: WebSocket, { target, dart: input }: SetDartSlotMessage, remove=false): void {
  const req = requireMatch(ws);
  if (!req) return;
  const { client, match } = req;
  const reject = (message: string) => send(ws, { type: 'error', code: 'dart_slot_rejected', message });
  if (target?.kind !== 'current' && target?.kind !== 'history') {
    reject('Die Aufnahme konnte nicht gefunden werden.');
    return;
  }
  const playerId = target.kind === 'current' ? match.players[match.currentPlayerIndex]?.id
    : Number.isInteger(target.leg) && Number.isInteger(target.visit) ? visitAt(match, target.leg, target.visit)?.playerId : undefined;
  if (!playerId || !holdsPlayer(client, playerId)) {
    reject('Du kannst nur Aufnahmen deiner Spieler bearbeiten.');
    return;
  }
  const replacement = validateDartThrow(input);
  if (!replacement) { reject('Ungültiger Dartwert.'); return; }
  const result = setX01DartSlot(match, target, replacement, remove);
  if (!result.success) { reject(result.error); return; }
  logSessionEvent(match.id, remove?'dart.deleted':'dart.slot-edited', 'game', { dartId: result.dart.id, playerId, before: { label: result.original?.score.label, points: result.original?.score.points }, after: { label: result.dart.score.label, points: result.dart.score.points }, visit: target.kind === 'history' ? target.visit : match.visits.length + 1, dartNumber: target.slot + 1 });
  cameraScoringDiagnostic('score.dart-slot-edited', { kind: target.kind, dartId: result.dart.id, dart: target.slot + 1,
    from: result.original?.score.label, to: result.dart.score.label });
  try { if(remove)withdrawTrainingSample(result.dart.id, client.boardKey);else recordTrainingCorrection(result.dart, client.boardKey); }
  catch { reject(remove?'Der Wurf wurde nicht gelöscht, weil seine Trainingsmarkierung nicht gesichert werden konnte.':'Wurf übernommen. Die Trainingsmarkierung konnte nicht gespeichert werden.'); if(remove)return; }
  if (target.kind === 'current') commitScoredMatch(result.match);
  else commitScoredMatch(result.match, 'correction', playerId);
}

function handleDeleteDart(ws: WebSocket, msg: { visitId: string; dartId: string; expected: string }): void {
  const req = requireMatch(ws); if (!req) return;
  const {client, match} = req;
  if (!match.currentVisit || !holdsPlayer(client, match.currentVisit.playerId)) { send(ws, {type:'error',message:'Du kannst nur eigene offene Würfe löschen.'}); return; }
  const result = deleteDartFromMatch(match, msg.visitId, msg.dartId, msg.expected);
  if (!result.success) { send(ws, {type:'error',message:result.error}); return; }
  try { withdrawTrainingSample(result.removed.id, client.boardKey); }
  catch { send(ws, {type:'error',message:'Der Wurf wurde nicht gelöscht, weil seine Trainingsmarkierung nicht gesichert werden konnte.'}); return; }
  logSessionEvent(match.id,'dart.deleted','game',{dartId:result.removed.id,visitId:msg.visitId,label:result.removed.score.label,points:result.removed.score.points});
  commitScoredMatch(result.match,'undo');
}

function handleUndoDart(ws: WebSocket): void {
  const req = requireMatch(ws);
  if (!req) return;
  const { client, match } = req;

  const cv = match.currentVisit;
  if (!cv || cv.darts.length === 0) { send(ws, { type: 'error', message: 'No darts to undo' }); return; }
  if (!holdsPlayer(client, cv.playerId)) {
    send(ws, { type: 'error', message: 'You can only undo your own darts' });
    return;
  }

  const result = undoDartFromMatch(match);
  if (!result.success) { send(ws, { type: 'error', message: result.error }); return; }

  const removed = cv.darts.at(-1);
  if (removed) logSessionEvent(match.id, 'dart.undone', 'game', { dartId: removed.id, visitId: cv.id, label: removed.score.label, points: removed.score.points });
  if (removed) cameraScoringDiagnostic('score.dart-undone', { dartId: removed.id, dart: cv.darts.length, score: removed.score.label });
  if (removed?.detection) {
    try { withdrawTrainingSample(removed.id, client.boardKey); }
    catch { send(ws, { type: 'error', message: 'Wurf zurückgenommen. Das Trainingsbild konnte nicht entfernt werden.' }); }
  }
  commitScoredMatch(result.match, 'undo');
}

function handleSubmitVisit(ws: WebSocket, expectedTurn?: unknown): void {
  const req = requireMatch(ws);
  if (!req) return;
  const { client, match } = req;

  if (expectedTurn !== undefined && expectedTurn !== turnKeyOf(match)) {
    send(ws, matchMessage('match_state', match));
    return;
  }

  // An empty visit has no currentVisit yet, but still belongs to the player whose turn it is.
  const playerId = match.currentVisit?.playerId ?? match.players[match.currentPlayerIndex]?.id;
  if (!playerId || !holdsPlayer(client, playerId)) {
    send(ws, { type: 'error', message: 'You can only submit your own visit' });
    return;
  }

  const boardId = match.players.find(player => player.id === playerId)?.boardId ?? playerId;
  if (!match.currentVisit?.darts.length && match.cameraBoardsAwaitingClear?.includes(boardId)) {
    cameraScoringDiagnostic('score.manual-submit-ignored', { reason: 'waiting-for-empty-board' });
    send(ws, matchMessage('match_state', match));
    return;
  }

  const submitResult = submitVisitToMatch(match);
  if (!submitResult.success) { send(ws, { type: 'error', message: submitResult.error }); return; }

  commitManualVisit(match, submitResult.match, client.sessionId, playersOf(client));
}

return {handleAddDart,handleCorrectDart,handleSetDartSlot,handleDeleteDart,handleUndoDart,handleSubmitVisit};
}
