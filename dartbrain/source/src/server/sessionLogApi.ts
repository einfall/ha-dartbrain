import type { IncomingMessage, ServerResponse } from 'node:http';
import { InputError } from './effectAssets';
import { readLimited } from './effectImport';
import { getAllMatches } from './store';
import { exportSessionLog, logMatchSession, logSessionEvent, sessionLogEvents, sessionLogSessions, sessionLogStatus, setSessionLogging } from './sessionLog';

const ID = /^[A-Za-z0-9_.:-]{1,120}$/;
function cursor(value: string | null): number | undefined {
  if (value === null) return undefined;
  if (!/^\d{1,15}$/.test(value) || !Number.isSafeInteger(Number(value))) throw new InputError('Ungültiger Protokollcursor.');
  return Number(value);
}
function json(res: ServerResponse, value: unknown): void {
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(value));
}
function waitForDrain(res: ServerResponse): Promise<void> {
  return new Promise(resolve => {
    const done = () => {
      res.removeListener('drain', done);
      res.removeListener('close', done);
      resolve();
    };
    res.once('drain', done);
    res.once('close', done);
    if (res.destroyed) done();
  });
}
/** Caller must enforce the existing settings authorization before entering this helper. */
export async function handleSessionLogApi(req: IncomingMessage, res: ServerResponse, path: string, url: URL, onToggle: () => void): Promise<boolean> {
  if (path !== '/logging' && !path.startsWith('/logging/')) return false;
  const matchId = url.searchParams.get('matchId') || undefined;
  if (matchId && !ID.test(matchId)) throw new InputError('Ungültige Spielsession.');
  if (path === '/logging' && req.method === 'GET') json(res, sessionLogStatus());
  else if (path === '/logging' && req.method === 'PUT') {
    if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') throw new InputError('JSON-Anfrage erwartet.', 415);
    let input: unknown;
    try { input = JSON.parse((await readLimited(req, 1024)).toString('utf8')); } catch { throw new InputError('Ungültige Logging-Einstellung.'); }
    if (!input || typeof input !== 'object' || typeof (input as { enabled?: unknown }).enabled !== 'boolean') throw new InputError('Logging ja oder nein auswählen.');
    const enabled = (input as { enabled: boolean }).enabled;
    if (!enabled) for (const match of getAllMatches().values()) logSessionEvent(match.id, 'logging.paused', 'system', { enabled: false });
    setSessionLogging(enabled);
    if (enabled) for (const match of getAllMatches().values()) logMatchSession(match, 'match.logging-started');
    onToggle(); json(res, sessionLogStatus());
  } else if (path === '/logging/sessions' && req.method === 'GET') json(res, sessionLogSessions());
  else if (path === '/logging/events' && req.method === 'GET') json(res, sessionLogEvents({ matchId,
    after: cursor(url.searchParams.get('after')), before: cursor(url.searchParams.get('before')), limit: cursor(url.searchParams.get('limit')) }));
  else if (path === '/logging/export' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff', 'Content-Disposition': `attachment; filename="DartBrain-Protokoll-${matchId ?? 'alle'}.jsonl"` });
    let count = 0;
    for (const event of exportSessionLog(matchId)) {
      if (res.destroyed) return true;
      if (!res.write(JSON.stringify({ schemaVersion: 1, ...event }) + '\n')) {
        await waitForDrain(res);
        if (res.destroyed) return true;
      }
      if (++count % 200 === 0) await new Promise<void>(resolve => setImmediate(resolve));
    }
    res.end();
  } else throw new InputError('Methode für das Sitzungsprotokoll nicht unterstützt.', 405);
  return true;
}
