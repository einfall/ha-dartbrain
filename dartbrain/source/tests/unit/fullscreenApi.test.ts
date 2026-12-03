import { describe, expect, it, vi } from 'vitest';
import { isStandaloneWebApp, nativeFullscreen } from '../../src/client/lib/fullscreen';

const documentOf = (root: object, values: object = {}) => ({ documentElement: root, ...values }) as unknown as Document;

describe('Home Screen web app detection', () => {
  const display = (standalone: boolean, mode = 'browser') => ({
    navigator: { standalone },
    matchMedia: (query: string) => ({ matches: query === `(display-mode: ${mode})` }),
  }) as unknown as Window;

  it('recognizes the Apple standalone flag and manifest display modes', () => {
    expect(isStandaloneWebApp(display(true))).toBe(true);
    expect(isStandaloneWebApp(display(false, 'standalone'))).toBe(true);
    expect(isStandaloneWebApp(display(false, 'fullscreen'))).toBe(true);
  });
  it('does not mistake an ordinary browser tab for an installed web app', () => {
    expect(isStandaloneWebApp(display(false))).toBe(false);
  });
});

describe('whole-document native fullscreen', () => {
  it('uses the standard root API with hidden browser navigation, irrespective of device identity', async () => {
    const requestFullscreen = vi.fn(async () => {}), exitFullscreen = vi.fn(async () => {});
    const root = { requestFullscreen };
    const api = nativeFullscreen(documentOf(root, { exitFullscreen, fullscreenEnabled: true }));
    await api.request!();
    expect(requestFullscreen).toHaveBeenCalledWith({ navigationUI: 'hide' });
    expect(requestFullscreen.mock.contexts[0]).toBe(root);
    expect(api.active).toBe(false);
    expect(api.exit).toBeNull();
  });
  it('supports older WebKit element fullscreen and exits the actual document', () => {
    const webkitRequestFullscreen = vi.fn(), webkitExitFullscreen = vi.fn();
    const root = { webkitRequestFullscreen };
    const document = documentOf(root, { webkitExitFullscreen, webkitFullscreenEnabled: true });
    nativeFullscreen(document).request!();
    expect(webkitRequestFullscreen).toHaveBeenCalledOnce();
    expect(webkitRequestFullscreen.mock.contexts[0]).toBe(root);
    Object.assign(document, { webkitFullscreenElement: root });
    const active = nativeFullscreen(document); active.exit!();
    expect(active.active).toBe(true);
    expect(webkitExitFullscreen.mock.contexts[0]).toBe(document);
  });
  it('honors policy-disabled element fullscreen without using a video player fallback', () => {
    const requestFullscreen = vi.fn(), webkitRequestFullscreen = vi.fn(), webkitEnterFullscreen = vi.fn();
    const api = nativeFullscreen(documentOf({ requestFullscreen, webkitRequestFullscreen, webkitEnterFullscreen }, {
      fullscreenEnabled: false, webkitFullscreenEnabled: false, exitFullscreen: vi.fn(), webkitExitFullscreen: vi.fn(),
    }));
    expect(api.request).toBeNull();
    expect(requestFullscreen).not.toHaveBeenCalled();
    expect(webkitRequestFullscreen).not.toHaveBeenCalled();
    expect(webkitEnterFullscreen).not.toHaveBeenCalled();
  });
  it('keeps exit available if entry permission changes while already fullscreen', async () => {
    const exitFullscreen = vi.fn(async () => {});
    const api = nativeFullscreen(documentOf({ requestFullscreen: vi.fn() }, { fullscreenEnabled: false, fullscreenElement: {}, exitFullscreen }));
    expect(api.active).toBe(true); expect(api.request).toBeNull();
    await api.exit!(); expect(exitFullscreen).toHaveBeenCalledOnce();
  });
  it('does not advertise native mode without a matching whole-document exit method', () => {
    expect(nativeFullscreen(documentOf({ requestFullscreen: vi.fn() })).request).toBeNull();
    expect(nativeFullscreen(documentOf({ webkitRequestFullscreen: vi.fn() })).request).toBeNull();
  });
});
