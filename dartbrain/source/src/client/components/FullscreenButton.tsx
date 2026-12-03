import { useCallback, useEffect, useRef, useState } from 'react';
import { ActionIcon, Button, List, Modal, Stack, Text } from '@mantine/core';
import { isStandaloneWebApp, nativeFullscreen } from '../lib/fullscreen';

const FALLBACK_DESCRIPTION = 'Browserleisten können sichtbar bleiben.';

// An installed parent such as Home Assistant can still contain a smaller DartBrain frame.
const isStandaloneGame = () => window.top === window && isStandaloneWebApp(window);

export function FullscreenButton() {
  const [full, setFull] = useState(false);
  const [inline, setInline] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const mounted = useRef(false);
  const pendingEnter = useRef(false);
  const operation = useRef(0);
  const native = nativeFullscreen(document);
  const standalone = isStandaloneGame();
  const showFallback = useCallback(() => {
    setInline(true);
    setHelpOpen(!isStandaloneGame());
  }, []);

  useEffect(() => {
    mounted.current = true;
    const sync = () => {
      const active = nativeFullscreen(document).active;
      setFull(active);
      if (active) { setInline(false); setHelpOpen(false); }
      pendingEnter.current = false;
    };
    const failed = () => {
      if (pendingEnter.current && !nativeFullscreen(document).active) showFallback();
      pendingEnter.current = false;
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setInline(false); setHelpOpen(false); }
    };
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
  }, [showFallback]);

  useEffect(() => {
    if (inline) document.documentElement.dataset.dartbrainFullscreen = 'inline';
    else delete document.documentElement.dataset.dartbrainFullscreen;
    return () => { delete document.documentElement.dataset.dartbrainFullscreen; };
  }, [inline]);

  const toggle = () => {
    const current = ++operation.current;
    if (inline) { pendingEnter.current = false; setInline(false); setHelpOpen(false); return; }
    const api = nativeFullscreen(document);
    // Installed web apps already fill their window without Safari's native exit overlay.
    // An existing native session still needs its normal exit path, even in a web app.
    if (!api.active && isStandaloneGame()) { setInline(true); setHelpOpen(false); return; }
    if (!api.active && !api.request) { showFallback(); return; }
    const entering = !api.active;
    pendingEnter.current = entering;
    const failed = () => {
      if (!mounted.current || operation.current !== current) return;
      pendingEnter.current = false;
      // A refused exit leaves native fullscreen active and the same icon can retry it.
      if (entering && !nativeFullscreen(document).active) showFallback();
    };
    try {
      const action = api.active ? api.exit?.() : api.request?.();
      if (action) void Promise.resolve(action).then(() => {
        if (!mounted.current || operation.current !== current) return;
        pendingEnter.current = false;
        const active = nativeFullscreen(document).active;
        setFull(active);
        if (active) { setInline(false); setHelpOpen(false); }
        else if (entering) showFallback();
      }, failed);
    } catch { failed(); }
  };

  const label = full ? 'Leave full screen' : inline ? 'Spielansicht verkleinern'
    : native.request && !standalone ? 'Full screen' : 'Spielansicht vergrößern';
  return (
    <>
    <ActionIcon
      variant="default"
      size="lg"
      onClick={toggle}
      title={inline || !native.request && !full ? `${label} · ${FALLBACK_DESCRIPTION}` : label}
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
    <Modal opened={helpOpen} onClose={() => setHelpOpen(false)} title="Ohne Safari-Adressleiste" centered>
      <Stack gap="md">
        <Text size="sm">
          Natives Vollbild ist hier nicht verfügbar oder wurde vom Browser nicht erlaubt.
          Die vergrößerte Spielansicht füllt das Browserfenster; Browserleisten kann sie nicht ausblenden.
        </Text>
        <Text size="sm">
          Auf iPhone und iPad kannst du DartBrain stattdessen als Web-App vom Home-Bildschirm öffnen:
        </Text>
        <List type="ordered" size="sm" spacing="xs">
          <List.Item>Öffne den direkten DartBrain-Link in Safari. Wenn DartBrain in Home Assistant eingebettet ist, öffne zuerst den Direktlink außerhalb dieser Ansicht.</List.Item>
          <List.Item>Tippe auf „Teilen“ und „Zu Home-Bildschirm hinzufügen“.</List.Item>
          <List.Item>Aktiviere „Als Web-App öffnen“, falls diese Option angezeigt wird, und tippe auf „Hinzufügen“.</List.Item>
          <List.Item>Starte DartBrain anschließend über das neue Symbol auf deinem Home-Bildschirm.</List.Item>
        </List>
<Text size="sm" c="dimmed">So öffnet sich die Web-App ohne Safari-Adressleiste. Dort verwendet DartBrain seine Spielansicht ohne zusätzlichen nativen Vollbildmodus und dessen Safari-X. Im nativen Safari-Vollbild gehört das X zum Browser und lässt sich durch DartBrain nicht ausblenden. Die Systemstatusleiste kann weiterhin sichtbar sein.</Text>
        <Button onClick={() => setHelpOpen(false)}>Spielansicht verwenden</Button>
      </Stack>
    </Modal>
    </>
  );
}
