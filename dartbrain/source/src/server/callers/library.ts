import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, rm, readdir, stat, statfs, utimes } from 'node:fs/promises';
import { join, basename } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { dartbrainDataDir } from '../dartbrainPaths';
import { InputError } from '../effectAssets';
import { CALLER_API_PREFIX, CALLER_MAX_FILE_BYTES, CALLER_MAX_FILES, CALLER_MAX_PACKAGE_BYTES, CALLER_MAX_ZIP_BYTES, validCallerId,
  type CallerSource, type CallerManifest, type CallerFile, type CallerJob, type CallerLibraryState } from '../../shared/callerLibrary';
import { inspectCallerAudio } from './audio';
import { downloadCallerFile } from './download';
import { callerCsv, triggersForFile, urlCallerNames, normalizeCallerTrigger } from './triggers';
import { readCallerZip, writeCallerZip, type ZipEntry } from './zip';

export const CALLER_BACKUP_MAX_BYTES = 256 * 1024 * 1024;
const RESERVE = 128 * 1024 * 1024;
const FILE_ID = /^[a-f0-9]{64}\.(mp3|wav)$/;
const REVISION = /^[a-f0-9]{32}$/;
interface State {
  root: string;
  sources: CallerSource[];
  manifests: Map<string, CallerManifest>;
  files: Map<string, Map<string, CallerFile>>;
  history: Map<string, CallerManifest[]>;
  historyLoaded: Set<string>;
  jobs: Map<string, CallerJob>;
  queue: { job: CallerJob; run: () => Promise<void> }[];
  running: boolean;
}
const states = new Map<string, Promise<State>>();
const rootPath = () => join(dartbrainDataDir(), 'sounds', 'callers');

function safeSource(input: unknown): CallerSource {
  if (!input || typeof input !== 'object') throw new InputError('Ungültige Caller-Quelle.');
  const row = input as Record<string, unknown>;
  if (!validCallerId(row.id) || typeof row.name !== 'string' || !row.name.trim() || row.name.length > 120 || /[\u0000-\u001f]/.test(row.name)
    || !['url','zip','import'].includes(String(row.type))) throw new InputError('Ungültige Caller-Quelle.');
  const source: CallerSource = { id: row.id, name: row.name.trim(), type: row.type as CallerSource['type'] };
  if (source.type !== 'import') {
    const raw = source.type === 'url' ? row.baseUrl : row.downloadUrl;
    if (typeof raw !== 'string' || raw.length > 2048) throw new InputError('Ungültige Caller-Downloadadresse.');
    let url: URL; try { url = new URL(raw); } catch { throw new InputError('Ungültige Caller-Downloadadresse.'); }
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new InputError('Nur HTTPS-Caller-Quellen ohne Zugangsdaten sind erlaubt.');
    if (source.type === 'url') { if (!url.pathname.endsWith('/')) url.pathname += '/'; source.baseUrl = url.href; }
    else source.downloadUrl = url.href;
  }
  return source;
}

async function atomicJson(path: string, value: unknown): Promise<void> {
  const tmp = path + '.' + randomUUID() + '.tmp';
  try { await writeFile(tmp, JSON.stringify(value), { flag: 'wx', mode: 0o600 }); await rename(tmp, path); }
  finally { await rm(tmp, { force: true }); }
}

