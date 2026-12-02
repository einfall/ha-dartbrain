// The one place that knows what a scannable pairing link looks like.
//
// Both ends of the QR live here: the gaming frontend builds the url that goes into the symbol, and
// the scoring device reads the code back out of the url it was opened with. Keeping them in one
// module is the point — a query parameter renamed on one side and not the other is a QR that
// silently does nothing, and nothing else in the app would notice.

/** The query parameter carrying a pairing code. */
const CODE_PARAM = 'code';

/** Six characters, from the unambiguous alphabet `server/devices.ts` mints them out of. */
const CODE_PATTERN = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;

function scorerEntry(): string | undefined {
  const entry = typeof document === 'undefined' ? undefined
    : document.querySelector<HTMLMetaElement>('meta[name="dartbrain-scorer-entry"]')?.content;
  return entry && /^\/(?!\/)[A-Za-z0-9_/-]+$/.test(entry) ? entry : undefined;
}

/**
 * The camera-only entry on this server. Reverse proxies can supply a same-origin frontend route
 * through a meta tag so a new phone establishes its own authenticated ingress session. Without it,
 * keep an existing ingress prefix or use the native /scorer entry.
 */
export function scorerPageUrl(code?: string): string {
  const current = new URL(window.location.href);
  const entry = scorerEntry();
  if (entry) {
    const target = new URL(entry, current.origin);
    target.searchParams.set('index', 'scorer' + (code ? `?${CODE_PARAM}=${encodeURIComponent(code)}` : ''));
    return target.href;
  }
  const prefix = /^\/api\/ingress\/[^/]+(?=\/|$)/.exec(current.pathname)?.[0] ?? '';
  const target = new URL(prefix + '/scorer', current.origin);
  if (code) target.searchParams.set(CODE_PARAM, code);
  return target.href;
}

export function pairingUrl(code: string): string {
  return scorerPageUrl(code);
}

/**
 * The pairing code this page was opened with, if it was opened with a valid-looking one.
 *
 * Shape-checked here so that a mistyped or truncated link fails as "no code" — leaving the phone on
 * the ordinary pairing screen — rather than as a redemption the server refuses, which would show
 * somebody who scanned a QR an error about a code they never saw.
 *
 * Uppercased first: some scanners hand back a lowercased url, and the alphabet is upper case.
 */
export function readPairingCode(search: string = window.location.search): string | null {
  const raw = new URLSearchParams(search).get(CODE_PARAM)?.toUpperCase() ?? null;
  return raw && CODE_PATTERN.test(raw) ? raw : null;
}

/**
 * Take the code back out of the address bar, keeping everything else.
 *
 * A pairing code is single-use, so leaving it in the url means a reload — or a phone restoring its
 * tabs tomorrow morning — trying to redeem a code that is long gone, and being told it is invalid.
 * `replaceState` rather than `pushState`: the address with the code in it should not become
 * somewhere the back button can return to.
 */
export function clearPairingCode(): void {
  const url = new URL(window.location.href);
  if (!url.searchParams.has(CODE_PARAM)) return;
  // An HA-style frontend parent carries the camera's initial query in `index`. Tidying only the
  // iframe would replay that single-use code on a parent reload and forfeit the saved pairing.
  // Touch only the explicitly configured same-origin parent with the very same camera code.
  try {
    const entry = scorerEntry();
    const parent = window.parent;
    const code = readPairingCode(url.search);
    if (entry && code && parent && parent !== window) {
      const outer = new URL(parent.location.href);
      const camera = new URL(outer.searchParams.get('index') ?? '', url.origin + '/');
      if (outer.origin === url.origin && outer.pathname === entry &&
          camera.origin === url.origin && camera.pathname === '/scorer' &&
          readPairingCode(camera.search) === code) {
        camera.searchParams.delete(CODE_PARAM);
        outer.searchParams.set('index', 'scorer' + camera.search + camera.hash);
        parent.history.replaceState(parent.history.state, '', outer.pathname + outer.search + outer.hash);
      }
    }
  } catch { /* An inaccessible parent must not prevent tidying this camera's own address. */ }
  url.searchParams.delete(CODE_PARAM);
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
}
