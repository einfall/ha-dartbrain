import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, utimesSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { inspectGif } from '../shared/gif';
import { currentEffectAssetUrl, type EffectAsset } from '../shared/dartEffects';
import { dartbrainDataDir } from './dartbrainStorage';

export const MAX_ASSET_BYTES = 24 * 1024 * 1024;
export type MediaKind = 'sound' | 'visual';
export const ASSET_PREFIX = '/api/dartbrain/assets/';
const ASSET_NAME = /^([a-f0-9]{64})(?:-([1-9]\d{0,9}))?\.(gif|mp4|webm|mp3|m4a|ogg|wav)$/;
const MIME: Record<string, string> = {
  gif: 'image/gif', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg',
  m4a: 'audio/mp4', ogg: 'audio/ogg', wav: 'audio/wav',
};
const directory = () => join(dartbrainDataDir(), 'assets');

export class InputError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export function mediaKind(raw: unknown): MediaKind {
  if (raw !== 'sound' && raw !== 'visual') throw new InputError('Medientyp muss Sound oder Bild sein.');
  return raw;
}

function mediaExtension(data: Buffer, kind: MediaKind): string {
  const tag = (start: number, length: number) => data.toString('latin1', start, start + length);
  if (data.length < 8) throw new InputError('Die Mediendatei ist zu kurz.');
  if (kind === 'visual') {
    if (tag(0, 4) === 'GIF8') return 'gif';
    if (tag(4, 4) === 'ftyp') return 'mp4';
    if (data.readUInt32BE(0) === 0x1a45dfa3) return 'webm';
  } else {
    if (tag(0, 4) === 'RIFF' && tag(8, 4) === 'WAVE') return 'wav';
    if (tag(0, 3) === 'ID3' || (data[0] === 0xff && (data[1] & 0xe6) === 0xe2)) return 'mp3';
    if (tag(4, 4) === 'ftyp') return 'm4a';
    if (tag(0, 4) === 'OggS') return 'ogg';
  }
  throw new InputError(kind === 'visual' ? 'Unterstützt werden GIF, MP4 und WebM.' : 'Unterstützt werden MP3, WAV, M4A und Ogg.', 415);
}

export function describeEffectAsset(data: Buffer, kind: MediaKind) {
  if (data.length > MAX_ASSET_BYTES) throw new InputError('Die Datei ist größer als 24 MiB.', 413);
  const ext = mediaExtension(data, kind);
  let durationMs: number | undefined;
  if (ext === 'gif') {
    let gif;
    try { gif = inspectGif(data); } catch { throw new InputError('Ungültige GIF-Datei.'); }
    durationMs = gif.durationMs;
    if (durationMs > 2_147_483_647) throw new InputError('Die GIF-Laufzeit überschreitet die Timer-Grenze des Browsers.');
    const parts: Buffer[] = [];
    let from = 0;
    for (const [start, end] of gif.loopBlocks) {
      parts.push(data.subarray(from, start));
      from = end;
    }
    if (from) data = Buffer.concat([...parts, data.subarray(from)]);
  }
  const hash = createHash('sha256').update(data).digest('hex');
  const name = hash + (durationMs ? '-' + durationMs : '') + '.' + ext;
  const descriptor: EffectAsset = { kind: 'asset', url: ASSET_PREFIX + name, ...(durationMs ? { durationMs } : {}) };
  return { name, data, descriptor };
}

export function readEffectAssetForBackup(url: string, kind: MediaKind): Buffer {
  const { url: canonical } = existingEffectAsset(url, kind);
  return readFileSync(join(directory(), canonical.slice(ASSET_PREFIX.length)));
}

