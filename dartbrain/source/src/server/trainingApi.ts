import type { IncomingMessage, ServerResponse } from 'node:http';
import { readBoardKey } from './dartbrainBoard';
import { isWebSocketOriginAllowed } from './websocketOrigin';
import { CONFIG } from './config';
import { InputError } from './effectAssets';
import { readLimited } from './effectImport';
import {
  MAX_TRAINING_PNG, dropTrainingUpload, finishTrainingUpload, readTrainingPng, readTrainingSample, reserveTrainingUpload,
} from './trainingStore';

/** Uploads carry a single-use permission. Read access belongs to the browser paired with the thrower. */
export async function handleTrainingFrame(req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  const upload = /^\/training\/upload\/([a-f0-9]{64})$/.exec(path);
  const sample = /^\/training\/samples\/([A-Za-z0-9_-]{1,100})(\/image)?$/.exec(path);
  if (!upload && !sample) return false;
  if (!isWebSocketOriginAllowed(req, CONFIG.server.allowedOrigins)) throw new InputError('Ursprung der Anfrage nicht erlaubt.', 403);
  if (upload) {
    if (req.method !== 'POST') throw new InputError('POST erforderlich.', 405);
    if (req.headers['content-type']?.split(';')[0].trim() !== 'image/png') throw new InputError('PNG erwartet.', 415);
    const header = req.headers['x-dartbrain-frame'];
    if (typeof header !== 'string' || header.length > 4000) throw new InputError('Bildmetadaten fehlen.');
    let frame: unknown;
    try { frame = JSON.parse(header); } catch { throw new InputError('Ungültige Bildmetadaten.'); }
    const token = upload[1];
    reserveTrainingUpload(token);
    try { finishTrainingUpload(token, frame, await readLimited(req, MAX_TRAINING_PNG)); }
    finally { dropTrainingUpload(token); }
    res.writeHead(204, { 'Cache-Control': 'no-store' });
    res.end();
  } else if (sample) {
    if (req.method !== 'GET') throw new InputError('GET erforderlich.', 405);
    const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' };
    if (sample[2]) {
      const bytes = readTrainingPng(sample[1], readBoardKey(req));
      res.writeHead(200, { ...headers, 'Content-Type': 'image/png', 'Content-Length': bytes.length });
      res.end(bytes);
    } else {
      const item = readTrainingSample(sample[1], readBoardKey(req));
      res.writeHead(item ? 200 : 202, { ...headers, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(item ?? { pending: true }));
    }
  }
  return true;
}
