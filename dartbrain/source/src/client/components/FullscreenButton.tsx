import { useEffect, useState } from 'react';
import { ActionIcon } from '@mantine/core';

/** iPad browsers can hand element fullscreen to the native video player. Keep the game inline there. */
export function prefersInlineFullscreen(device: Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'>): boolean {
  return /iPad|iPhone|iPod/.test(device.userAgent) || device.platform === 'MacIntel' && device.maxTouchPoints > 1;
}

export function FullscreenButton() {
  const [full, setFull] = useState(false);
  const [inline, setInline] = useState(false);
  const [native] = useState(() => !prefersInlineFullscreen(navigator) && typeof document.documentElement.requestFullscreen === 'function');

  useEffect(() => {
    const sync = () => setFull(Boolean(document.fullscreenElement));
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setInline(false); };
    sync();
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('fullscreenchange', sync); document.removeEventListener('keydown', escape); };
  }, []);

  useEffect(() => {
    if (inline) document.documentElement.dataset.dartbrainFullscreen = 'inline';
    else delete document.documentElement.dataset.dartbrainFullscreen;
    return () => { delete document.documentElement.dataset.dartbrainFullscreen; };
  }, [inline]);

  const toggle = () => {
    if (inline) { setInline(false); return; }
    if (!native) { setInline(true); return; }
    try {
      const action = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
      void action.catch(() => setInline(true));
    } catch { setInline(true); }
  };

  const label = full || inline ? 'Leave full screen' : 'Full screen';
  return (
    <ActionIcon
      variant="default"
      size="lg"
      onClick={toggle}
      title={!native && !inline ? 'Bildschirmfüllende Spielansicht · Browserleisten können sichtbar bleiben' : label}
      aria-label={label}
      data-testid="fullscreen"
    >
      <svg
        viewBox="0 0 16 16"
        width={20}
        height={20}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        aria-hidden="true"
      >
        {full || inline ? (
          <path d="M6 1v5H1M10 15v-5h5" strokeLinecap="round" strokeLinejoin="round" />
        ) : (
          <path d="M1 6V1h5M15 10v5h-5" strokeLinecap="round" strokeLinejoin="round" />
        )}
      </svg>
    </ActionIcon>
  );
}
