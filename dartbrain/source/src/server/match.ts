// The match layer: everything about a match that is not a rule of the game mode.
//
// It owns the structure — a match is a number of sets, a set is a number of legs, a leg is one
// play-through of the game mode — as well as whose visit it is and the lifecycle. It holds a dart in
// the current visit and asks the mode what that means; it never interprets one itself.

import type { CurrentVisit, DartThrow, MatchState, ModePanel, ModeView, Visit, PendingCheckout } from '../shared/types';
import { boardCount } from '../shared/types';
import { matchWinnerOf, standingsOf, starterIndex, turnKeyOf, MAX_VISITS_PER_LEG } from '../shared/matchFormat';
import { dartSlotVersion, type DartSlotTarget } from '../shared/visitEdits';
import { getMode } from './modes/types';
import type { GameMode, LegContext } from './modes/types';

type Failure = { success: false; error: string };

function activeMode(match: MatchState): GameMode | Failure {
  if (match.status !== 'in_progress') return { success: false, error: 'Match is not in progress' };
  const mode = getMode(match.settings.mode);
  if (!mode) return { success: false, error: `Unknown game mode: ${match.settings.mode}` };
  return mode;
}

function isFailure(value: GameMode | Failure): value is Failure {
  return 'success' in value;
}

/**
 * The current leg, as the mode sees it — one leg, with no sight of the match around it.
 *
 * A new leg needs no reset: it starts with an empty visit list, and everything the mode derives
 * starts over with it. Completed legs move into `match.legs`; cancellation can retain unfinished
 * current-leg history. The match layer owns the summary screen in either case.
 */
export function legContext(match: MatchState): LegContext {
  const visit = match.currentVisit;
  return {
    settings: match.settings.modeSettings,
    players: match.players,
    currentPlayerId: match.currentVisit?.playerId ?? match.players[match.currentPlayerIndex].id,
    visits: match.visits,
    currentVisit: visit?.countedDarts === undefined ? visit : { ...visit, darts: visit.darts.slice(0, visit.countedDarts) },
  };
}

/** Whether the visit in progress is locked, per the mode. */
function lockedNow(mode: GameMode, match: MatchState): boolean {
  return mode.isVisitLocked(legContext(match));
}

export function addDartToMatch(
  match: MatchState,
  playerId: string,
  dart: DartThrow,
): { success: true; match: MatchState; locked: boolean } | Failure {
  const mode = activeMode(match);
  if (isFailure(mode)) return mode;

  const currentPlayer = match.players[match.currentPlayerIndex];
  if (playerId !== currentPlayer.id) return { success: false, error: 'Not your turn' };

  const cv = match.currentVisit ?? { playerId, darts: [], locked: false };
  // A locked visit takes no further dart. Saying so is not an error: the camera keeps the dart
  // tracked, and a person simply cannot click the board.
  if (cv.locked || cv.darts.length >= mode.dartsPerVisit(match.settings.modeSettings)) {
    return { success: true, match, locked: true };
  }

  const next: MatchState = { ...match, currentVisit: {
    id: cv.id ?? crypto.randomUUID(), playerId,
    // Input cannot choose an evidence identity, even when replacing identical coordinates.
    darts: [...cv.darts, { ...dart, id: crypto.randomUUID() }], locked: false,
  } };
  const locked = lockedNow(mode, next);
  next.currentVisit = { ...next.currentVisit!, locked };
  return { success: true, match: next, locked };
}

/** Reapply the mode's normal stop rule in throw order. A later dart can count again after another edit. */
function rejudgeVisit(mode: GameMode, match: MatchState, visit: CurrentVisit, darts: DartThrow[]): MatchState {
  const next = { ...match, currentVisit: { id: visit.id, playerId: visit.playerId, darts, locked: false } };
  const context = legContext(next);
  for (let count = 1; count <= darts.length; count++) {
    const prefix = { ...next.currentVisit, darts: darts.slice(0, count) };
    if (mode.isVisitLocked({ ...context, currentVisit: prefix })) {
      return { ...next, currentVisit: {
        ...next.currentVisit, locked: true, ...(count < darts.length ? { countedDarts: count } : {}),
      } };
    }
  }
  return next;
}

