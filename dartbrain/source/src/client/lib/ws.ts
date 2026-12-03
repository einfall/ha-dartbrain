import { ACCESS_CHANGED_EVENT } from './visiblePolling';
const RECONNECT_KEY = 'dartbrain_reconnect';

/**
 * What this tab presents to get its place back after a reload.
 *
 * Only ever what the server sent in a `resume`: the room, and the token that stands for the place
 * held in it. Nothing here is derived from a lobby or a match — those arrive at spectators too, and
 * a tab that writes down a player id it merely watched is a tab that can ask to become that player.
 */
export interface ReconnectInfo {
  lobbyId?: string;
  matchId?: string;
  token: string;
}

/**
 * Store reconnect info in sessionStorage so a page refresh can restore state, including a finished
 * match's summary and rematch vote. A rematch's resume message replaces the stored room id.
 */
export function saveReconnectInfo(info: ReconnectInfo): void {
  try {
    const encoded = JSON.stringify(info);
    if (sessionStorage.getItem(RECONNECT_KEY) === encoded) return;
    sessionStorage.setItem(RECONNECT_KEY, encoded);
    window.dispatchEvent(new Event(ACCESS_CHANGED_EVENT));
  } catch {
    // sessionStorage unavailable
  }
}

export function loadReconnectInfo(): ReconnectInfo | null {
  try {
    const raw = sessionStorage.getItem(RECONNECT_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as ReconnectInfo | null;
    if (value && typeof value.token === 'string' && value.token &&
        ((typeof value.matchId === 'string' && !!value.matchId && value.lobbyId === undefined) ||
         (typeof value.lobbyId === 'string' && !!value.lobbyId && value.matchId === undefined))) return value;
    sessionStorage.removeItem(RECONNECT_KEY);
    return null;
  } catch {
    return null;
  }
}

export function clearReconnectInfo(): void {
  try {
    const hadSeat = sessionStorage.getItem(RECONNECT_KEY) !== null;
    sessionStorage.removeItem(RECONNECT_KEY);
    if (hadSeat) window.dispatchEvent(new Event(ACCESS_CHANGED_EVENT));
  } catch {
    // ignore
  }
}

// Only a browser which already held a local seat may explicitly reopen it from another tab.
// Keep each game under its own key so independent tabs cannot overwrite each other's credentials.
const LOCAL_PREFIX = 'dartbrain.local-match.';
export interface SavedLocalMatch extends ReconnectInfo {
  matchId: string;
  players: string;
  expiresAt: number;
}

export function rememberLocalMatch(match: SavedLocalMatch): void {
  try {
    localStorage.setItem(LOCAL_PREFIX + match.matchId, JSON.stringify(match));
  } catch { /* A restricted browser can still resume in its original tab. */ }
}

export function forgetSavedLocalMatch(matchId?: string): void {
  try {
    if (matchId) localStorage.removeItem(LOCAL_PREFIX + matchId);
  } catch { /* Storage unavailable. */ }
}

export function savedLocalMatches(): SavedLocalMatch[] {
  const saved: SavedLocalMatch[] = [];
  try {
    for (const key of Object.keys(localStorage).filter(key => key.startsWith(LOCAL_PREFIX))) {
      try {
        const match = JSON.parse(localStorage.getItem(key) ?? 'null') as SavedLocalMatch | null;
        if (match?.token && key === LOCAL_PREFIX + match.matchId && match.expiresAt > Date.now()) saved.push(match);
        else localStorage.removeItem(key);
      } catch { localStorage.removeItem(key); }
    }
  } catch { /* Storage unavailable. */ }
  return saved.sort((a, b) => b.expiresAt - a.expiresAt);
}

/** Opening a spectator or invitation link is a new role. Redeeming the previous local seat first
 * would concede that game when the server admits this socket to the destination. Keep the
 * durable local save for the home page, even if the link was opened from its owner's tab. */
export function reconnectForPath(pathname: string): ReconnectInfo | null {
  const info = loadReconnectInfo();
  if (info?.matchId && (pathname.startsWith('/spectate/') || pathname.startsWith('/lobby/join/'))
      && savedLocalMatches().some(saved => saved.matchId === info.matchId && saved.token === info.token)) {
    clearReconnectInfo();
    return null;
  }
  return info;
}

export function getWsUrl(): string {
  // Always same-origin: one server answers the page and the socket in every run, development
  // included. A phone on the LAN then needs one reachable port, and https gives us wss for free.
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

/** Diagnostic traffic is disposable: never join the reconnect queue or grow a busy socket. */
export function sendSocketBestEffort(socket: Pick<WebSocket, 'readyState' | 'bufferedAmount' | 'send'> | null, message: object): boolean {
  if (!socket || socket.readyState !== 1 || socket.bufferedAmount > 32 * 1024) return false;
  try {
    const encoded = JSON.stringify(message);
    if (new TextEncoder().encode(encoded).byteLength > 16 * 1024) return false;
    socket.send(encoded);
    return true;
  } catch { return false; }
}
