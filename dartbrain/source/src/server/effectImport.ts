import { dartbrainEnv } from './dartbrainPaths';
import { lookup } from 'node:dns/promises';
import { request as httpRequest, type IncomingMessage, type OutgoingHttpHeaders } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';
import type { EffectAsset, GiphyAsset } from '../shared/dartEffects';
import { InputError, MAX_ASSET_BYTES, storeEffectAsset, type MediaKind } from './effectAssets';

const nonPublic = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) nonPublic.addSubnet(address, prefix);
const reservedV6 = new BlockList();
for (const [address, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const)
  reservedV6.addSubnet(address, prefix, 'ipv6');

export function publicAddress(address: string): boolean {
  if (isIP(address) === 4) return !nonPublic.check(address);
  return isIP(address) === 6 && /^[23]/.test(address) && !reservedV6.check(address, 'ipv6');
}

const privateLan = new BlockList();
privateLan.addSubnet('10.0.0.0', 8);
privateLan.addSubnet('172.16.0.0', 12);
privateLan.addSubnet('192.168.0.0', 16);
privateLan.addSubnet('fc00::', 7, 'ipv6');

/** An operator can name a particular LAN media host. Every redirect and DNS result is checked anew. */
export function mediaAddressAllowed(address: string, origin: string): boolean {
  if (publicAddress(address)) return true;
  const configured = (dartbrainEnv('MEDIA_ORIGINS') ?? '').split(',').some(value => {
    try {
      const parsed = new URL(value.trim());
      return parsed.origin === origin && parsed.pathname === '/' && !parsed.username && !parsed.password && !parsed.search && !parsed.hash;
    } catch { return false; }
  });
  return configured && privateLan.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4');
}

export function giphyLink(url: URL): GiphyAsset | null {
  const host = url.hostname.toLowerCase();
  if (host !== 'giphy.com' && !host.endsWith('.giphy.com')) return null;
  // Page URLs often append a slug before the ID. CDN URLs may insert a tracking component.
  const match = /^\/(?:gifs|stickers)\/(?:[^/]*-)?([A-Za-z0-9]+)\/?$/.exec(url.pathname)
    ?? /\/media\/(?:v1\.[^/]+\/)?([A-Za-z0-9]+)\/(?:[^/]+)\.(?:gif|mp4|webp)$/i.exec(url.pathname)
    ?? /^\/(?:media\/)?([A-Za-z0-9]+)\.(?:gif|mp4|webp)$/i.exec(url.pathname);
  if (!match || match[1].length > 100) throw new InputError('Bitte den direkten GIPHY-GIF-Link verwenden.');
  return { kind: 'giphy', id: match[1] };
}

export async function fetchPublic(url: URL, signal: AbortSignal, headers?: OutgoingHttpHeaders): Promise<IncomingMessage> {
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new InputError('Nur HTTP(S)-Medienlinks ohne Zugangsdaten sind erlaubt.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const candidates = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true });
  if (!candidates.length || candidates.some((candidate) => !mediaAddressAllowed(candidate.address, url.origin))) {
    throw new InputError('Für Dateien im Heimnetz den Medienserver freigeben oder „Datei hochladen“ verwenden.');
  }
  const endpoint = candidates.find((candidate) => candidate.family === 4) ?? candidates[0];
  // Connect to the very address we validated; retain the URL's host for TLS, Host and redirects.
  return new Promise((resolve, reject) => {
    const req = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, {
      agent: false, signal, headers,
      lookup: (_name, options, callback) => {
        if (options.all) callback(null, [endpoint]);
        else callback(null, endpoint.address, endpoint.family);
      },
    }, resolve);
    req.on('error', reject);
    req.end();
  });
}

/** Bound both declared and chunked bodies. Draining an oversized upload lets HTTP send its JSON error. */
export function readLimited(req: IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let length = 0;
    const chunks: Buffer[] = [];
    const oversized = () => reject(new InputError('Datei oder Anfrage ist zu groß.', 413));
    if (Number(req.headers['content-length']) > limit) { req.resume(); oversized(); return; }
    req.on('data', (chunk: Buffer) => {
      length += chunk.length;
      if (length > limit) { chunks.length = 0; oversized(); }
      else chunks.push(chunk);
    });
    req.on('end', () => { if (length <= limit) resolve(Buffer.concat(chunks, length)); });
    req.on('aborted', () => reject(new InputError('Übertragung abgebrochen.')));
    req.on('error', () => reject(new InputError('Übertragung fehlgeschlagen.')));
  });
}

export async function importEffectAsset(source: unknown, kind: MediaKind): Promise<EffectAsset | GiphyAsset> {
  if (typeof source !== 'string' || source.length > 4096) throw new InputError('Ungültiger Medienlink.');
  let url: URL;
  try { url = new URL(source); } catch { throw new InputError('Ungültiger Medienlink.'); }
  const signal = AbortSignal.timeout(15_000);
  async function download(): Promise<EffectAsset | GiphyAsset> {
    for (let hop = 0; hop <= 4; hop++) {
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new InputError('Ungültiger Medienlink.');
      const giphy = giphyLink(url);
      if (giphy) {
        if (kind !== 'visual') throw new InputError('GIPHY-Links sind Bildquellen.');
        return giphy;
      }
      const response = await fetchPublic(url, signal);
      try {
        if ([301, 302, 303, 307, 308].includes(response.statusCode ?? 0) && response.headers.location) {
          url = new URL(response.headers.location, url);
          continue;
        }
        if (response.statusCode !== 200) throw new InputError('Der Medienanbieter hat die Datei nicht geliefert.', 502);
        return storeEffectAsset(await readLimited(response, MAX_ASSET_BYTES), kind);
      } finally { response.destroy(); }
    }
    throw new InputError('Zu viele Weiterleitungen im Medienlink.');
  }
  // DNS resolution may outlive a timed-out request, even though the socket itself is abortable.
  try {
    return await Promise.race([download(), new Promise<never>((_, reject) => {
      signal.addEventListener('abort', () => reject(new InputError('Zeitüberschreitung beim Medienimport.', 504)), { once: true });
    })]);
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError('Die angegebene Mediendatei konnte nicht geladen werden.', 502);
  }
}