function checkedManifest(input: unknown, id: string): CallerManifest {
  if (!input || typeof input !== 'object') throw new InputError('Ungültiges Caller-Manifest.');
  const row = input as CallerManifest;
  if (row.version !== 1 || row.id !== id || !REVISION.test(row.revision) || typeof row.name !== 'string' || row.name.length > 120
    || !Number.isFinite(row.installedAt) || !Array.isArray(row.files) || !row.files.length || row.files.length > CALLER_MAX_FILES)
    throw new InputError('Ungültiges Caller-Manifest.');
  let total = 0; const files: CallerFile[] = [], ids = new Set<string>();
  for (const file of row.files) {
    if (!file || !FILE_ID.test(file.id) || ids.has(file.id) || file.sha256 !== file.id.split('.')[0] || typeof file.name !== 'string' || file.name.length > 512
      || !Number.isInteger(file.bytes) || file.bytes < 8 || file.bytes > CALLER_MAX_FILE_BYTES
      || !['audio/mpeg','audio/wav'].includes(file.mime)) throw new InputError('Ungültige Caller-Datei im Manifest.');
    ids.add(file.id); total += file.bytes;
    files.push({ id: file.id, name: file.name, url: `${CALLER_API_PREFIX}/${id}/files/${file.id}`, bytes: file.bytes, sha256: file.sha256, mime: file.mime });
  }
  if (total > CALLER_MAX_PACKAGE_BYTES || !row.triggers || typeof row.triggers !== 'object' || Array.isArray(row.triggers)) throw new InputError('Ungültige Caller-Zuordnung.');
  const triggers: Record<string, string[]> = Object.create(null);
  for (const [trigger, values] of Object.entries(row.triggers)) {
    if (normalizeCallerTrigger(trigger) !== trigger || !Array.isArray(values) || values.length > CALLER_MAX_FILES || values.some(value => !ids.has(value))) throw new InputError('Ungültige Caller-Zuordnung.');
    triggers[trigger] = [...new Set(values)];
  }
  return { version: 1, id, name: row.name, revision: row.revision, installedAt: row.installedAt, files, triggers };
}

async function state(): Promise<State> {
  const root = rootPath();
  let pending = states.get(root);
  if (!pending) {
    pending = (async () => {
      await mkdir(root, { recursive: true, mode: 0o700 });
      for (const name of await readdir(root)) {
        if (/^\.staging-[a-f0-9]{32}$|^\.upload-[a-f0-9-]{36}\.zip$/.test(name)) await rm(join(root, name), { recursive: true, force: true });
      }
      let raw: unknown;
      try { raw = JSON.parse(await readFile(join(root, 'caller_sources.json'), 'utf8')); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new InputError('Die lokale Caller-Quellenliste ist beschädigt.');
        raw = JSON.parse(await readFile(new URL('./caller_sources.json', import.meta.url), 'utf8'));
        await atomicJson(join(root, 'caller_sources.json'), raw);
      }
      const inputs = (raw as { callers?: unknown[] })?.callers;
      if (!Array.isArray(inputs) || inputs.length > 64) throw new InputError('Ungültige lokale Caller-Quellenliste.');
      const sources = inputs.map(safeSource);
      if (new Set(sources.map(source => source.id)).size !== sources.length) throw new InputError('Doppelte Caller-Kennung.');
      const value: State = { root, sources, manifests: new Map(), files: new Map(), history: new Map(), historyLoaded: new Set(), jobs: new Map(), queue: [], running: false };
      for (const source of sources) {
        try {
          const manifest = checkedManifest(JSON.parse(await readFile(join(root, source.id, 'manifest.json'), 'utf8')), source.id);
          value.manifests.set(source.id, manifest); value.files.set(source.id, new Map(manifest.files.map(file => [file.id, file])));
        } catch { /* An incomplete/corrupt package is not offered for playback; source remains downloadable. */ }
      }
      return value;
    })();
    states.set(root, pending);
    pending.catch(() => { if (states.get(root) === pending) states.delete(root); });
  }
  return pending;
}

export async function listCallerLibrary(): Promise<CallerLibraryState> {
  const value = await state();
  return { callers: value.sources.map(source => {
    const manifest = value.manifests.get(source.id);
    return { source, manifest: manifest ? { version: 1, id: manifest.id, name: manifest.name, revision: manifest.revision, installedAt: manifest.installedAt,
      fileCount: manifest.files.length, totalBytes: manifest.files.reduce((sum, file) => sum + file.bytes, 0) } : null, job: value.jobs.get(source.id) ?? null };
  }) };
}

export async function getCallerManifest(id: string): Promise<CallerManifest> {
  if (!validCallerId(id)) throw new InputError('Ungültiger Caller.', 404);
  const manifest = (await state()).manifests.get(id);
  if (!manifest) throw new InputError('Caller ist nicht lokal installiert.', 404);
  return manifest;
}

