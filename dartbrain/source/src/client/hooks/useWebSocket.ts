import { useEffect, useRef, useCallback, useState } from 'react';
import type { ServerMessage } from '../../shared/protocol';
import { getWsUrl, reconnectForPath, sendSocketBestEffort } from '../lib/ws';
import { e2eEnabled } from '../lib/e2e';
import { SocketQueue } from '../lib/socketQueue';
import { ACCESS_CHANGED_EVENT } from '../lib/visiblePolling';

type MessageHandler = (msg: ServerMessage) => void;

interface Options {
  /**
   * Whether to resume a lobby or match on connect. The gaming frontend does; the scoring app must
   * not, or a scorer opened in the same tab would try to rejoin the player's match.
   */
  resumeSession?: boolean;
  /**
   * Hang up and stay hung up. A scoring device that has given up waiting closes its socket to save
   * both ends the cost of holding it, and the backoff below must not immediately undo that — which
   * it would, one second later, since every other close here is one worth retrying.
   */
  standby?: boolean;
  /** Keep the test transport for a local scorer distinct from the match socket in the same tab. */
  embeddedScorer?: boolean;
}

export function useWebSocket(onMessage: MessageHandler, options: Options = {}) {
  const resumeSession = options.resumeSession !== false;
  const standby = options.standby === true;
  const embeddedScorer = options.embeddedScorer === true;
  const standbyRef = useRef(standby);
  standbyRef.current = standby;
  const wsRef = useRef<WebSocket | null>(null);
  const [connected, setConnected] = useState(false);
  const [generation, setGeneration] = useState(0);
  const generationRef = useRef(0);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const reconnectTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const reconnectAttempt = useRef(0);
  const intentionalClose = useRef(false);
  const awaitingSeat = useRef(false);
  const pendingMessages = useRef(new SocketQueue());
  const handlerRef = useRef(onMessage);
  useEffect(() => { handlerRef.current = onMessage; });

  const flushPending = useCallback(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    for (const encoded of pendingMessages.current.take(window.location.pathname)) {
      ws.send(encoded);
    }
  }, []);

  const connect = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) return;
    if (wsRef.current?.readyState === WebSocket.CONNECTING) return;

    intentionalClose.current = false;
    const ws = new WebSocket(getWsUrl());
    wsRef.current = ws;

    ws.onopen = () => {
      if (wsRef.current !== ws) return;
      generationRef.current += 1;
      setGeneration(generationRef.current);
      reconnectAttempt.current = 0;

      // Re-establish the seat before enabling input or replaying queued room commands. A
      // rejected seat drops its queue so previous-room commands cannot run from the home screen.
      const info = resumeSession ? reconnectForPath(window.location.pathname) : null;
      awaitingSeat.current = !!info?.token;
      if (info?.token) {
        ws.send(JSON.stringify({
          type: 'reconnect',
          lobbyId: info.lobbyId,
          matchId: info.matchId,
          token: info.token,
        }));
      } else {
        setConnected(true);
        flushPending();
      }
    };

    ws.onmessage = (event) => {
      if (wsRef.current !== ws) return;
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'connected' && typeof msg.sessionId === 'string') {
          sessionIdRef.current = msg.sessionId;
          setSessionId(msg.sessionId);
        }
        if (msg.type === 'seat_taken_over') pendingMessages.current.clear();
        handlerRef.current(msg);
        if (msg.type === 'connected' || msg.type === 'seat_taken_over' || msg.code === 'resume_rejected') {
          window.dispatchEvent(new Event(ACCESS_CHANGED_EVENT));
        }
        if (awaitingSeat.current) {
          const restored = ['lobby_state', 'match_state', 'match_started'].includes(msg.type)
            && msg.yourPlayerIds !== undefined;
          if (restored || msg.code === 'resume_rejected') {
            awaitingSeat.current = false;
            if (!restored) pendingMessages.current.clear();
            setConnected(true);
            flushPending();
          }
        }
      } catch {
        // ignore parse errors
      }
    };

    ws.onclose = () => {
      if (wsRef.current !== ws) return;
      setConnected(false);
      if (intentionalClose.current || standbyRef.current) return;
      // Auto-reconnect with exponential backoff
      const delay = Math.min(1000 * Math.pow(2, reconnectAttempt.current), 10000);
      reconnectAttempt.current++;
      reconnectTimer.current = setTimeout(connect, delay);
    };
  }, [resumeSession, flushPending]);

  const send = useCallback((msg: object) => {
    if ('type' in msg && msg.type === 'reconnect' && wsRef.current?.readyState === WebSocket.OPEN) {
      if (awaitingSeat.current) return;
      awaitingSeat.current = true;
      setConnected(false);
      wsRef.current.send(JSON.stringify(msg));
      return;
    }
    if (!awaitingSeat.current && wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(msg));
    } else {
      if (!standbyRef.current) pendingMessages.current.enqueue(msg, window.location.pathname);
    }
  }, []);

  useEffect(() => {
    if (standby) {
      // Anything queued while asleep would be sent on waking, minutes later, describing a moment
      // that has passed. Nothing here is worth that.
      pendingMessages.current.clear();
      clearTimeout(reconnectTimer.current);
      wsRef.current?.close();
      return;
    }
    connect();
    return () => {
      intentionalClose.current = true;
      clearTimeout(reconnectTimer.current);
      wsRef.current?.close();
    };
  }, [connect, standby]);

  // The browser's offline emulation does not sever an established WebSocket. This guarded seam
  // lets an e2e test create the real close/reconnect lifecycle without replacing the transport.
  useEffect(() => {
    if (!e2eEnabled()) return;
    const target = window as unknown as {
      __scorerLink?: SocketE2E;
      __ws?: SocketE2E;
    };
    const seam: SocketE2E = {
      disconnect: () => {
        intentionalClose.current = true;
        clearTimeout(reconnectTimer.current);
        wsRef.current?.close();
      },
      drop: () => {
        intentionalClose.current = false;
        clearTimeout(reconnectTimer.current);
        wsRef.current?.close();
      },
      reconnect: connect,
      send,
      pendingMessages: () => pendingMessages.current.length,
      generation: () => generationRef.current,
      sessionId: () => sessionIdRef.current,
    };
    if (!resumeSession) target.__scorerLink = seam;
    if (!embeddedScorer) target.__ws = seam;
    return () => {
      if (target.__scorerLink === seam) delete target.__scorerLink;
      if (target.__ws === seam) delete target.__ws;
    };
  }, [connect, send, resumeSession, embeddedScorer]);

  const sendBestEffort = useCallback((message: object): boolean => {
    if (awaitingSeat.current) return false;
    return sendSocketBestEffort(wsRef.current, message);
  }, []);

  return { send, sendBestEffort, connected, generation, sessionId };
}

interface SocketE2E {
  disconnect: () => void;
  /** Abrupt replacement: unlike disconnect, this allows the normal backoff to reconnect. */
  drop: () => void;
  reconnect: () => void;
  /** Send through the production queue, for idempotency and ordering tests. */
  send: (message: object) => void;
  pendingMessages: () => number;
  generation: () => number;
  sessionId: () => string | null;
}
