import type { ReactNode } from 'react';
import { CollectionModal as Modal } from './dartbrain/CollectionModal';
import { Button, Group, Stack, Switch, Tabs, Text } from '@mantine/core';

export const COLLECTION_CAMERA_TAB = 'collection';

export interface CameraMenuTab { id: string; label: string }
export function CamerasMenu({ tabs, selected, onSelect, onClose, media, onMediaChange, connected, pairing, onPair, children, management, collection, preflight = false }: {
  tabs: CameraMenuTab[]; selected: string; onSelect: (id: string) => void; onClose: () => void;
  media: boolean | null; onMediaChange: (enabled: boolean) => void; connected: boolean; pairing: boolean;
  onPair: () => void; children: ReactNode; management?: ReactNode; collection: ReactNode; preflight?: boolean;
}) {
  const title = preflight ? 'Kamera-Check' : 'Kameras';
  return <Modal stackId="camera-menu" opened centered title={title} aria-label={title} size="xl" onClose={onClose}
    closeButtonProps={{ 'aria-label': `${title} schließen` }}>
    <Stack>
      {preflight ? <Text size="sm">Prüfe die Kamera vor dem ersten Wurf. Du kannst jederzeit ohne Kamera spielen.</Text>
        : <Switch aria-label="Kamerabilder im Spiel teilen" label="Kamerabilder im Spiel teilen" checked={media === true} disabled={media === null}
        onChange={event => onMediaChange(event.currentTarget.checked)}
        description="Gilt für alle gekoppelten Geräte: Trefferfotos und freigegebenes Livebild mit Mitspielern teilen. Deine private Vorschau, Zoom und Kalibrierung funktionieren auch ohne Freigabe." />}
      <Group justify="space-between"><Text size="sm">Kamera und Einstellungen je Gerät</Text>
        <Button size="xs" disabled={!connected || pairing} onClick={onPair}>Gerät verbinden</Button></Group>
      <Tabs value={selected} onChange={value => value && onSelect(value)} keepMounted={false}>
        <Tabs.List aria-label="Kamerageräte" style={{flexWrap:'nowrap',overflowX:'auto'}}>
          {tabs.map(tab => <Tabs.Tab key={tab.id} value={tab.id} style={{flexShrink:0}}>{tab.label}</Tabs.Tab>)}
          {!preflight && <Tabs.Tab value={COLLECTION_CAMERA_TAB} style={{flexShrink:0}}>Bildsammlung &amp; Modelltraining</Tabs.Tab>}
        </Tabs.List>
        <Tabs.Panel value={selected} pt="md"><Stack>{selected===COLLECTION_CAMERA_TAB?collection:<>{children}{management}</>}</Stack></Tabs.Panel>
      </Tabs>
      {preflight && <Button variant="default" onClick={onClose}>Zur Spielvorbereitung</Button>}
    </Stack>
  </Modal>;
}
