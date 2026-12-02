import { InputError } from './effectAssets';

const MAX_METADATA_BYTES = 16 * 1024;

export interface GiphyEmbedMetadata {
  id: string;
  title: string;
  credit: string;
  url: string;
}

/** Resolve public oEmbed metadata only. Media bytes travel directly from GIPHY to the browser. */
export async function readGiphyEmbed(id: string): Promise<GiphyEmbedMetadata> {
  if (!/^[a-z0-9]{1,100}$/i.test(id)) throw new InputError('Ungültige GIPHY-ID.');
  const endpoint = new URL('https://giphy.com/services/oembed');
  endpoint.searchParams.set('url', 'https://giphy.com/gifs/' + id);
  try {
    const response = await fetch(endpoint, {
      signal: AbortSignal.timeout(5000), redirect: 'error', credentials: 'omit',
      headers: { Accept: 'application/json' },
    });
    if (!response.ok || !response.body || Number(response.headers.get('content-length')) > MAX_METADATA_BYTES) {
      await response.body?.cancel();
      throw new Error('Metadata unavailable');
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > MAX_METADATA_BYTES) {
          await reader.cancel();
          throw new Error('Metadata too large');
        }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    const metadata = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
    if (metadata.type !== 'photo' || typeof metadata.url !== 'string' || metadata.url.length > 4096) throw new Error('Invalid metadata');
    const media = new URL(metadata.url);
    if (media.protocol !== 'https:' || !/^(?:media\d*|i)\.giphy\.com$/i.test(media.hostname) ||
      media.username || media.password || media.port || !/\.gif$/i.test(media.pathname)) throw new Error('Invalid media URL');
    const text = (value: unknown) => typeof value === 'string' ? value.slice(0, 512) : '';
    // Preserve the returned URL (including provider query parameters); never guess a rendition.
    return { id, title: text(metadata.title), credit: text(metadata.author_name), url: metadata.url };
  } catch {
    throw new InputError('Das GIPHY-GIF ist gerade nicht verfügbar. Bitte später erneut versuchen.', 502);
  }
}
