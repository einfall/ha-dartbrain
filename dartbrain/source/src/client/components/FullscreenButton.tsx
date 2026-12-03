import { useEffect, useRef, useState } from 'react';
import { ActionIcon } from '@mantine/core';
import { nativeFullscreen } from '../lib/fullscreen';

const FALLBACK_DESCRIPTION = 'Bildschirmfüllende Spielansicht · Natives Vollbild ist hier nicht verfügbar. Browserleisten können sichtbar bleiben.';

export function FullscreenButton() {
  const [full, setFull] = useState(false);
  const [inline, setInline] = useState(false);
  const mounted = useRef(false);
  const pendingEnter = useRef(false);
  const operation = useRef(0);
  const native = nativeFullscreen(document);

  useEffect(() => {
    mounted.current = true;
    const sync = () => {
      const active = nativeFullscreen(document).active;
      setFull(active);
      if (active) setInline(false);
      pendingEnter.current = false;
    };
    const failed = () => {
      if (pendingEnter.current && !nativeFullscreen(document).active) setInline(true);
      pendingEnter.current = false;
    };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setInline(false); };
    sync();
    for (const name of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(name, sync);
    for (const name of ['fullscreenerror', 'webkitfullscreenerror']) document.addEventListener(name, failed);
    document.addEventListener('keydown', escape);
    return () => {
      mounted.current = false;
      ++operation.current;
      for (const name of ['fullscreenchange', 'webkitfullscreenchange']) document.removeEventListener(name, sync);
      for (const name of ['fullscreenerror', 'webkitfullscreenerror']) document.removeEventListener(name, failed);
      document.removeEventListener('keydown', escape);
    };
  }, []);

  useEffect(() => {
    if (inline) document.documentElement.dataset.dartbrainFullscreen = 'inline';
    else delete document.documentElement.dataset.dartbrainFullscreen;
    return () => { delete document.documentElement.dataset.dartbrainFullscreen; };
  }, [inline]);

  const toggle = () => {
    const current = ++operation.current;
    if (inline) { pendingEnter.current = false; setInline(false); return; }
    const api = nativeFullscreen(document);
    if (!api.active && !api.request) { setInline(true); return; }
    const entering = !api.active;
    pendingEnter.current = entering;
    const failed = () => {
      if (!mounted.current || operation.current !== current) return;
      pendingEnter.current = false;
      // A refused exit leaves native fullscreen active and the same icon can retry it.
      if (entering && !nativeFullscreen(document).active) setInline(true);
    };
    try {
      const action = api.active ? api.exit?.() : api.request?.();
      if (action) void Promise.resolve(action).then(() => {
        if (!mounted.current || operation.current !== current) return;
        pendingEnter.current = false;
        const active = nativeFullscreen(document).active;
        setFull(active);
        if (active) setInline(false);
      }, failed);
    } catch { failed(); }
  };

  const label = full || inline ? 'Leave full screen' : 'Full screen';
  return (
    <ActionIcon
      variant="default"
      size="lg"
      onClick={toggle}
      title={inline || !native.request && !full ? FALLBACK_DESCRIPTION : label}
      aria-label={label}
      data-testid="fullscreen"
      data-fullscreen-mode={full ? 'native' : inline ? 'inline' : 'window'}
    >
      <svg viewBox="0 0 16 16" width={20} height={20} fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden="true">
        {full || inline ? (
          <path d="M6 1v5H1M10 15v-5h5" strokeLinecap="round" strokeLinejoin="round" />
        ) : (
          <path d="M1 6V1h5M15 10v5h-5" strokeLinecap="round" strokeLinejoin="round" />
        )}
      </svg>
    </ActionIcon>
  );
}
