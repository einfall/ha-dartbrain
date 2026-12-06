import { ACCESS_CHANGED_EVENT } from '../lib/visiblePolling';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ScorerStateMessage, ServerMessage } from '../../shared/protocol';
import type { BoardTip } from '../../shared/vision/types';
import { cameraDiagnostic } from '../lib/cameraDiagnostics';
import { streamSessionDiagnostics } from '../lib/sessionDiagnostics';
import { useWebSocket } from './useWebSocket';
import {
  forgetIdentity,
  loadDeviceName,
  loadIdentity,
  saveDeviceName,
  saveIdentity,
  type ScorerIdentity,
} from '../lib/scorerStorage';
import { classifyScoringActivation, type ScoringActivation } from '../lib/scorerReconnect';
import { clearPairingCode, readPairingCode } from '../lib/pairingUrl';

export type ScorerLinkStatus = 'connecting' | 'unpaired' | 'pairing' | 'waiting' | 'active' | 'full';

/**
 * A command from the owner, with the count of how many have arrived.
 *
 * The count is the message: a command is an event, and React state is not, so the sequence is what
 * lets whoever acts on one tell a repeat from a re-render.
 */
export interface PendingCommand {
  name: 'camera_on' | 'camera_off' | 'power_off' | 'check_extra_tip';
  seq: number;
}

/**
 * The scoring device's side of the link: prove who we are, publish what the camera saw, and hold
 * the retained state the server pushes back.
 *
 * `scorer_hello` goes out on every (re)connect, which is what makes a pairing survive a server
 * restart — the server keeps nothing, and our token is the proof it needs.
 */
interface ScorerLinkOptions {
  standby?: boolean;
  /** A scorer mounted alongside the owning match page uses private, in-memory credentials. */
  integratedIdentity?: ScorerIdentity;
  integratedName?: string;
  /**
   * Also called for every frame, before this hook handles it. Lets a second concern — media — share
   * the one socket without this hook knowing anything about it, exactly as `useMatch` does for the
   * gaming frontend.
   */
  onServerMessage?: (msg: ServerMessage) => void;
}