async function availableSpace(root: string, bytes: number) {
  const space = await statfs(root);
  if (Number(space.bavail) * Number(space.bsize) - bytes < RESERVE) throw new InputError('Zu wenig freier Speicher für das Stimmenpaket.', 507);
}

interface Prepared { manifest: CallerManifest; staging: string }
function verifyReplacement(previous: CallerManifest | undefined, next: CallerManifest): void {
  if (previous && Object.keys(previous.triggers).some(trigger => !next.triggers[trigger]?.length))
    throw new InputError('Das neue Paket enthält weniger Zuordnungen als das vorhandene Paket. Das funktionierende Paket bleibt erhalten.', 409);
}
async function prepare(value: State, source: CallerSource, entries: ZipEntry[], template?: string[][], mappings?: Record<string, string[]>, progress?: (completed: number, bytes: number) => void): Promise<Prepared> {
  if (!entries.length || entries.length > CALLER_MAX_FILES) throw new InputError('Keine Audiodateien oder zu viele Dateien im Stimmenpaket.');
  await availableSpace(value.root, entries.reduce((sum, file) => sum + file.data.length, 0));
  const revision = randomUUID().replaceAll('-', ''), staging = join(value.root, '.staging-' + revision);
  const files: CallerFile[] = [], triggers: Record<string, string[]> = Object.create(null), ids = new Set<string>();
  await mkdir(staging, { mode: 0o700 });
  let bytes = 0;
  try {
    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index];
      if (entry.data.length > CALLER_MAX_FILE_BYTES || (bytes += entry.data.length) > CALLER_MAX_PACKAGE_BYTES) throw new InputError('Stimmenpaket ist zu groß.', 413);
      const format = inspectCallerAudio(entry.data), sha256 = createHash('sha256').update(entry.data).digest('hex'), id = sha256 + '.' + format.extension;
      if (!ids.has(id)) {
        ids.add(id); await writeFile(join(staging, id), entry.data, { flag: 'wx', mode: 0o600 });
        files.push({ id, name: basename(entry.name), url: `${CALLER_API_PREFIX}/${source.id}/files/${id}`, bytes: entry.data.length, sha256, mime: format.mime });
      }
      for (const trigger of mappings?.[entry.name] ?? triggersForFile(entry.name, template)) {
        const key = normalizeCallerTrigger(trigger); if (!key) continue;
        const mapped = triggers[key] ??= []; if (!mapped.includes(id)) mapped.push(id);
      }
      progress?.(index + 1, bytes);
      if (index % 16 === 0) await setImmediate();
    }
    if (!files.length) throw new InputError('Das Stimmenpaket enthält keine gültigen Audiodateien.');
    return { staging, manifest: { version: 1, id: source.id, name: source.name, revision, installedAt: Date.now(), files, triggers } };
  } catch (error) { await rm(staging, { recursive: true, force: true }); throw error; }
}

