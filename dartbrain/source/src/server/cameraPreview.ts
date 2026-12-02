import type { IncomingMessage, ServerResponse } from 'node:http';
import { readBoardKey } from './dartbrainBoard';
import { readLimited } from './effectImport';
import { InputError } from './effectAssets';
import { isWebSocketOriginAllowed } from './websocketOrigin';
import { CONFIG } from './config';

const MAX_FRAME_BYTES = 2 * 1024 * 1024;
const MAX_CACHE_BYTES = 16 * 1024 * 1024;
const TTL = 20_000;
interface Preview { board: string; camera: string; expires: number; valid: () => boolean; uploadValid: () => boolean; bytes?: Buffer; uploading?: boolean }
const frames = new Map<string, Preview>();
function prune() {
  for (const [id, frame] of frames) if (frame.expires < Date.now() || !frame.valid()) frames.delete(id);
  let bytes = [...frames.values()].reduce((sum, frame) => sum + (frame.bytes?.length ?? 0), 0);
  while (frames.size > 32 || bytes > MAX_CACHE_BYTES) {
    const id = frames.keys().next().value!; bytes -= frames.get(id)?.bytes?.length ?? 0; frames.delete(id);
  }
}
export function registerCameraPreview(id: string, board: string, camera: string, valid: () => boolean, uploadValid: () => boolean) {
  prune();
  const previous = [...frames].filter(([, frame]) => frame.board === board && frame.camera === camera);
  for (const [key] of previous.slice(0, -1)) frames.delete(key);
  frames.set(id, { board, camera, valid, uploadValid, expires: Date.now() + TTL });prune();
}
export function clearCameraPreviews() { frames.clear(); }
/** One-use upload permission comes only from the selected device's authenticated socket. */
export async function handleCameraPreview(req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  if (!path.startsWith('/camera-preview/')) return false;
  if (!isWebSocketOriginAllowed(req, CONFIG.server.allowedOrigins)) throw new InputError('Ursprung der Anfrage nicht erlaubt.', 403);
  prune();const id = path.slice('/camera-preview/'.length);
  const frame = /^[a-f0-9-]{36}$/.test(id) ? frames.get(id) : undefined;
  if (!frame) throw new InputError('Die Kameravorschau ist abgelaufen. Neues Bild anfordern.', 404);
  if (req.method === 'POST') {
    if (!frame.uploadValid() || frame.bytes || frame.uploading) throw new InputError('Bildfreigabe nicht mehr gültig.', 409);
    if (req.headers['content-type']?.split(';')[0] !== 'image/jpeg') throw new InputError('JPEG-Bild erwartet.', 415);
    frame.uploading = true;
    try {
      const bytes = await readLimited(req, MAX_FRAME_BYTES);
      if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) throw new InputError('Ungültiges Vorschaubild.');
      if (frames.get(id) !== frame || !frame.valid() || !frame.uploadValid() || frame.expires < Date.now()) throw new InputError('Die Kameraverbindung hat sich geändert.', 409);
      frame.bytes = bytes;frame.expires = Date.now() + TTL;prune();
      res.writeHead(204, { 'Cache-Control': 'no-store' }).end();
    } catch (error) { frames.delete(id);throw error; }
  } else if (req.method === 'GET') {
    if (!readBoardKey(req) || readBoardKey(req) !== frame.board) throw new InputError('Diese Kamera gehört zu einer anderen Spielanzeige.', 403);
    if (!frame.bytes) throw new InputError('Das Kamerabild ist noch nicht verfügbar.', 404);
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': frame.bytes.length, 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff', 'Vary': 'Cookie' });res.end(frame.bytes);
  } else throw new InputError('Methode für die Kameravorschau nicht unterstützt.', 405);
  return true;
}