function finalizeMatchVisit(mode: GameMode, match: MatchState) {
  const context = legContext(match);
  const original = match.currentVisit?.darts;
  if (context.currentVisit && context.currentVisit.darts.some(dart => dart.unfilled)) {
    context.currentVisit = { ...context.currentVisit, darts: context.currentVisit.darts.map(dart => dart.unfilled ? missedDart() : dart) };
  }
  const finalized = mode.finalizeVisit(context);
  if (mode.id === 'x01' && original && (original.length !== finalized.visit.darts.length
    || original.some((dart, index) => dart !== finalized.visit.darts[index]))) {
    return { ...finalized, visit: { ...finalized.visit, recordedDarts: original } };
  }
  return finalized;
}

function missedDart(): DartThrow {
  return { x: 0, y: 0, score: { label: 'miss', points: 0, mult: 0, base: 0 } };
}

export function visitAt(match: MatchState, leg: number, visit: number): Visit | undefined {
  return (leg === match.legs.length ? match.visits : match.legs[leg]?.visits)?.[visit];
}

/** Recalculate the edited visit and later scoring in its leg using the mode's normal rules. */
export function setX01DartSlot(
  match: MatchState, target: DartSlotTarget, replacement: DartThrow, remove = false,
): { success: true; match: MatchState; dart: DartThrow; original?: DartThrow } | Failure {
  const mode = activeMode(match);
  if (isFailure(mode)) return mode;
  if (mode.id !== 'x01' || !Number.isInteger(target.slot) || target.slot < 0
    || target.slot >= mode.dartsPerVisit(match.settings.modeSettings)) {
    return { success: false, error: 'Dieser Dartplatz ist ungültig.' };
  }
  const playerId = match.players[match.currentPlayerIndex]?.id;
  const open = match.currentVisit ?? { playerId, darts: [], locked: false };
  const archived = target.kind === 'history' && target.matchId === match.id ? visitAt(match, target.leg, target.visit) : undefined;
  if (target.kind === 'current' ? target.turn !== turnKeyOf(match) : !archived) {
    return { success: false, error: 'Die Aufnahme ist nicht mehr verfügbar.' };
  }
  const darts = [...(archived ? archived.recordedDarts ?? archived.darts : open.darts)];
  const original = darts[target.slot];
  if (target.expected !== dartSlotVersion(original) || (!remove && !archived && original && !original.unfilled) || (remove && (!original || original.unfilled))) {
    return { success: false, error: 'Dieser Dartplatz hat sich geändert. Öffne ihn erneut.' };
  }
  const dart: DartThrow = remove ? original! : { ...replacement, id: original?.id ?? crypto.randomUUID(),
    ...(archived ? { corrected: true } : { enteredSlot: true }) };
  if (!remove && original?.detection) dart.detection = {
    ...original.detection, originalTip: original.detection.originalTip ?? [original.x, original.y],
  };
  while (darts.length < target.slot) darts.push({ ...missedDart(), unfilled: true });
  if (remove) darts.splice(target.slot,1);
  else darts[target.slot] = dart;

  if (target.kind === 'current') {
    const visit = { ...open, id: open.id ?? crypto.randomUUID() };
    return { success: true, match: darts.length ? rejudgeVisit(mode, match, visit, darts) : {...match,currentVisit:undefined}, dart, original };
  }

  const leg = match.legs[target.leg];
  const previous = leg?.visits ?? match.visits;
  const visits = previous.slice(0, target.visit);
  for (let index = target.visit; index < previous.length; index++) {
    const entry = previous[index];
    const throws = index === target.visit ? darts : entry.recordedDarts ?? entry.darts;
    const currentVisit = { playerId: entry.playerId, darts: throws, locked: false };
    const replay = rejudgeVisit(mode, { ...match, visits }, currentVisit, throws);
    const scored = finalizeMatchVisit(mode, replay);
    const expectedWinner = index === previous.length - 1 ? leg?.winnerId ?? null : null;
    if (scored.legWinnerId !== expectedWinner) {
      return { success: false, error: 'Diese Änderung würde den Abschluss des Legs verschieben. Die Aufnahme wurde nicht geändert.' };
    }
    visits.push(scored.visit);
  }
  if (leg) {
    const legs = [...match.legs];
    legs[target.leg] = { ...leg, visits };
    return { success: true, match: { ...match, legs }, dart, original };
  }
  const updated = { ...match, visits };
  return { success: true, dart, original, match: match.currentVisit
    ? rejudgeVisit(mode, updated, match.currentVisit, match.currentVisit.darts) : updated };
}