async function publish(value: State, source: CallerSource, prepared: Prepared) {
  const directory = join(value.root, source.id), versions = join(directory, 'versions');
  await mkdir(versions, { recursive: true, mode: 0o700 });
  const target = join(versions, prepared.manifest.revision);
  try {
    const previous = value.manifests.get(source.id);
    verifyReplacement(previous, prepared.manifest);
    await writeFile(join(prepared.staging, 'manifest.json'), JSON.stringify(prepared.manifest), { flag: 'wx', mode: 0o600 });
    await rename(prepared.staging, target);
    // The tiny manifest is the atomic publication point. Old playback remains valid throughout validation.
    await atomicJson(join(directory, 'manifest.json'), prepared.manifest);
    value.manifests.set(source.id, prepared.manifest);
    value.historyLoaded.delete(source.id);
    value.files.set(source.id, new Map(prepared.manifest.files.map(file => [file.id, file])));
    if (previous) {
      value.history.set(source.id, [previous, ...(value.history.get(source.id) ?? [])].slice(0, 5));
      const now = new Date(); await utimes(join(versions, previous.revision), now, now);
    }
    if (!value.sources.some(item => item.id === source.id)) {
      value.sources.push(source); await atomicJson(join(value.root, 'caller_sources.json'), { callers: value.sources });
    }
    // Keep an hour for already-open streams/exports. Failed imports never reach this cleanup.
    const oldVersions = (await Promise.all((await readdir(versions)).filter(name => REVISION.test(name) && name !== prepared.manifest.revision)
      .map(async name => ({ name, mtimeMs: (await stat(join(versions, name))).mtimeMs })))).sort((a,b) => b.mtimeMs - a.mtimeMs);
    for (const [index, { name, mtimeMs }] of oldVersions.entries()) {
      const path = join(versions, name);
      if (Date.now() - mtimeMs > 3600_000 || index >= 5) {
        await rm(path, { recursive: true, force: true });
        value.history.set(source.id, (value.history.get(source.id) ?? []).filter(manifest => manifest.revision !== name));
      }
    }
  } finally { await rm(prepared.staging, { recursive: true, force: true }); }
}

async function drain(value: State) {
  if (value.running) return;
  value.running = true;
  try {
    for (let item; (item = value.queue.shift());) {
      item.job.status = 'running'; item.job.startedAt = Date.now();
      try { await item.run(); item.job.status = 'completed'; }
      catch (error) {
        item.job.status = 'error';
        item.job.errors.push(error instanceof InputError ? error.message : 'Das Stimmenpaket konnte nicht vollständig verarbeitet werden.');
        item.job.errors = item.job.errors.slice(-30);
      }
      item.job.finishedAt = Date.now();
      await setImmediate();
    }
  } finally { value.running = false; }
}

function enqueue(value: State, source: CallerSource, operation: CallerJob['operation'], run: (job: CallerJob) => Promise<void>): CallerJob {
  const previous = value.jobs.get(source.id);
  if (previous && ['queued','running'].includes(previous.status)) throw new InputError('Für diese Stimme läuft bereits ein Import.', 409);
  const job: CallerJob = { id: randomUUID(), callerId: source.id, status: 'queued', operation, total: 0, completed: 0, downloaded: 0, missing: 0, bytes: 0, errors: [] };
  value.jobs.set(source.id, job); value.queue.push({ job, run: () => run(job) });
  void drain(value); return job;
}

async function zipAudio(input: Buffer): Promise<{ files: ZipEntry[]; rows?: string[][] }> {
  let entries = await readCallerZip(input);
  const nested = entries.filter(entry => /\.zip$/i.test(entry.name));
  if (nested.length > 1) throw new InputError('Stimmenpaket enthält mehrere verschachtelte Archive.');
  const csv = entries.find(entry => /\.csv$/i.test(entry.name));
  if (nested.length) {
    const inside = await readCallerZip(nested[0].data);
    if (inside.some(entry => /\.zip$/i.test(entry.name))) throw new InputError('Zu viele verschachtelte ZIP-Ebenen.');
    entries = [...entries.filter(entry => !/\.zip$/i.test(entry.name)), ...inside];
  }
  const template = csv ?? entries.find(entry => /\.csv$/i.test(entry.name));
  let rows: string[][] | undefined;
  if (template) { try { rows = callerCsv(template.data.toString('utf8').replace(/^\uFEFF/, '')); } catch { throw new InputError('Ungültige CSV-Vorlage im Stimmenpaket.'); } }
  const files = entries.filter(entry => /\.(mp3|wav)$/i.test(entry.name) && !entry.name.startsWith('__MACOSX/'));
  if (files.some(entry => /^AM-\d{5}_/i.test(basename(entry.name))) && !rows) throw new InputError('Die CSV-Zuordnung für dieses ADC-Stimmenpaket fehlt.');
  return { files, rows };
}

