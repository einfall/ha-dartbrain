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

  it('also removes the spent code from its matching HA parent while preserving other route state', () => {
    const replace = page('https://home.example/api/ingress/example/scorer?code=ABC234&keep=1#board', '/dartbrain/app');
    const outer = new URL('https://home.example/dartbrain/app?outer=1#ha');
    outer.searchParams.set('index', 'scorer?code=ABC234&keep=1#board');
    const parentReplace = vi.fn();
    const state = { navigation: 'preserved' };
    vi.stubGlobal('window', { ...window, parent: { location: { href: outer.href }, history: { state, replaceState: parentReplace } } });
    clearPairingCode();
    expect(replace).toHaveBeenCalledWith(null, '', '/api/ingress/example/scorer?keep=1#board');
    expect(parentReplace).toHaveBeenCalledTimes(1);
    expect(parentReplace.mock.calls[0][0]).toBe(state);
    const cleaned = new URL(parentReplace.mock.calls[0][2], outer.origin);
    expect(cleaned.pathname).toBe('/dartbrain/app');
    expect(cleaned.searchParams.get('index')).toBe('scorer?keep=1#board');
    expect(cleaned.searchParams.get('outer')).toBe('1');
    expect(cleaned.hash).toBe('#ha');
  });

  it.each([
    ['https://other.example/dartbrain/app', 'scorer?code=ABC234'],
    ['https://home.example/other', 'scorer?code=ABC234'],
    ['https://home.example/dartbrain/app', 'scorer?code=XYZ567'],
    ['https://home.example/dartbrain/app', 'https://other.example/scorer?code=ABC234'],
  ])('does not rewrite an unrelated parent or camera code: %s %s', (href, index) => {
    const replace = page('https://home.example/scorer?code=ABC234', '/dartbrain/app');
    const outer = new URL(href);
    outer.searchParams.set('index', index);
    const parentReplace = vi.fn();
    vi.stubGlobal('window', { ...window, parent: { location: { href: outer.href }, history: { replaceState: parentReplace } } });
    clearPairingCode();
    expect(parentReplace).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalledWith(null, '', '/scorer');
  });

  it('still clears its own code when a cross-origin parent cannot be accessed', () => {
    const replace = page('https://home.example/scorer?code=ABC234', '/dartbrain/app');
    const parent = { get location(): never { throw new Error('Cross-origin access denied'); } };
    vi.stubGlobal('window', { ...window, parent });
    expect(() => clearPairingCode()).not.toThrow();
    expect(replace).toHaveBeenCalledWith(null, '', '/scorer');
  });
});
