import { Paper } from '@mantine/core';
import { useEffect, useRef } from 'react';
import { GAME_GUIDE_URL } from '../lib/links';
import { PageHeader } from './PageHeader';
import './gameGuidePage.css';

const themeProperties = [
  '--mantine-color-text',
  '--dartbrain-app-bg',
  '--dartbrain-surface',
  '--dartbrain-surface-header',
  '--dartbrain-border',
  '--dartbrain-tone-muted-fg',
  '--dartbrain-tone-accent-bg',
  '--dartbrain-tone-accent-fg',
  '--dartbrain-accent',
  '--dartbrain-link',
];

function syncGuideTheme(frame: HTMLIFrameElement) {
  const guide = frame.contentDocument?.documentElement;
  if (!guide) return;
  const app = document.documentElement;
  const style = getComputedStyle(app);
  for (const property of themeProperties) {
    guide.style.setProperty(property, style.getPropertyValue(property));
  }
  guide.style.setProperty('--guide-color-scheme', app.dataset.mantineColorScheme === 'dark' ? 'dark' : 'light');
  guide.dataset.embedded = '';
}

function prepareGuide(frame: HTMLIFrameElement) {
  syncGuideTheme(frame);
  frame.contentDocument?.addEventListener('click', event => {
    const link = (event.target as Element | null)?.closest<HTMLAnchorElement>('a[href^="#"]');
    if (!link?.hash || event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    // Keep guide chapters out of the app's Back navigation while retaining native fragment scrolling.
    frame.contentWindow?.location.replace(link.href);
  });
}

export function GameGuidePage({ onBack }: { onBack: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const observer = new MutationObserver(() => {
      if (frame.current) syncGuideTheme(frame.current);
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-light-theme', 'data-mantine-color-scheme'],
    });
    return () => observer.disconnect();
  }, []);

  return <section className="app-page game-guide-page" aria-label="Spielanleitung" data-testid="dartbrain-guide-page">
    <PageHeader title="Spielanleitung" backLabel="Zurück" onBack={onBack} />
    <Paper withBorder radius="lg" className="game-guide-page__document">
      <iframe ref={frame} src={GAME_GUIDE_URL} title="Spielanleitung"
        onLoad={event => prepareGuide(event.currentTarget)} />
    </Paper>
  </section>;
}