export function storeEffectAsset(input: Buffer, kind: MediaKind): EffectAsset {
  const { name, data, descriptor } = describeEffectAsset(input, kind);
  mkdirSync(directory(), { recursive: true, mode: 0o700 });
  const path = join(directory(), name);
  if (existsSync(path)) {
    // Re-selected uploads must survive while the operator edits the rule.
    const now = new Date();
    utimesSync(path, now, now);
  } else {
    const tmp = join(directory(), randomUUID() + '.tmp');
    try {
      writeFileSync(tmp, data, { flag: 'wx', mode: 0o600 });
      renameSync(tmp, path);
    } finally { rmSync(tmp, { force: true }); }
  }
  return descriptor;
}

export function effectAssetDescriptor(url: unknown, kind: MediaKind): EffectAsset {
  if (typeof url !== 'string') throw new InputError('Ungültige Mediendatei.');
  const canonical = currentEffectAssetUrl(url);
  if (!canonical.startsWith(ASSET_PREFIX)) throw new InputError('Ungültige Mediendatei.');
  const name = canonical.slice(ASSET_PREFIX.length);
  const parts = ASSET_NAME.exec(name);
  if (!parts || (parts[3] === 'gif') !== Boolean(parts[2])) throw new InputError('Ungültiger Medienname.');
  const [, , duration, extension] = parts;
  if ((kind === 'visual') !== ['gif', 'mp4', 'webm'].includes(extension)) throw new InputError('Falscher Medientyp für diese Regel.');
  return { kind: 'asset', url: canonical, ...(extension === 'gif' ? { durationMs: Number(duration) } : {}) };
}

export function existingEffectAsset(url: unknown, kind: MediaKind): EffectAsset {
  const descriptor = effectAssetDescriptor(url, kind);
  if (!existsSync(join(directory(), descriptor.url.slice(ASSET_PREFIX.length)))) throw new InputError('Mediendatei wurde nicht gefunden.');
  return descriptor;
}

export const EFFECT_ASSET_GRACE_MS = 24 * 60 * 60 * 1000;

export function renewEffectAsset(url: string, now = new Date()): void {
  const name = url.slice(ASSET_PREFIX.length);
  if (!url.startsWith(ASSET_PREFIX) || !ASSET_NAME.test(name)) return;
  try { utimesSync(join(directory(), name), now, now); }
  catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
}

export function sweepEffectAssets(referenced: ReadonlySet<string>, now = Date.now()): number {
  if (!existsSync(directory())) return 0;
  let removed = 0;
  for (const file of readdirSync(directory(), { withFileTypes: true })) {
    if (!file.isFile() || !ASSET_NAME.test(file.name) || referenced.has(ASSET_PREFIX + file.name)) continue;
    const path = join(directory(), file.name);
    if (statSync(path).mtimeMs > now - EFFECT_ASSET_GRACE_MS) continue;
    rmSync(path);
    removed++;
  }
  return removed;
}

export function serveEffectAsset(req: IncomingMessage, res: ServerResponse, name: string): void {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw new InputError('Methode nicht erlaubt.', 405);
  const parts = ASSET_NAME.exec(name);
  if (!parts) throw new InputError('Datei nicht gefunden.', 404);
  const path = join(directory(), name);
  const stat = statSync(path, { throwIfNoEntry: false });
  if (!stat?.isFile()) throw new InputError('Datei nicht gefunden.', 404);
  res.setHeader('Content-Type', MIME[parts[3]]);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
  let start = 0, end = stat.size - 1;
  if (req.headers.range) {
    const bounds = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if (bounds && (bounds[1] || bounds[2])) {
      start = bounds[1] ? Number(bounds[1]) : Math.max(0, stat.size - Number(bounds[2]));
      end = bounds[1] && bounds[2] ? Math.min(Number(bounds[2]), end) : end;
    } else start = stat.size;
    if (start > end || start >= stat.size) {
      res.writeHead(416, { 'Content-Range': 'bytes */' + stat.size }); res.end(); return;
    }
    res.statusCode = 206;
    res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + stat.size);
  }
  res.setHeader('Content-Length', end - start + 1);
  if (req.method === 'HEAD') { res.end(); return; }
  const stream = createReadStream(path, { start, end });
  res.once('close', () => stream.destroy());
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}