export function useScorerLink({ standby = false, onServerMessage, integratedIdentity, integratedName }: ScorerLinkOptions = {}) {
  const integrated = integratedIdentity !== undefined;
  const [identity, setIdentity] = useState<ScorerIdentity | null>(() => integratedIdentity ?? loadIdentity());
  const [savedName, setName] = useState(() => integrated ? '' : loadDeviceName());
  const name = integrated ? integratedName ?? 'Dieses Gerät' : savedName;
  const [state, setState] = useState<ScorerStateMessage | null>(null);
  const [refusal, setRefusal] = useState<'unpaired' | 'bad_code' | 'server_full' | null>(null);
  const [pairing, setPairing] = useState(false);
  const [command, setCommand] = useState<PendingCommand | null>(null);
  const [activation, setActivation] = useState<ScoringActivation | null>(null);

  const stateRef = useRef(state);
  stateRef.current = state;
  /** The context that was authoritative immediately before this socket needed replacing. */
  const reconnectBaseline = useRef<string | null>(null);
  /** True until scorer_hello has bought the first authoritative state for this connection. */
  const awaitingFreshState = useRef(true);
  /** Distinguishes the initial connection from a reconnect with an actual baseline. */
  const hasConfirmedState = useRef(false);

  const identityRef = useRef(identity);
  identityRef.current = identity;
  /**
   * A code this page was opened with, from a scanned QR — read once, and spent once.
   *
   * A ref rather than state because it is neither rendered nor reactive: it is an instruction that
   * arrived with the page, carried out on the first connection and then gone. Reading it at mount
   * also means it survives the address bar being tidied immediately afterwards.
   */
  const pendingPairingCode = useRef<string | null>(integrated ? null : readPairingCode());
  const nameRef = useRef(name);
  nameRef.current = name;
  /** Set once `send` exists, so the pairing handler below can answer with this device's name. */
  const sendRef = useRef<(msg: object) => void>(() => {});
  const cameraReport = useRef<{ type: 'scorer_camera'; active: boolean; error?: string } | null>(null);

  const extraHandlerRef = useRef(onServerMessage);
  extraHandlerRef.current = onServerMessage;

  const handleMessage = useCallback((msg: ServerMessage) => {
    extraHandlerRef.current?.(msg);

    switch (msg.type) {
      case 'scorer_paired': {
        if (integrated) break;
        const next = { deviceId: msg.deviceId, token: msg.token };
        saveIdentity(next);
        setIdentity(next);
        setRefusal(null);
        setPairing(false);
        // A device that already had a name keeps it through a re-pairing, so say so straight away
        // rather than letting the new owner sit on the placeholder it just invented.
        if (nameRef.current) sendRef.current({ type: 'scorer_name', name: nameRef.current });
        break;
      }
      case 'scorer_state': {
        const freshConnection = awaitingFreshState.current;
        const previousStatus = stateRef.current?.status;
        const previousContextId = freshConnection
          ? reconnectBaseline.current
          : (stateRef.current?.scoringContextId ?? null);
        const kind = classifyScoringActivation(
          previousContextId,
          msg.scoringContextId,
          freshConnection && hasConfirmedState.current,
        );
        awaitingFreshState.current = false;
        hasConfirmedState.current = true;
        // A dropped socket removes the camera from the server roster even if its stream stays open.
        // Publish the current state after hello is accepted and before this connection reports tips.
        if (freshConnection && cameraReport.current) sendRef.current(cameraReport.current);
        stateRef.current = msg;
        setState(msg);
        if (!integrated && (freshConnection || previousStatus !== msg.status || previousContextId !== msg.scoringContextId)) {
          window.dispatchEvent(new Event(ACCESS_CHANGED_EVENT));
        }
        if (kind) {
          setActivation((current) => ({ kind, seq: (current?.seq ?? 0) + 1 }));
        }
        setRefusal(null);
        break;
      }
      case 'scorer_command':
        // Numbered, because the same command twice in a row is two instructions: the owner turning
        // a camera off, back on, and off again must not collapse into one.
        setCommand((current) => ({ name: msg.command, seq: (current?.seq ?? 0) + 1 }));
        break;
      case 'scorer_extra_tip_check':
        setCommand((current) => ({ name: 'check_extra_tip', seq: (current?.seq ?? 0) + 1 }));
        break;
      case 'scorer_refused':
        setRefusal(msg.reason);
        setPairing(false);
        if (msg.reason === 'unpaired') {
          // The server does not know this identity. Nothing it holds can bring it back.
          if (!integrated) {
            forgetIdentity();
            setIdentity(null);
          }
          stateRef.current = null;
          setState(null);
          cameraReport.current = null;
          reconnectBaseline.current = null;
          awaitingFreshState.current = true;
          hasConfirmedState.current = false;
          setActivation(null);
        }
        // `server_full` deliberately keeps the identity: the server having no room says nothing
        // about whether the pairing is good, and throwing it away would turn a busy minute into a
        // trip to the other screen for a new code.
        break;
    }
  }, [integrated]);

  const { send, sendBestEffort, connected } = useWebSocket(handleMessage, { resumeSession: false, standby, embeddedScorer: integrated });
  sendRef.current = send;
  useEffect(() => {
    if (!connected || !state?.loggingEnabled || !state.scoringContextId) return;
    const contextId = state.scoringContextId;
    return streamSessionDiagnostics(message => {
      if (awaitingFreshState.current || !stateRef.current?.loggingEnabled || stateRef.current.scoringContextId !== contextId) return false;
      return sendBestEffort(message);
    }, contextId);
  }, [sendBestEffort, connected, state?.loggingEnabled, state?.scoringContextId]);


  /** Everything this phone remembers about being somebody's camera, dropped. The settings stay. */
  const clearPairingState = useCallback(() => {
    if (integrated) return;
    forgetIdentity();
    setIdentity(null);
    stateRef.current = null;
    setState(null);
    cameraReport.current = null;
    reconnectBaseline.current = null;
    awaitingFreshState.current = true;
    hasConfirmedState.current = false;
    setActivation(null);
  }, [integrated]);

  /**
   * Give a pairing up from a connection that has not identified itself yet — the scanned-code path.
   *
   * The hello is not redundant. A socket may only unpair the device it is bound to, and a page that
   * has just loaded is bound to nothing, so without identifying first the old owner is never told
   * and is left with a camera in its list that is simply never coming back. Both messages go out in
   * order down one socket, so the server sees "this is who I was" and "I am giving that up" before
   * it sees anybody else's code.
   */
  const forfeitPairing = useCallback(() => {
    const current = identityRef.current;
    if (!current) return;
    send({ type: 'scorer_hello', deviceId: current.deviceId, token: current.token, name: nameRef.current });
    send({ type: 'scorer_unpair' });
    clearPairingState();
  }, [send, clearPairingState]);

  // Identify on every connection, not once on mount: a reconnect after a server restart is exactly
  // when this matters most.
  //
  // A disconnected state is stale: the phone cannot feed a match, must not queue tips and must be
  // allowed to power down. Its context id survives separately, only long enough to classify the
  // first state bought by the next scorer_hello as a resume or a genuine start.
  useEffect(() => {
    if (!connected) {
      if (!awaitingFreshState.current) {
        reconnectBaseline.current = stateRef.current?.scoringContextId ?? null;
      }
      awaitingFreshState.current = true;
      stateRef.current = null;
      setState(null);
      return;
    }
    // A scanned code outranks the pairing this phone already had. Handled here rather than in its
    // own effect so that it cannot race the hello below: on one connection this device either
    // identifies as who it was, or becomes somebody else's — never both in an order nobody chose.
    const code = pendingPairingCode.current;
    if (code) {
      pendingPairingCode.current = null;
      // Out of the address bar immediately: a pairing code is single-use, and a phone that restores
      // its tabs tomorrow morning must not greet its owner by trying to redeem a spent one.
      clearPairingCode();
      if (identityRef.current) forfeitPairing();
      setPairing(true);
      setRefusal(null);
      send({ type: 'scorer_pair', code });
      return;
    }

    const current = identityRef.current;
    if (current) {
      send({ type: 'scorer_hello', deviceId: current.deviceId, token: current.token, name: nameRef.current });
    }
  }, [connected, send, forfeitPairing]);

  useEffect(() => {
    // The owner socket may claim the temporary camera after the scorer has said hello.
    if (integrated && connected && state?.status === 'active') sendBestEffort({ type: 'scorer_name', name });
  }, [integrated, connected, state?.status, name, sendBestEffort]);

  const pair = useCallback((code: string) => {
    if (integrated) return;
    setPairing(true);
    setRefusal(null);
    send({ type: 'scorer_pair', code });
  }, [send, integrated]);

  /**
   * Deliberately forget the pairing, so this phone can be paired to another browser.
   *
   * The settings stay: they describe this camera, this lens and this phone's own name, none of
   * which changed. Only the identity goes — and the server is told, because a connection may only
   * pair while it is nobody's device, so an unpaired phone on a still-bound socket could not redeem
   * a new code.
   */
  const unpair = useCallback(() => {
    if (integrated) return;
    // No hello first, unlike `forfeitPairing`: a phone being unpaired by hand has been sitting here
    // paired, so its socket is already bound and the server knows whose device it is.
    send({ type: 'scorer_unpair' });
    clearPairingState();
    setRefusal(null);
    setPairing(false);
  }, [send, clearPairingState, integrated]);

  /**
   * What this device's camera is doing, and why it is not doing it.
   *
   * The owner's screen renders this and never its own request, because a camera can refuse to open
   * for reasons only this phone knows — a backgrounded tab, a permission that was never granted.
   */
  const setCameraActive = useCallback((active: boolean, error?: string) => {
    cameraReport.current = { type: 'scorer_camera', active, ...(error ? { error } : {}) };
    if (!awaitingFreshState.current) send(cameraReport.current);
  }, [send]);

  const scoring = connected && state?.scoring === true;
  const scoringRef = useRef(scoring);
  scoringRef.current = scoring;

  /**
   * One inference's board-space tips. An empty array is the takeout signal and must only ever be
   * sent for a frame that solved a homography — see visionRuntime's guard.
   *
   * Dropped entirely outside a match. The server discards them there anyway (`resolveScoringTarget`
   * refuses before they reach a scoring session), so every one sent was a frame's worth of bandwidth
   * spent on nothing — and a camera run for aiming or calibration produces them continuously.
   */
  const sendTips = useCallback((tips: BoardTip[], ms?: number, frameId?: string, scanId?: string) => {
    const canDispatch = scoringRef.current && !awaitingFreshState.current && cameraReport.current?.active;
    if (scanId) cameraDiagnostic('scorer.tip-report', {
      scanId, decision: canDispatch ? 'dispatch' : 'scoring-inactive', tips: tips.length, ms,
    });
    if (!canDispatch) return;
    send({ type: 'scorer_tips', tips, ms, ...(frameId && { frameId }), ...(scanId && { scanId }) });
  }, [send]);

  /** Renaming needs no pairing: a phone is allowed to be called something before it belongs to anyone. */
  const rename = useCallback((next: string) => {
    if (!integrated) saveDeviceName(next);
    setName(next);
  }, [integrated]);

  /**
   * Tell the frontend what this device is called. Separate from `rename` so it fires when the user
   * has finished typing rather than once per keystroke — a name is not worth a message a character.
   */
  const publishName = useCallback(() => {
    if (identityRef.current) send({ type: 'scorer_name', name: nameRef.current });
  }, [send]);

  const status: ScorerLinkStatus = !connected
    ? 'connecting'
    : refusal === 'server_full'
      ? 'full'
      : pairing
        ? 'pairing'
        : !identity
          ? 'unpaired'
          : !state
            ? 'connecting'
            : state.status;

  return {
    identity,
    name,
    status,
    state,
    scoring,
    activation,
    command,
    refusal,
    connected,
    /** The raw socket, for a concern that shares it — see `onServerMessage`. */
    send,
    sendBestEffort,
    pair,
    unpair,
    rename,
    publishName,
    setCameraActive,
    sendTips,
  };
}
