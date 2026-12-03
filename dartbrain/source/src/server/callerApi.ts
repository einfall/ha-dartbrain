import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { CALLER_MAX_ZIP_BYTES, validCallerId, type CallerManifest } from '../shared/callerLibrary';
import { validateCallerSettings } from '../shared/callerSettings';
import { InputError, storeEffectAsset } from './effectAssets';
import { readLimited } from './effectImport';
import { CONFIG } from './config';
import { isWebSocketOriginAllowed } from './websocketOrigin';
import { readCallerSettings, reconcileCallerSettings, saveCallerSettings } from './callerSettingsStore';
import {
  listCallerLibrary, getCallerManifest, startCallerDownload, startAllCallerDownloads, importCallerZip,
  deleteCallerPack, readCallerFile, exportCallerPacks, restoreCallerPacks,
} from './callers/library';

const MAX_CALLER_BACKUP_BYTES = 256 * 1024 * 1024;
let uploading = false;
let exporting = false;
const etag = (value: unknown) => '"' + createHash('sha256').update(JSON.stringify(value)).digest('hex') + '"';

/** Game playback needs no thousands of player-name clips or full searchable library index. */
function playbackManifest(manifest: CallerManifest): CallerManifest {
  const known = /^(?:[sdt](?:[1-9]|1\d|20)|s25|bull|outside|busted|gameon|gameshot|setshot|matchshot|you_require|double|triple|next_player)$/;
  const ids = new Set<string>();
  const triggers: Record<string, string[]> = Object.create(null);
  for (const [trigger, files] of Object.entries(manifest.triggers)) {
    if (!known.test(trigger) && !(/^\d+$/.test(trigger) && Number(trigger) <= 180)) continue;
    if (files[0]) { triggers[trigger] = [files[0]]; ids.add(files[0]); }
  }
  return { ...manifest, triggers, files: manifest.files.filter(file => ids.has(file.id)) };
}

function json(req: IncomingMessage, res: ServerResponse, status: number, data: unknown) {
  const tag = etag(data);
  res.setHeader('Cache-Control', 'no-cache, private');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('ETag', tag);
  if (status === 200 && req.method === 'GET' && req.headers['if-none-match'] === tag) {
    res.writeHead(304).end(); return;
  }
  res.writeHead(status).end(JSON.stringify(data));
}

async function upload<T>(operation: () => Promise<T>): Promise<T> {
  if (uploading) throw new InputError('Ein Caller-Import wird bereits übertragen. Bitte warten.', 409);
  uploading = true;
  try { return await operation(); } finally { uploading = false; }
}

