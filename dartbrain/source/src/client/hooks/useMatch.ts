import { useState, useCallback, useRef } from 'react';
import type { ServerMessage } from '../../shared/protocol';
import type { DartThrow, MatchState, MatchSettings, Lobby, ModePanel, ModeView, Player, RematchAnswer } from '../../shared/types';
import type { ModeDescriptor } from '../../shared/settings';
import { turnKeyOf, type Standings } from '../../shared/matchFormat';
import type { DartSlotTarget } from '../../shared/visitEdits';
import { useWebSocket } from './useWebSocket';
import { saveReconnectInfo, clearReconnectInfo, loadReconnectInfo, rememberLocalMatch, forgetSavedLocalMatch, type SavedLocalMatch } from '../lib/ws';
import { acknowledgesLocalMatchPreferences, loadLocalMatchPreferences, patchLocalMatchPreferences, saveLocalMatchPreferences } from '../lib/localMatchPreferences';

/**
 * @param onServerMessage - Also called for every frame, before this hook handles it. Lets a second
 *   concern (scoring devices) share the one socket without this hook knowing anything about it.
 */
export function useMatch(onServerMessage?: (msg: ServerMessage) => void) {
  const [lobby, setLobby] = useState<Lobby | null>(null);
  const [match, setMatch] = useState<MatchState | null>(null);
  const [view, setView] = useState<ModeView | null>(null);
  /** Legs and sets won, derived once by the server so every consumer reads the same figures. */
  const [standings, setStandings] = useState<Standings | null>(null);
  const [panel, setPanel] = useState<ModePanel | undefined>(undefined);
  /**
   * This match has no media mesh because of its own shape — more than two boards. Told by the
   * server rather than worked out here, so "how many boards is too many" is stated once.
   */
  const [mediaDisabled, setMediaDisabled] = useState(false);
  /** What this deployment can play. Sent once on connect; the lobby is built from it. */
  const [modes, setModes] = useState<ModeDescriptor[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [ownPlayerIds, setOwnPlayerIds] = useState<string[]>([]);
  const [isSpectator, setIsSpectator] = useState(false);
  /** Whether this user created the lobby it is in. The server's answer, not a comparison we make. */
  const [isHost, setIsHost] = useState(false);
  /**
   * Something that happened *to* this tab and has to be explained on the screen it lands on — as
   * opposed to `error`, which answers a request this tab made.
   */
  const [notice, setNotice] = useState<string | null>(null);
  /** Advances after a spectator request so media_join is ordered behind it on that socket. */
  const [roomGeneration, setRoomGeneration] = useState(0);

  const pendingTurnRef = useRef<string | null>(null);
  const modesRef = useRef<ModeDescriptor[]>([]);
  const localSettingsRef = useRef<{ lobbyId: string; settings: MatchSettings; dirty: boolean } | null>(null);
  const [submitPending, setSubmitPending] = useState(false);

  const extraHandlerRef = useRef(onServerMessage);
  extraHandlerRef.current = onServerMessage;

  const resetRoom = useCallback(() => {
    localSettingsRef.current = null;
    setLobby(null);
    setMatch(null);
    setView(null);
    setStandings(null);
    setPanel(undefined);
    setMediaDisabled(false);
    setOwnPlayerIds([]);
    setIsSpectator(false);
    setIsHost(false);
    clearReconnectInfo();
  }, []);

  const handleMessage = useCallback((msg: any) => {
    extraHandlerRef.current?.(msg);

    if ((msg.type === 'lobby_state' || msg.type === 'match_state' || msg.type === 'match_started')
      && msg.youAreSpectator === true) {
      // Drop participant identity only after the server accepts the role change.
      forgetSavedLocalMatch(loadReconnectInfo()?.matchId);
      clearReconnectInfo();
      setOwnPlayerIds([]);
      setIsHost(false);
    }

    if (['match_started', 'match_state', 'match_finished'].includes(msg.type) && msg.match.localMatch) {
      const seat = loadReconnectInfo();
      if (seat && seat.matchId === msg.match.id) {
        if (msg.match.status === 'in_progress') {
          rememberLocalMatch({ matchId: msg.match.id, token: seat.token,
            players: msg.match.players.map((p: Player) => p.name).join(' · '), expiresAt: msg.match.expiresAt });
        } else {
          forgetSavedLocalMatch(seat.matchId);
          // Confirmed household cancellations revoke every seat. A natural finish keeps its
          // credential for the summary/rematch; a cancelled game must never resume on reload.
          if (msg.match.winnerId === null && msg.match.players.length > 0
              && msg.match.players.every((player: Player) => msg.match.departed.includes(player.id))) {
            clearReconnectInfo();
          }
        }
      }
    }

    if (pendingTurnRef.current !== null && (
      msg.type === 'error' || msg.type === 'match_finished' || msg.type === 'match_started'
      || msg.type === 'lobby_state' || msg.type === 'match_closed' || msg.type === 'seat_taken_over'
      || (msg.type === 'match_state' && (msg.yourPlayerIds !== undefined || turnKeyOf(msg.match) !== pendingTurnRef.current))
    )) {
      pendingTurnRef.current = null;
      setSubmitPending(false);
    }

    switch (msg.type) {
      // What to present if this tab is loaded again. The server sends it only to a connection that
      // holds a place in the room, which is what keeps a spectator's tab from storing a claim on a
      // player it is merely watching.
      case 'resume': {
        const previous = loadReconnectInfo();
        if (previous?.matchId && previous.token === msg.token && previous.matchId !== msg.matchId) {
          forgetSavedLocalMatch(previous.matchId);
        }
        saveReconnectInfo({ lobbyId: msg.lobbyId, matchId: msg.matchId, token: msg.token });
        break;
      }
      case 'lobby_state': {
        const draft = localSettingsRef.current;
        if (!msg.lobby.acceptsJoins && !msg.lobby.apiManaged) {
          if (!draft || draft.lobbyId !== msg.lobby.id) {
            localSettingsRef.current = { lobbyId: msg.lobby.id, settings: msg.lobby.settings, dirty: false };
          } else if (!draft.dirty || acknowledgesLocalMatchPreferences(msg.lobby.settings, draft.settings)) {
            // Only explicit input writes preferences. Replies may carry defaults for a mode
            // the user has already switched away from while this frame was in flight.
            localSettingsRef.current = { lobbyId: msg.lobby.id, settings: msg.lobby.settings, dirty: false };
          }
        } else localSettingsRef.current = null;
        setLobby(msg.lobby);
        setMatch(null);
        setView(null);
        setStandings(null);
        setPanel(undefined);
        setMediaDisabled(false);
        // Only a message addressed to this connection names its players; a broadcast names nobody's.
        // So "mine is gone" cannot be said by the absence of the field — it is the player itself no
        // longer being in the lobby, which is what removing your own player looks like from here.
        if (msg.yourPlayerIds !== undefined) setOwnPlayerIds(msg.yourPlayerIds);
        else setOwnPlayerIds((mine) => mine.filter((id) => msg.lobby.players.some((p: Player) => p.id === id)));
        // Addressed either way — `false` is as much an answer as `true`, and only a broadcast leaves
        // the question alone.
        if (msg.youAreHost !== undefined) setIsHost(msg.youAreHost);
        if (msg.youAreSpectator !== undefined) setIsSpectator(msg.youAreSpectator);
        break;
      }
      case 'mode_catalog':
        modesRef.current = msg.modes;
        setModes(msg.modes);
        break;
      case 'match_state':
      case 'match_started':
        setMatch(msg.match);
        setView(msg.view);
        setStandings(msg.standings);
        setPanel(msg.panel);
        setMediaDisabled(Boolean(msg.mediaDisabled));
        setLobby(null);
        // Only a reply to this connection carries one, and it is how a reloaded tab learns which
        // players are its own — the match itself no longer says who anybody belongs to.
        if (msg.yourPlayerIds !== undefined) setOwnPlayerIds(msg.yourPlayerIds);
        // And whether it is playing at all: a user who never added a player is taken out of the
        // roster when the match starts, and this is the only thing that tells its tab so.
        if (msg.youAreSpectator !== undefined) setIsSpectator(msg.youAreSpectator);
        break;
      case 'match_finished':
        setMatch(msg.match);
        setView(msg.view);
        setStandings(msg.standings);
        setPanel(msg.panel);
        setMediaDisabled(Boolean(msg.mediaDisabled));
        // The seat still participates in the summary and rematch vote. Keep its resume token
        // until leaving, takeover, spectator admission or room closure ends that participation.
        break;
      // Another tab took this one's place — duplicating a tab copies the token that holds it. The
      // server has already taken this connection out of the room; all that is left is to stop
      // looking like a game, and above all to drop the token, or the next reconnect would take the
      // place straight back off the tab that now has it.
      case 'error':
        setError(msg.message);
        if (msg.code === 'resume_rejected') {
          forgetSavedLocalMatch(loadReconnectInfo()?.matchId);
          resetRoom();
          setNotice('Diese Partie ist beendet oder der gespeicherte Platz ist nicht mehr verfügbar.');
        }
        break;
      case 'local_match_left':
        if (loadReconnectInfo()?.matchId === msg.matchId) {
          forgetSavedLocalMatch(msg.matchId);
          resetRoom();
        }
        break;
      case 'seat_taken_over':
        resetRoom();
        setNotice('This game was opened in another tab, and continues there.');
        break;
      case 'match_closed':
      case 'lobby_abandoned':
        forgetSavedLocalMatch(loadReconnectInfo()?.matchId);
        resetRoom();
        break;
    }
  }, [resetRoom]);

  const { send, connected, generation: connectionGeneration, sessionId } = useWebSocket(handleMessage);

  const createLobby = useCallback((acceptsJoins = false, recentMatchId?: string) => {
    const settings = !acceptsJoins && !recentMatchId ? loadLocalMatchPreferences(modesRef.current) : null;
    send({ type: 'create_lobby', acceptsJoins, recentMatchId, ...(settings ? { settings } : {}) });
    setError(null);
    setNotice(null);
  }, [send]);

  const joinLobby = useCallback((inviteCode: string | string[]) => {
    send({ type: 'join_lobby', inviteCode });
    setError(null);
    setNotice(null);
  }, [send]);

  const addLocalPlayer = useCallback((playerName: string, profileId?: string) => {
    send({ type: 'add_local_player', playerName, profileId });
  }, [send]);

  const removePlayer = useCallback((playerId: string) => {
    send({ type: 'remove_player', playerId });
  }, [send]);

  const updateSettings = useCallback((settings: any) => {
    if (lobby && !lobby.acceptsJoins && !lobby.apiManaged && isHost && !isSpectator) {
      const current = localSettingsRef.current;
      const desired = patchLocalMatchPreferences(current?.lobbyId === lobby.id ? current.settings : lobby.settings, settings, modesRef.current);
      if (desired) {
        // Save on input, so immediately closing the browser does not lose the last choice.
        saveLocalMatchPreferences(desired);
        localSettingsRef.current = { lobbyId: lobby.id, settings: desired, dirty: true };
      }
    }
    send({ type: 'update_settings', settings });
  }, [send, lobby, isHost, isSpectator]);

  const startMatch = useCallback(() => {
    send({ type: 'start_match' });
  }, [send]);

  const addDart = useCallback((dart: { x: number; y: number; score: any }) => {
    send({ type: 'add_dart', dart });
  }, [send]);

  const correctDart = useCallback((visitId: string, dartId: string, dart: DartThrow, imageTip?: [number, number], imageId?: string) => {
    send({ type: 'correct_dart', visitId, dartId, dart, imageTip, imageId });
  }, [send]);

  const setDartSlot = useCallback((target: DartSlotTarget, dart: DartThrow | null) => {
    setError(null);
    send(dart ? { type: 'set_dart_slot', target, dart } : {type:'delete_dart_slot',target});
  }, [send]);

  const deleteDart = useCallback((visitId: string, dartId: string, expected: string) => {
    setError(null); send({ type: 'delete_dart', visitId, dartId, expected });
  }, [send]);

  const confirmBoardEmpty = useCallback((expectedTurn:string) => {setError(null);send({type:'confirm_board_empty',expectedTurn});},[send]);

  const undoDart = useCallback(() => {
    send({ type: 'undo_dart' });
  }, [send]);

  // No optimistic clear: the view travels with the match state, and clearing the visit locally
  // would leave the mode's strings describing a visit that is no longer on screen. Every dart
  // already round-trips, so the reply that clears it arrives on the same path as the rest.
  const submitVisit = useCallback(() => {
    if (!match || !connected || pendingTurnRef.current !== null) return;
    const expectedTurn = turnKeyOf(match);
    pendingTurnRef.current = expectedTurn;
    setSubmitPending(true);
    send({ type: 'submit_visit', expectedTurn });
  }, [match, connected, send]);

  const leaveMatch = useCallback(() => {
    send({ type: 'leave_match' });
    if (match?.localMatch && !isSpectator) return; // Keep the credential until the server confirms.
    resetRoom();
  }, [send, match?.localMatch, isSpectator, resetRoom]);

  const resumeLocalMatch = useCallback((saved: SavedLocalMatch) => {
    saveReconnectInfo({ matchId: saved.matchId, token: saved.token });
    setError(null);
    setNotice(null);
    send({ type: 'reconnect', matchId: saved.matchId, token: saved.token });
  }, [send]);

  const spectate = useCallback((id: string) => {
    // A rejected destination must leave the current role and resume credential intact.
    send({ type: 'spectate', id });
    setRoomGeneration((value) => value + 1);
  }, [send]);

  const voteRematch = useCallback((playerId: string, answer: RematchAnswer | 'neutral') => {
    send({ type: 'rematch_vote', playerId, answer });
  }, [send]);

  const reorderPlayer = useCallback((playerId: string, direction: 'up' | 'down') => {
    send({ type: 'reorder_player', playerId, direction });
  }, [send]);

  return {
    lobby,
    match,
    view,
    standings,
    panel,
    mediaDisabled,
    modes,
    error,
    notice,
    connected,
    connectionGeneration,
    connectionSessionId: sessionId,
    roomGeneration,
    send,
    ownPlayerIds,
    isSpectator,
    isHost,
    createLobby,
    resumeLocalMatch,
    joinLobby,
    addLocalPlayer,
    removePlayer,
    updateSettings,
    startMatch,
    addDart,
    correctDart,
    setDartSlot,
    confirmBoardEmpty,
    dismissError: () => setError(null),
    undoDart,
    deleteDart,
    submitVisit,
    submitPending,
    leaveMatch,
    spectate,
    reorderPlayer,
    voteRematch,
  };
}