export async function startCallerDownload(id: string): Promise<CallerJob> {
  const value = await state(), source = value.sources.find(item => item.id === id);
  if (!source || source.type === 'import') throw new InputError('Keine Downloadquelle für diese Stimme.', 404);
  return enqueue(value, source, 'download', async job => {
    if (source.type === 'zip') {
      job.total = 1;
      const bytes = await downloadCallerFile(source.downloadUrl!, CALLER_MAX_ZIP_BYTES, bytes => { job.bytes = bytes; });
      if (!bytes) throw new InputError('Das ZIP-Stimmenpaket wurde nicht gefunden.', 404);
      job.bytes = bytes.length; job.completed = 1;
      const { files, rows } = await zipAudio(bytes); job.total = files.length; job.completed = 0;
      const prepared = await prepare(value, source, files, rows, undefined, (completed, bytes) => { job.completed = job.downloaded = completed; job.bytes = bytes; });
      await publish(value, source, prepared);
      return;
    }
    job.total = urlCallerNames.length;
    const entries: ZipEntry[] = []; let next = 0, failure = false;
    await Promise.all(Array.from({ length: 3 }, async () => {
      while (!failure && next < urlCallerNames.length) {
        const name = urlCallerNames[next++];
        try {
          let found = false;
          for (const extension of ['mp3','wav']) {
            const data = await downloadCallerFile(new URL(encodeURIComponent(name) + '.' + extension, source.baseUrl).href, CALLER_MAX_FILE_BYTES);
            if (!data) continue;
            try { inspectCallerAudio(data); }
            catch (error) {
              if (!(error instanceof InputError) || error.status !== 415) throw error;
              if (job.errors.length < 25) job.errors.push(`${name}.${extension}: keine gültige Audiodatei; übersprungen.`);
              continue;
            }
            entries.push({ name: name + '.' + extension, data });
            job.downloaded++; job.bytes += data.length;
            if (job.bytes > CALLER_MAX_PACKAGE_BYTES) throw new InputError('Stimmenpaket ist zu groß.', 413);
            found = true; break;
          }
          if (!found) job.missing++;
        } catch (error) {
          failure = true; job.errors.push(`${name}: ${error instanceof InputError ? error.message : 'Download fehlgeschlagen.'}`);
        } finally { job.completed++; }
      }
    }));
    if (failure) throw new InputError('Download unvollständig; ein vorhandenes Stimmenpaket bleibt erhalten.', 502);
    const prepared = await prepare(value, source, entries); await publish(value, source, prepared);
  });
}

export async function startAllCallerDownloads(): Promise<CallerJob[]> {
  const value = await state(), jobs: CallerJob[] = [];
  for (const source of value.sources.filter(source => source.type !== 'import')) {
    const existing = value.jobs.get(source.id);
    jobs.push(existing && ['queued','running'].includes(existing.status) ? existing : await startCallerDownload(source.id));
  }
  return jobs;
}

export async function importCallerZip(bytes: Buffer, options: { id?: string; name?: string } = {}): Promise<CallerJob> {
  if (bytes.length > CALLER_MAX_ZIP_BYTES) throw new InputError('ZIP-Datei ist größer als 64 MiB.', 413);
  const value = await state();
  if ([...value.jobs.values()].filter(job => job.operation === 'import' && ['queued','running'].includes(job.status)).length >= 2)
    throw new InputError('Bitte zuerst die laufenden ZIP-Importe abwarten.', 429);
  const id = options.id ?? 'import-' + randomUUID().slice(0, 8);
  if (!validCallerId(id)) throw new InputError('Ungültige Caller-Kennung.');
  const source = value.sources.find(item => item.id === id) ?? safeSource({ id, name: options.name?.trim() || 'Importiertes Stimmenpaket', type: 'import' });
  if (value.sources.length >= 64 && !value.sources.includes(source)) throw new InputError('Zu viele lokale Stimmenpakete.', 413);
  const previous = value.jobs.get(id);
  if (previous && ['queued','running'].includes(previous.status)) throw new InputError('Für diese Stimme läuft bereits ein Import.', 409);
  await availableSpace(value.root, bytes.length);
  const temporary = join(value.root, '.upload-' + randomUUID() + '.zip');
  await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 });
  try {
    // Show manual imports immediately, even while another download is still running.
    if (!value.sources.some(item => item.id === id)) { value.sources.push(source); await atomicJson(join(value.root, 'caller_sources.json'), { callers: value.sources }); }
    return enqueue(value, source, 'import', async job => {
      try {
        const { files, rows } = await zipAudio(await readFile(temporary)); job.total = files.length;
        const prepared = await prepare(value, source, files, rows, undefined, (completed, bytes) => { job.completed = job.downloaded = completed; job.bytes = bytes; });
        await publish(value, source, prepared);
      } finally { await rm(temporary, { force: true }); }
    });
  } catch (error) { await rm(temporary, { force: true }); throw error; }
}

