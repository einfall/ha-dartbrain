import { afterEach, describe, expect, it, vi } from 'vitest';
import { readGiphyEmbed } from '../../src/server/giphyEmbed';

afterEach(() => vi.unstubAllGlobals());

function providerResponse(data: unknown, headers?: Record<string, string>) {
  return new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json', ...headers } });
}

describe('public GIPHY metadata resolution', () => {
  it('resolves only the fixed provider endpoint and preserves the returned media URL', async () => {
    const url = 'https://media4.giphy.com/media/ImportedA/giphy.gif?cid=public&rid=giphy.gif';
    const fetcher = vi.fn().mockResolvedValue(providerResponse({ type: 'photo', url, title: 'Triple', author_name: 'Creator' }));
    vi.stubGlobal('fetch', fetcher);
    expect(await readGiphyEmbed('ImportedA')).toEqual({ id: 'ImportedA', title: 'Triple', credit: 'Creator', url });
    const [endpoint, options] = fetcher.mock.calls[0];
    expect(endpoint.origin).toBe('https://giphy.com');
    expect(endpoint.pathname).toBe('/services/oembed');
    expect(endpoint.searchParams.get('url')).toBe('https://giphy.com/gifs/ImportedA');
    expect(options).toMatchObject({ redirect: 'error', credentials: 'omit' });
    expect(options.signal).toBeInstanceOf(AbortSignal);
  });

  it('rejects invalid IDs before making a network request', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    for (const id of ['', '../internal', 'https://example.com', 'A'.repeat(101)]) {
      await expect(readGiphyEmbed(id)).rejects.toThrow('Ungültige GIPHY-ID');
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects untrusted media hosts, protocols, credentials, ports and non-GIF content', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    for (const url of [
      'http://media.giphy.com/media/a/giphy.gif',
      'https://media.giphy.com.attacker.example/a.gif',
      'https://127.0.0.1/a.gif',
      'https://name:password@media.giphy.com/a.gif',
      'https://media.giphy.com:8443/a.gif',
      'https://media.giphy.com/a.svg',
    ]) {
      fetcher.mockResolvedValueOnce(providerResponse({ type: 'photo', url }));
      await expect(readGiphyEmbed('ImportedA')).rejects.toThrow('gerade nicht verfügbar');
    }
  });

  it('rejects oversized metadata even when its size was not declared', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(' '.repeat(17 * 1024))));
    await expect(readGiphyEmbed('ImportedA')).rejects.toThrow('gerade nicht verfügbar');
  });

  it('reports provider failures and malformed metadata without leaking upstream details', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    for (const response of [new Response('Unavailable', { status: 503 }), new Response('not json'),
      providerResponse(null), providerResponse({ type: 'video', html: '<iframe>untrusted</iframe>' })]) {
      fetcher.mockResolvedValueOnce(response);
      await expect(readGiphyEmbed('ImportedA')).rejects.toThrow('Das GIPHY-GIF ist gerade nicht verfügbar');
    }
    fetcher.mockRejectedValueOnce(new Error('upstream private diagnostics'));
    await expect(readGiphyEmbed('ImportedA')).rejects.toThrow('Das GIPHY-GIF ist gerade nicht verfügbar');
  });
});
