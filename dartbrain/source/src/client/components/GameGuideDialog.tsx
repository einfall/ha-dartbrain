import { Modal } from '@mantine/core';
import { GAME_GUIDE_URL } from '../lib/links';

export function GameGuideDialog({ onClose }: { onClose: () => void }) {
  return <Modal opened onClose={onClose} centered size="64rem" xOffset=".75rem" yOffset=".75rem"
    title="Spielanleitung" closeButtonProps={{ 'aria-label': 'Anleitung schließen' }}
    styles={{
      content: { display: 'flex', flexDirection: 'column', height: 'min(60rem, calc(100dvh - 1.5rem))' },
      header: { flex: '0 0 auto' },
      body: { padding: 0, flex: 1, minHeight: 0 },
    }}>
    <iframe src={GAME_GUIDE_URL} title="Spielanleitung"
      style={{ display: 'block', border: 0, width: '100%', height: '100%' }} />
  </Modal>;
}