/** Local audio is readable during a game; downloads/settings/imports retain settings authorization. */
export async function handleCallerApi(req: IncomingMessage, res: ServerResponse, path: string, url: URL, authorized: boolean): Promise<boolean> {
  if (path !== '/callers' && !path.startsWith('/callers/')) return false;
  const read = req.method === 'GET' || req.method === 'HEAD';
  const publicRead = read && (path === '/callers' || path === '/callers/settings'
    || /^\/callers\/[a-z0-9][a-z0-9_-]{0,63}\/(?:manifest|files\/[^/]+)$/.test(path));
  if (!authorized && !publicRead) return false;
  if (!isWebSocketOriginAllowed(req, CONFIG.server.allowedOrigins)) throw new InputError('Ursprung der Anfrage nicht erlaubt.', 403);
  if (!read && exporting) throw new InputError('Bitte zuerst die laufende Caller-Sicherung abwarten.', 409);
  if (path === '/callers' && req.method === 'GET') {
    json(req, res, 200, await listCallerLibrary()); return true;
  }
  if (path === '/callers/settings' && req.method === 'GET') {
    json(req, res, 200, reconcileCallerSettings(await listCallerLibrary())); return true;
  }
  if (path === '/callers/settings' && req.method === 'PUT') {
    const data = await readLimited(req, 16 * 1024);
    let body: unknown;
    try { body = JSON.parse(data.toString('utf8')); } catch { throw new InputError('Ungültige Caller-Einstellungen.'); }
    const library = await listCallerLibrary();
    if (req.headers['if-match'] && req.headers['if-match'] !== etag(readCallerSettings())) {
      throw new InputError('Caller-Einstellungen wurden zwischenzeitlich geändert. Bitte neu laden.', 409);
    }
    json(req, res, 200, saveCallerSettings(body, library)); return true;
  }
  if (path === '/callers/download-all' && req.method === 'POST') {
    json(req, res, 202, await startAllCallerDownloads()); return true;
  }
  if (path === '/callers/import' && req.method === 'POST') {
    const id = url.searchParams.get('id') ?? undefined;
    if (id !== undefined && !validCallerId(id)) throw new InputError('Ungültige Caller-ID.');
    const name = url.searchParams.get('name') ?? undefined;
    if (name !== undefined && (!name.trim() || name.length > 120 || /[\x00-\x1f]/.test(name))) throw new InputError('Ungültiger Caller-Name.');
    const job = await upload(async () => importCallerZip(await readLimited(req, CALLER_MAX_ZIP_BYTES), { id, name }));
    json(req, res, 202, job); return true;
  }
  if (path === '/callers/export' && req.method === 'GET') {
    const settings = readCallerSettings();
    const backup = { format: 'dartbrain-caller-backup', version: 1, settings };
    if (url.searchParams.get('includePackages') !== '1') {
      res.setHeader('Content-Disposition', 'attachment; filename="DartBrain-Caller.json"');
      json(req, res, 200, backup); return true;
    }
    if (exporting || uploading) throw new InputError('Eine Caller-Sicherung oder Übertragung läuft bereits.', 409);
    exporting = true;
    try {
      const ids = url.searchParams.get('ids')?.split(',');
      if (ids && (!ids.length || ids.some(id => !validCallerId(id)) || new Set(ids).size !== ids.length)) throw new InputError('Ungültige Caller-Auswahl.');
      const library = await listCallerLibrary();
      if (library.callers.some(entry => entry.job?.status === 'queued' || entry.job?.status === 'running')) {
        throw new InputError('Bitte vor der Sicherung laufende Caller-Downloads abwarten.', 409);
      }
      const selected = library.callers.filter(entry => entry.manifest && (!ids || ids.includes(entry.source.id)));
      if (ids && selected.length !== ids.length) throw new InputError('Die ausgewählten Stimmen sind nicht vollständig installiert.');
      if (selected.reduce((sum, entry) => sum + entry.manifest!.fileCount, 0) > 59_990) {
        throw new InputError('Zu viele Dateien für ein einzelnes Caller-Archiv. Bitte weniger Stimmen exportieren.', 413);
      }
      const manifests = await Promise.all(selected.map(entry => getCallerManifest(entry.source.id)));
      const settingsBytes = Buffer.from(JSON.stringify(backup));
      const metadataBytes = Buffer.byteLength(JSON.stringify({ format: 'dartbrain-callers', version: 1,
        sources: selected.map(entry => entry.source), manifests }));
      const zipOverhead = (name: string) => 76 + 2 * Buffer.byteLength(name);
      const archiveBytes = 22 + metadataBytes + settingsBytes.length + zipOverhead('caller-settings.json') + zipOverhead('caller-library.json')
        + manifests.reduce((sum, manifest) => sum + manifest.files.reduce((bytes, file) => bytes + file.bytes + zipOverhead(manifest.id + '/' + file.id), 0), 0);
      if (metadataBytes > 32 * 1024 * 1024 || archiveBytes > MAX_CALLER_BACKUP_BYTES) {
        throw new InputError('Die Stimmenbibliothek ist für ein einzelnes Archiv zu groß. Bitte weniger Stimmen exportieren.', 413);
      }
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Cache-Control': 'no-store',
        'Content-Disposition': 'attachment; filename="DartBrain-Caller.zip"', 'X-Content-Type-Options': 'nosniff' });
      for await (const chunk of exportCallerPacks(ids, [{ name: 'caller-settings.json', data: settingsBytes }], manifests)) {
        if (res.destroyed) break;
        if (!res.write(chunk)) await new Promise<void>(resolve => {
          const done = () => { res.off('drain', done); res.off('close', done); resolve(); };
          res.once('drain', done); res.once('close', done);
        });
      }
      if (!res.destroyed) res.end();
      return true;
    } finally { exporting = false; }
  }
  if (path === '/callers/restore' && req.method === 'POST') {
    const result = await upload(async () => {
      const data = await readLimited(req, MAX_CALLER_BACKUP_BYTES);
      let restored: unknown;
      let imported = 0;
      const validate = (raw: unknown) => {
        if (!raw || typeof raw !== 'object' || (raw as { format?: unknown }).format !== 'dartbrain-caller-backup'
          || (raw as { version?: unknown }).version !== 1) throw new InputError('Ungültige Caller-Sicherung.');
        try { restored = validateCallerSettings((raw as { settings?: unknown }).settings); }
        catch { throw new InputError('Ungültige Caller-Einstellungen in der Sicherung.'); }
      };
      if (data.subarray(0, 2).toString('ascii') === 'PK') {
        const result = await restoreCallerPacks(data, { validateExtra: entries => {
          const entry = entries.find(file => file.name === 'caller-settings.json');
          if (!entry || entry.data.length > 16 * 1024) throw new InputError('Caller-Einstellungen fehlen in der Sicherung.');
          try { validate(JSON.parse(entry.data.toString('utf8'))); }
          catch (error) { throw error instanceof InputError ? error : new InputError('Ungültige Caller-Sicherung.'); }
        } });
        imported = result.imported;
      } else {
        if (data.length > 16 * 1024) throw new InputError('Ungültige Caller-Sicherung.');
        try { validate(JSON.parse(data.toString('utf8'))); }
        catch (error) { throw error instanceof InputError ? error : new InputError('Ungültige Caller-Sicherung.'); }
      }
      const settings = validateCallerSettings(restored);
      const library = await listCallerLibrary();
      const installed = library.callers.filter(entry => entry.manifest);
      const missing = settings.activeCallerId && !installed.some(entry => entry.source.id === settings.activeCallerId);
      const adjusted = { ...settings, activeCallerId: missing ? '' : settings.activeCallerId,
        enabled: settings.enabled && (settings.random ? installed.length > 0 : !missing && Boolean(settings.activeCallerId)) };
      return { imported, settings: saveCallerSettings(adjusted, library), warning: missing ? 'Die aktive Stimme ist hier nicht lokal installiert. Bitte installieren oder eine andere Stimme wählen.' : null };
    });
    json(req, res, 200, result); return true;
  }
  const route = /^\/callers\/([a-z0-9][a-z0-9_-]{0,63})(?:\/(download|manifest|files|effect)(?:\/([^/]+))?)?$/.exec(path);
  if (!route) throw new InputError('Unbekannter Caller-Endpunkt.', 404);
  const [, id, action, fileId] = route;
  if (action === 'manifest' && req.method === 'GET') {
    const manifest = await getCallerManifest(id);
    json(req, res, 200, url.searchParams.get('playback') === '1' ? playbackManifest(manifest) : manifest); return true;
  }
  if (action === 'download' && req.method === 'POST') {
    json(req, res, 202, await startCallerDownload(id)); return true;
  }
  if (!action && req.method === 'DELETE') {
    await deleteCallerPack(id);
    reconcileCallerSettings(await listCallerLibrary());
    json(req, res, 200, { deleted: true }); return true;
  }
  if ((action === 'files' && read || action === 'effect' && req.method === 'POST') && fileId) {
    const { data, file, manifest } = await readCallerFile(id, fileId);
    if (action === 'effect') {
      const asset = storeEffectAsset(data, 'sound');
      json(req, res, 201, { ...asset, caller: { id, name: manifest.name, fileId: file.id, fileName: file.name } });
      return true;
    }
    res.setHeader('Content-Type', file.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.setHeader('ETag', '"' + file.sha256 + '"');
    res.setHeader('Accept-Ranges', 'bytes');
    let start = 0, end = data.length - 1;
    if (req.headers.range) {
      const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
      if (!range || !(range[1] || range[2])) start = data.length;
      else { start = range[1] ? Number(range[1]) : Math.max(0, data.length - Number(range[2]));
        end = range[1] && range[2] ? Math.min(Number(range[2]), end) : end; }
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= data.length) {
        res.writeHead(416, { 'Content-Range': 'bytes */' + data.length }).end(); return true;
      }
      res.statusCode = 206;
      res.setHeader('Content-Range', `bytes ${start}-${end}/${data.length}`);
    }
    res.setHeader('Content-Length', end - start + 1);
    if (req.method === 'HEAD') res.end();
    else res.end(data.subarray(start, end + 1));
    return true;
  }
  throw new InputError('Methode für Caller nicht unterstützt.', 405);
}