export async function deleteCallerPack(id: string): Promise<void> {
  if (!validCallerId(id)) throw new InputError('Ungültiger Caller.');
  const value = await state(), job = value.jobs.get(id);
  if (job && ['queued','running'].includes(job.status)) throw new InputError('Bitte zuerst den laufenden Import abwarten.', 409);
  await rm(join(value.root, id), { recursive: true, force: true });
  value.manifests.delete(id); value.files.delete(id); value.history.delete(id); value.historyLoaded.delete(id);
  value.jobs.delete(id);
  if (value.sources.find(source => source.id === id)?.type === 'import') {
    value.sources = value.sources.filter(source => source.id !== id);
    await atomicJson(join(value.root, 'caller_sources.json'), { callers: value.sources });
  }
}

export async function readCallerFile(id: string, fileId: string): Promise<{ data: Buffer; file: CallerFile; manifest: CallerManifest }> {
  if (!validCallerId(id) || !FILE_ID.test(fileId)) throw new InputError('Caller-Datei nicht gefunden.', 404);
  const value = await state();
  let manifest = value.manifests.get(id), file = value.files.get(id)?.get(fileId);
  // A queued clip may still use the previous manifest after an atomic replacement. Immutable
  // file URLs remain playable during the retained-version grace period, including after restart.
  if (manifest && !file) {
    const directory = join(value.root, id, 'versions');
    if (!value.historyLoaded.has(id)) {
      const oldManifests: CallerManifest[] = [];
      for (const revision of (await readdir(directory)).filter(revision => REVISION.test(revision) && revision !== manifest!.revision).slice(-5)) {
        try { oldManifests.push(checkedManifest(JSON.parse(await readFile(join(directory, revision, 'manifest.json'), 'utf8')), id)); }
        catch { /* An incomplete old version is never served. */ }
      }
      value.history.set(id, oldManifests);
      value.historyLoaded.add(id);
    }
    for (const old of value.history.get(id) ?? []) {
      const found = old.files.find(candidate => candidate.id === fileId);
      if (found) { manifest = old; file = found; break; }
    }
  }
  if (!manifest || !file) throw new InputError('Caller-Datei nicht gefunden.', 404);
  let data: Buffer;
  try { data = await readFile(join(value.root, id, 'versions', manifest.revision, file.id)); }
  catch { throw new InputError('Lokale Caller-Datei fehlt. Bitte das Stimmenpaket erneut herunterladen.', 404); }
  if (data.length !== file.bytes || createHash('sha256').update(data).digest('hex') !== file.sha256) throw new InputError('Lokale Caller-Datei ist beschädigt.', 500);
  return { data, file, manifest };
}

/** Portable library ZIP; bytes are streamed, not concatenated into a giant server-side buffer. */
export async function* exportCallerPacks(ids?: string[], extraEntries: ZipEntry[] = [], snapshot?: CallerManifest[]): AsyncGenerator<Buffer> {
  const value = await state();
  const manifests = snapshot ?? [...value.manifests.values()].filter(manifest => !ids || ids.includes(manifest.id));
  async function* entries(): AsyncGenerator<ZipEntry> {
    for (const entry of extraEntries) yield entry;
    yield { name: 'caller-library.json', data: Buffer.from(JSON.stringify({ format: 'dartbrain-callers', version: 1,
      sources: value.sources.filter(source => manifests.some(manifest => manifest.id === source.id)), manifests })) };
    for (const manifest of manifests) for (const file of manifest.files) {
      const data = await readFile(join(value.root, manifest.id, 'versions', manifest.revision, file.id));
      if (createHash('sha256').update(data).digest('hex') !== file.sha256) throw new InputError('Eine lokale Caller-Datei ist beschädigt.', 500);
      yield { name: manifest.id + '/' + file.id, data }; await setImmediate();
    }
  }
  yield* writeCallerZip(entries());
}

