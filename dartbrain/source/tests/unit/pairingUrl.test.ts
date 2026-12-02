import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearPairingCode, pairingUrl, readPairingCode, scorerPageUrl } from '../../src/client/lib/pairingUrl';

function page(href: string, entry?: string) {
  const url = new URL(href);
  const replaceState = vi.fn();
  vi.stubGlobal('window', { location: { href, origin: url.origin, search: url.search }, history: { replaceState } });
  vi.stubGlobal('document', { querySelector: () => entry === undefined ? null : { content: entry } });
  return replaceState;
}
afterEach(() => vi.unstubAllGlobals());

describe('camera-only pairing links', () => {
  it('uses the address that opened the native app, including its HTTPS port', () => {
    page('https://192.168.1.5:3001/');
    expect(pairingUrl('ABC234')).toBe('https://192.168.1.5:3001/scorer?code=ABC234');
    expect(scorerPageUrl()).toBe('https://192.168.1.5:3001/scorer');
  });

  it('keeps HA authentication in a frontend parent and gives each phone its own ingress session', () => {
    page('https://home.example/api/ingress/current-session/', '/dartbrain/app');
    const url = new URL(pairingUrl('ABC234'));
    expect(url.origin).toBe('https://home.example');
    expect(url.pathname).toBe('/dartbrain/app');
    expect(url.searchParams.get('index')).toBe('scorer?code=ABC234');
    expect(url.searchParams.has('replace')).toBe(false);
    expect(url.href).not.toContain('current-session');
    expect(new URL(scorerPageUrl()).searchParams.get('index')).toBe('scorer');
  });

  it('retains the ingress prefix if no frontend entry is provided', () => {
    page('https://home.example/api/ingress/example-app/lobby/123');
    expect(pairingUrl('ABC234')).toBe('https://home.example/api/ingress/example-app/scorer?code=ABC234');
  });

  it.each(['https://other.example/scorer', '//other.example/scorer', '/path?next=other', '/path#other'])
    ('ignores a non-local or malformed frontend entry: %s', entry => {
      page('https://home.example/', entry);
      expect(pairingUrl('ABC234')).toBe('https://home.example/scorer?code=ABC234');
    });

  it('reads only a complete valid code and removes it without discarding other URL state', () => {
    const replace = page('https://home.example/scorer?code=abc234&keep=1#camera');
    expect(readPairingCode()).toBe('ABC234');
    expect(readPairingCode('?code=ABC23')).toBeNull();
    expect(readPairingCode('?code=ABC230')).toBeNull();
    clearPairingCode();
    expect(replace).toHaveBeenCalledWith(null, '', '/scorer?keep=1#camera');
  });
});
