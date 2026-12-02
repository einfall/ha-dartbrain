import { readFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { dartbrainDataDir } from './dartbrainPaths';
import { listenAddresses } from './listenUrls';
import { isWebSocketOriginAllowed, parseWebOrigin } from './websocketOrigin';

const local = new Set(['localhost', '127.0.0.1', '::1']);
const serverAddresses = new Set(listenAddresses());

const trusted = (() => {
  try {
    const addresses: unknown = JSON.parse(readFileSync(join(dartbrainDataDir(), 'settings-clients.json'), 'utf8'));
    if (Array.isArray(addresses) && addresses.every(address => typeof address === 'string' && isIP(address))) {
      return new Set<string>(addresses);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Set<string>();
  }
  console.warn('DartBrain: settings-clients.json muss eine Liste von IP-Adressen enthalten.');
  return new Set<string>();
})();

export function isTrustedSettingsBrowser(req: IncomingMessage): boolean {
  const peer = req.socket.remoteAddress?.replace(/^::ffff:(?=\d)/, '');
  const hostOrigin = parseWebOrigin('http://' + (req.headers.host ?? ''));
  if (!peer || !hostOrigin) return false;
  const hostname = new URL(hostOrigin).hostname.replace(/^\[|\]$/g, '');
  // Only serve the keyless UI at the installation's own addresses. In particular, a hostname
  // supplied by a reverse proxy or a DNS rebind cannot make a request look local.
  const allowed = local.has(peer) && local.has(hostname) || trusted.has(peer) && serverAddresses.has(hostname);
  if (!allowed || !isWebSocketOriginAllowed(req, null)) return false;
  return req.headers['sec-fetch-site'] === 'same-origin' ||
    (req.headers['sec-fetch-site'] === undefined && typeof req.headers.origin === 'string');
}


/** Same-origin browser at this installation; this alone grants no settings access. */
export function isInstallationBrowser(req: IncomingMessage): boolean {
  const origin = parseWebOrigin('http://' + (req.headers.host ?? ''));
  if (!origin) return false;
  const hostname = new URL(origin).hostname.replace(/^\[|\]$/g, '');
  return (local.has(hostname) || serverAddresses.has(hostname)) && isWebSocketOriginAllowed(req, null)
    && (req.headers['sec-fetch-site'] === 'same-origin' || req.headers['sec-fetch-site'] === undefined);
  // Older Safari and plain LAN HTTP omit fetch metadata. A board/seat proof is still required,
  // explicit foreign origins are rejected above, and collection writes require application/json.
}