export async function restoreCallerPacks(bytes: Buffer, options: { validateExtra?: (entries: ZipEntry[]) => void } = {}): Promise<{ imported: number }> {
  if (bytes.length > CALLER_BACKUP_MAX_BYTES) throw new InputError('Caller-Sicherung ist größer als 256 MiB.', 413);
  const entries = await readCallerZip(bytes, CALLER_BACKUP_MAX_BYTES, 60_000);
  const metadata = entries.find(entry => entry.name === 'caller-library.json');
  if (!metadata || metadata.data.length > 32 * 1024 * 1024) throw new InputError('Keine gültige Caller-Sicherung.');
  let archive: { format: string; version: number; sources: unknown[]; manifests: unknown[] };
  try { archive = JSON.parse(metadata.data.toString('utf8')); } catch { throw new InputError('Ungültige Caller-Sicherung.'); }
  if (archive.format !== 'dartbrain-callers' || archive.version !== 1 || !Array.isArray(archive.sources) || !Array.isArray(archive.manifests) || archive.sources.length > 64)
    throw new InputError('Ungültige Caller-Sicherung.');
  options.validateExtra?.(entries);
  const value = await state();
  if (value.running) throw new InputError('Bitte vor dem Import laufende Downloads abwarten.', 409);
  const sources = archive.sources.map(safeSource), prepared: { source: CallerSource; value: Prepared }[] = [];
  if (new Set(sources.map(source => source.id)).size !== sources.length
    || new Set(archive.manifests.map(manifest => (manifest as CallerManifest)?.id)).size !== archive.manifests.length
    || new Set([...value.sources, ...sources].map(source => source.id)).size > 64) throw new InputError('Doppelte oder zu viele Caller in der Sicherung.');
  const byName = new Map(entries.map(entry => [entry.name, entry.data]));
  try {
    for (const raw of archive.manifests) {
      const source = sources.find(source => source.id === (raw as CallerManifest)?.id);
      if (!source) throw new InputError('Caller-Quelle fehlt in der Sicherung.');
      const manifest = checkedManifest(raw, source.id), mappings: Record<string,string[]> = Object.create(null);
      for (const [trigger, ids] of Object.entries(manifest.triggers)) for (const id of ids) (mappings[id] ??= []).push(trigger);
      const files = manifest.files.map(file => {
        const data = byName.get(source.id + '/' + file.id);
        if (!data || createHash('sha256').update(data).digest('hex') !== file.sha256 || data.length !== file.bytes) throw new InputError('Caller-Sicherung enthält eine beschädigte Datei.');
        return { name: file.id, data };
      });
      const existing = value.sources.find(item => item.id === source.id);
      const result = await prepare(value, existing ?? source, files, undefined, mappings);
      const originalNames = new Map(manifest.files.map(file => [file.id, file.name]));
      for (const file of result.manifest.files) file.name = originalNames.get(file.id)!;
      prepared.push({ source: existing ?? source, value: result });
    }
    // Validate every replacement policy before publishing the first package. A valid but
    // incomplete second voice must not leave the first voice partially restored.
    for (const item of prepared) verifyReplacement(value.manifests.get(item.source.id), item.value.manifest);
    for (const item of prepared) await publish(value, item.source, item.value);
    return { imported: prepared.length };
  } finally { for (const item of prepared) await rm(item.value.staging, { recursive: true, force: true }); }
}

/** Test isolation only; production state remains cached for the process lifetime. */
export function resetCallerLibraryForTests(): void { states.clear(); }