export function correctDartInMatch(
  match: MatchState, visitId: string, dartId: string, replacement: DartThrow,
): { success: true; match: MatchState } | Failure {
  const mode = activeMode(match);
  if (isFailure(mode)) return mode;
  const visit = match.currentVisit;
  if (!visit || !visitId || visit.id !== visitId) return { success: false, error: 'This visit is no longer open' };
  const index = visit.darts.findIndex(dart => dart.id === dartId);
  if (!dartId || index < 0) return { success: false, error: 'This dart is no longer in the visit' };

  const darts = [...visit.darts];
  const original = darts[index];
  darts[index] = { ...original, x: replacement.x, y: replacement.y, score: replacement.score, corrected: true };
  if (original.detection) {
    darts[index].detection = {
      ...original.detection,
      originalTip: original.detection.originalTip ?? [original.x, original.y],
    };
  }
  return { success: true, match: rejudgeVisit(mode, match, visit, darts) };
}

/** Delete one false detection from the open visit. Remaining throws keep their identities and order. */
export function deleteDartFromMatch(match: MatchState, visitId: string, dartId: string, expected: string): { success: true; match: MatchState; removed: DartThrow } | Failure {
  if (typeof visitId !== 'string' || !visitId || typeof dartId !== 'string' || !dartId || typeof expected !== 'string') return { success: false, error: 'Ungültiger Wurf.' };
  const mode = activeMode(match); if (isFailure(mode)) return mode;
  const visit = match.currentVisit;
  const index = visit?.darts.findIndex(d => d.id === dartId) ?? -1;
  if (!visit || visit.id !== visitId || index < 0 || dartSlotVersion(visit.darts[index]) !== expected) return { success: false, error: 'Dieser Wurf hat sich geändert. Öffne ihn erneut.' };
  const removed = visit.darts[index];
  const darts = visit.darts.filter((_, i) => i !== index);
  while (darts.at(-1)?.unfilled) darts.pop();
  return { success: true, removed, match: darts.length ? rejudgeVisit(mode, match, visit, darts) : { ...match, currentVisit: undefined } };
}

/** Remove the last dart of the visit in progress (LIFO). Universal — the mode only re-judges the result. */
export function undoDartFromMatch(
  match: MatchState,
): { success: true; match: MatchState } | Failure {
  const mode = activeMode(match);
  if (isFailure(mode)) return mode;

  const cv = match.currentVisit;
  if (!cv || cv.darts.length <= 1) return { success: true, match: { ...match, currentVisit: undefined } };

  const darts = cv.darts.slice(0, -1);
  while (darts.at(-1)?.unfilled) darts.pop();
  return { success: true, match: darts.length
    ? rejudgeVisit(mode, match, cv, darts) : { ...match, currentVisit: undefined } };
}

/**
 * Find the next non-departed player's index in roster order, wrapping around.
 *
 * If all players are departed (or only the current one is left), returns `from`.
 */
export function nextActiveIndex(match: MatchState, from: number): number {
  const n = match.players.length;
  if (n === 0) return 0;
  for (let step = 1; step <= n; step++) {
    const i = (from + step) % n;
    if (!match.departed.includes(match.players[i].id)) return i;
  }
  return from;
}

/**
 * Submit the visit in progress.
 *
 * The mode finalizes it and says whether it won the leg; everything after that — passing the board
 * to the next active player, and what a won leg means for the match — is this layer's.
 */
