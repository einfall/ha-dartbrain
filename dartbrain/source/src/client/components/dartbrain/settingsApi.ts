import { loadReconnectInfo } from '../../lib/ws';
const PREFIX = '/api/dartbrain';

export class SettingsError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export async function settingsRequest<T>(route: string, options: RequestInit = {}) {
  const headers = new Headers(options.headers);
  // The seat is sent only to this display's collection API, never to external media or general settings.
  const seat = route.startsWith('/training/') ? loadReconnectInfo() : null;
  if (seat?.matchId) { headers.set('X-DartBrain-Match', seat.matchId); headers.set('X-DartBrain-Seat', seat.token); }
  const response = await fetch(PREFIX + route, {
    ...options, headers, cache: 'no-store', credentials: 'same-origin',
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const message = route.startsWith('/training/') && typeof body.error === 'string' ? body.error : response.status === 409 || response.status === 412
      ? 'Die Einstellungen wurden inzwischen geändert. Bitte das Fenster erneut öffnen.'
      : response.status === 401 ? 'Einstellungen sind nur auf freigegebenen Geräten verfügbar.'
        : typeof body.error === 'string' ? body.error : 'Anfrage fehlgeschlagen (HTTP ' + response.status + ').';
    throw new SettingsError(response.status, message);
  }
  return { data: await response.json() as T, etag: response.headers.get('etag') };
}

export function jsonOptions(method: 'PUT' | 'POST' | 'PATCH' | 'DELETE', body: unknown, etag?: string | null): RequestInit {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (etag) headers.set('If-Match', etag);
  return { method, headers, body: JSON.stringify(body) };
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'Anfrage fehlgeschlagen.';
}
