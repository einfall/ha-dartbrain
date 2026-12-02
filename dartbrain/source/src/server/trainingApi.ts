import type { IncomingMessage, ServerResponse } from 'node:http';
import { readBoardKey } from './dartbrainBoard';
import { isWebSocketOriginAllowed } from './websocketOrigin';
import { CONFIG } from './config';
import {imageBytes} from './trainingCollection';
import { InputError } from './effectAssets';
import { readLimited } from './effectImport';
import {
  MAX_TRAINING_PNG, dropTrainingUpload, finishTrainingUpload, readTrainingPng, readTrainingSample, reserveTrainingUpload,
} from './trainingStore';

/** Uploads carry a single-use permission. Read access belongs to the browser paired with the thrower. */
export async function handleTrainingFrame(req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  const upload = /^\/training\/upload\/([a-f0-9]{64})$/.exec(path);
  const sample = /^\/training\/samples\/([A-Za-z0-9_-]{1,100})(\/image)?$/.exec(path);
  const original=/^\/training\/images\/([A-Za-z0-9_-]{1,120})\/image$/.exec(path);
  if (!upload && !sample && !original) return false;
  if (!isWebSocketOriginAllowed(req, CONFIG.server.allowedOrigins)) throw new InputError('Ursprung der Anfrage nicht erlaubt.', 403);
  if(original){
    if(req.method!=='GET')throw new InputError('GET erforderlich.',405);
    const board=readBoardKey(req);if(!board)throw new InputError('Bild nicht gefunden.',404);
    const bytes=await imageBytes(original[1],board);
    res.writeHead(200,{'Content-Type':'image/png','Content-Length':bytes.length,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'}).end(bytes);return true;
  }
  if (upload) {
    if (req.method === 'DELETE') {
      dropTrainingUpload(upload[1]);
      res.writeHead(204, { 'Cache-Control': 'no-store' }).end();
      return true;
    }
    if (req.method !== 'POST') throw new InputError('POST erforderlich.', 405);
    if (req.headers['content-type']?.split(';')[0].trim() !== 'image/png') throw new InputError('PNG erwartet.', 415);
    const header = req.headers['x-dartbrain-frame'];
    if (typeof header !== 'string' || header.length > 12000) throw new InputError('Bildmetadaten fehlen.');
    let frame: unknown;
    try { frame = JSON.parse(header); } catch { throw new InputError('Ungültige Bildmetadaten.'); }
    const token = upload[1];
    if (!reserveTrainingUpload(token)) {
      req.resume();res.writeHead(204, { 'Cache-Control': 'no-store' }).end();return true;
    }
    try { await finishTrainingUpload(token, frame, await readLimited(req, MAX_TRAINING_PNG)); }
    finally { dropTrainingUpload(token); }
    res.writeHead(204, { 'Cache-Control': 'no-store' });
    res.end();
  } else if (sample) {
    if (req.method !== 'GET') throw new InputError('GET erforderlich.', 405);
    const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' };
    if (sample[2]) {
      const bytes = await readTrainingPng(sample[1], readBoardKey(req));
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