export function submitVisitToMatch(
  match: MatchState,
): { success: true; match: MatchState } | Failure {
  const mode = activeMode(match);
  if (isFailure(mode)) return mode;

  const { visit, legWinnerId } = finalizeMatchVisit(mode, match);

  if (legWinnerId === null) {
    const visits = [...match.visits, visit];
    // Empty, voided and scoring visits all consume the same budget. A mode cannot keep an
    // unwinnable leg alive indefinitely. Preserve the final visit and use the normal summary path.
    if (visits.length >= MAX_VISITS_PER_LEG) {
      return { success: true, match: {
        ...match, visits, currentVisit: undefined,
        status: 'finished', winnerId: null, finishedAt: Date.now(),
      } };
    }
    // A submitted visit always passes the board on. That a visit is exactly one player's turn is a
    // property of the app, not of any mode.
    return {
      success: true,
      match: {
        ...match,
        visits,
        currentVisit: undefined,
        currentPlayerIndex: nextActiveIndex(match, match.currentPlayerIndex),
      },
    };
  }

  // The leg is over: it closes with the visit that won it, and the next one starts empty.
  const legs = [...match.legs, { visits: [...match.visits, visit], winnerId: legWinnerId }];
  const next: MatchState = { ...match, legs, visits: [], currentVisit: undefined };

  const standings = standingsOf(legs, match.settings);
  const winnerId = matchWinnerOf(standings, match.settings);

  if (winnerId) {
    next.status = 'finished';
    next.winnerId = winnerId;
    next.finishedAt = Date.now();
    return { success: true, match: next };
  }

  // Another leg, and the rota says whose throw it is, skipping anyone who has departed.
  const rawStarter = starterIndex(standings, match.players.length);
  const starter = match.departed.includes(match.players[rawStarter]?.id)
    ? nextActiveIndex(next, rawStarter)
    : rawStarter;
  next.currentPlayerIndex = starter;
  return { success: true, match: next };
}

/**
 * Whether this match gets a media mesh at all.
 *
 * A board belongs to a user, not to a player, and the mesh is built for at most two of them — which
 * covers every shape that plays today: one user holding any number of players at one shared board,
 * and two users however they split theirs. A third board is a topology nobody has designed yet, and
 * it gets no session rather than a broken one.
 *
 * Lives here rather than in media.ts so that the match layer and the wire agree on the answer by
 * construction: `matchMessage` tells the screen why its video is missing out of this same function.
 */
export function meshEligible(match: MatchState): boolean {
  return boardCount(match.players) <= 2;
}

/**
 * What the game mode says to show for this match.
 *
 * Travels with every match message. An unknown mode still has to render something, so it gets an
 * empty view rather than an exception on the broadcast path.
 */
export function viewOf(match: MatchState): ModeView {
  const mode = getMode(match.settings.mode);
  if (!mode) return { headline: '', playerScores: {}, visitTotal: '', dartsPerVisit: 0, history: [] };
  const checkout = pendingCheckout(match);
  return { ...mode.view(legContext(match)), ...(checkout && { checkout }) };
}

/**
 * The mode's own block of the match screen, if it draws one.
 *
 * Handed the whole match, unlike the view: this is the mode extending the match UI, not describing a
 * leg. A mode without a panel simply has nothing here.
 */
export function panelOf(match: MatchState): ModePanel | undefined {
  return getMode(match.settings.mode)?.panel?.(match);
}


/** A local checkout is announced immediately but remains editable until the player starts the next round. */
export function pendingCheckout(match: MatchState): PendingCheckout | undefined {
  if (!match.localMatch || match.status !== 'in_progress' || match.settings.mode !== 'x01' || !match.currentVisit?.locked) return;
  const mode = getMode(match.settings.mode);
  if (!mode) return;
  const { visit, legWinnerId } = finalizeMatchVisit(mode, match);
  if (!legWinnerId || visit.voided) return;
  const next = submitVisitToMatch(match);
  if (!next.success) return;
  const dart = visit.darts.at(-1);
  if (!dart) return;
  return {
    key: `${match.id}/${match.legs.length + 1}/${match.currentVisit.id}/${match.currentVisit.darts.map(d => `${d.id}:${d.score.label}`).join(',')}`,
    leg: match.legs.length + 1, winnerId: legWinnerId, winningDartId: dart.id,
    label: dart.score.label, points: dart.score.points, visit,
    matchFinished: next.match.status === 'finished',
    setFinished: standingsOf(next.match.legs, next.match.settings).setsPlayed > standingsOf(match.legs, match.settings).setsPlayed,
  };
}

/** The terminal dart is known before the visit is advanced, including camera input. */
export function pendingBust(match: MatchState): boolean {
  if (match.status !== 'in_progress' || match.settings.mode !== 'x01' || !match.currentVisit?.locked) return false;
  const mode = getMode(match.settings.mode);
  if (!mode) return false;
  const { visit } = finalizeMatchVisit(mode, match);
  return visit.voided && visit.voidReason === 'bust';
}
