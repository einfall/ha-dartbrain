import { createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { TLSSocket } from 'node:tls';

const cookieName = 'dartbrain_board';
const digest = (cookie: string) => createHash('sha256').update(cookie).digest('hex');
const currentToken = (req: IncomingMessage) =>
  req.headers.cookie?.match(/(?:^|;\s*)dartbrain_board=([a-f0-9]{64})(?:;|$)/)?.[1];
const previousToken = (req: IncomingMessage) =>
  req.headers.cookie?.match(/(?:^|;\s*)dartcounter_board=([a-f0-9]{64})(?:;|$)/)?.[1];

export function readBoardKey(req: IncomingMessage): string | null {
  const value = currentToken(req) ?? previousToken(req);
  return value ? digest(value) : null;
}

export function ensureBoardKey(req: IncomingMessage, res: ServerResponse): string {
  const existing = currentToken(req);
  if (existing) return digest(existing);
  const token = previousToken(req) ?? randomBytes(32).toString('hex');
  const secure = req.socket instanceof TLSSocket && req.socket.encrypted ? '; Secure' : '';
  res.setHeader('Set-Cookie', cookieName + '=' + token + '; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict' + secure);
  return digest(token);
}
