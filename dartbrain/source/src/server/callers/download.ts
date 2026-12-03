import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { isIP } from 'node:net';
import { publicAddress } from '../effectImport';
import { InputError } from '../effectAssets';

/** HTTPS only, pinned public DNS results on every redirect; no LAN import override is inherited. */
export async function downloadCallerFile(input: string, maxBytes: number, onProgress?: (bytes: number) => void): Promise<Buffer | null> {
  let url = new URL(input);
  const signal = AbortSignal.timeout(maxBytes > 8 * 1024 * 1024 ? 120_000 : 20_000);
  for (let hop = 0; hop <= 3; hop++) {
    signal.throwIfAborted();
    if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new InputError('Ungültige HTTPS-Quelle.');
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const candidates = isIP(host) ? [{ address: host, family: isIP(host) }] : await Promise.race([
      lookup(host, { all: true }), new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new InputError('Zeitüberschreitung beim Caller-Download.', 504)), { once: true })),
    ]);
    if (!candidates.length || candidates.some(item => !publicAddress(item.address))) throw new InputError('Die Caller-Quelle ist keine öffentliche Adresse.');
    const endpoint = candidates.find(item => item.family === 4) ?? candidates[0];
    const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
      const req = request(url, { agent: false, signal, lookup: (_host, options, callback) => {
        if (options.all) callback(null, [endpoint]); else callback(null, endpoint.address, endpoint.family);
      } }, resolve);
      req.on('error', reject); req.end();
    });
    try {
      if ([301,302,303,307,308].includes(response.statusCode ?? 0) && response.headers.location) { url = new URL(response.headers.location, url); continue; }
      if ([404,410].includes(response.statusCode ?? 0)) return null;
      if (response.statusCode !== 200) throw new InputError(`Caller-Anbieter antwortet mit HTTP ${response.statusCode ?? 0}.`, 502);
      if (Number(response.headers['content-length']) > maxBytes) throw new InputError('Caller-Datei ist zu groß.', 413);
      let size = 0; const chunks: Buffer[] = [];
      for await (const input of response) {
        const chunk = Buffer.isBuffer(input) ? input : Buffer.from(input);
        if ((size += chunk.length) > maxBytes) throw new InputError('Caller-Datei ist zu groß.', 413);
        chunks.push(chunk); onProgress?.(size);
      }
      return Buffer.concat(chunks, size);
    } finally { response.destroy(); }
  }
  throw new InputError('Zu viele Weiterleitungen beim Caller-Download.', 502);
}
