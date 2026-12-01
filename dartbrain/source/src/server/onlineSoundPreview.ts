import type { IncomingMessage, ServerResponse } from 'node:http';
import { InputError, MAX_ASSET_BYTES } from './effectAssets';
import { fetchPublic, readLimited } from './effectImport';

export async function previewOnlineSound(req: IncomingMessage, res: ServerResponse, url: URL | null, allowOctetStream = false): Promise<void> {
  // The app is cross-origin isolated for camera inference. Serve previews from the same
  // origin without storing a sound until it is explicitly imported.
  if (!url) throw new InputError('Ungültiger MP3-Link für diese Quelle.');
  const range = req.headers.range;
  if (range && !/^bytes=(?:\d+-\d*|-\d+)$/.test(range)) throw new InputError('Ungültiger MP3-Bereich.', 416);
  const disconnected = new AbortController();
  const close = () => disconnected.abort();
  res.once('close', close);
  const signal = AbortSignal.any([disconnected.signal, AbortSignal.timeout(8000)]);
  let upstream: IncomingMessage | undefined;
  try {
    upstream = await fetchPublic(url, signal, { Accept: 'audio/mpeg', ...(range && { Range: range }) });
    const status = upstream.statusCode;
    const contentRange = upstream.headers['content-range'];
    if (status === 416 && typeof contentRange === 'string' && /^bytes \*\/\d+$/.test(contentRange)) {
      res.writeHead(416, { 'Content-Range': contentRange }).end();
      return;
    }
    const type = upstream.headers['content-type']?.split(';')[0].trim().toLowerCase();
    const audio = type === 'audio/mpeg' || type === 'audio/mp3' || (allowOctetStream && type === 'application/octet-stream');
    if ((status !== 200 && status !== 206) || !audio) {
      throw new InputError('Der Anbieter hat die MP3 nicht geliefert.', 502);
    }
    const bounds = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(contentRange ?? '');
    if (status === 206 && !bounds) throw new InputError('Der Anbieter hat einen ungültigen MP3-Bereich geliefert.', 502);
    if (bounds && Number(bounds[3]) > MAX_ASSET_BYTES) throw new InputError('Die MP3 ist größer als 24 MiB.', 413);
    const data = await readLimited(upstream, MAX_ASSET_BYTES);
    if (res.destroyed) return;
    if (bounds && data.length !== Number(bounds[2]) - Number(bounds[1]) + 1) {
      throw new InputError('Die MP3-Vorschau wurde unvollständig geladen.', 502);
    }
    res.writeHead(status, {
      'Content-Type': 'audio/mpeg', 'Content-Length': data.length, 'Accept-Ranges': 'bytes',
      'Cross-Origin-Resource-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store',
      ...(status === 206 && contentRange && { 'Content-Range': contentRange }),
    }).end(data);
  } catch (error) {
    if (disconnected.signal.aborted) return;
    if (error instanceof InputError) throw error;
    throw new InputError('Die MP3-Vorschau konnte nicht geladen werden.', 502);
  } finally {
    upstream?.destroy();
    res.off('close', close);
  }
}
