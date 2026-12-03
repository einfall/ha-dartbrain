import type { ReactNode } from 'react';
import { Button, Group, Modal, Stack, Switch, Tabs, Text } from '@mantine/core';

export interface CameraMenuTab { id: string; label: string }
export function CamerasMenu({ tabs, selected, onSelect, onClose, media, onMediaChange, connected, pairing, onPair, children, management }: {
  tabs: CameraMenuTab[]; selected: string; onSelect: (id: string) => void; onClose: () => void;
  media: boolean | null; onMediaChange: (enabled: boolean) => void; connected: boolean; pairing: boolean;
  onPair: () => void; children: ReactNode; management?: ReactNode;
}) {
  return <Modal opened centered title="Kameras" aria-label="Kameras" size="xl" onClose={onClose}
    closeButtonProps={{ 'aria-label': 'Kameras schließen' }}>
    <Stack>
      <Switch aria-label="Kamerabilder im Spiel teilen" label="Kamerabilder im Spiel teilen" checked={media === true} disabled={media === null}
        onChange={event => onMediaChange(event.currentTarget.checked)}
        description="Gilt für alle gekoppelten Geräte: Trefferfotos und freigegebenes Livebild mit Mitspielern teilen. Deine private Vorschau, Zoom und Kalibrierung funktionieren auch ohne Freigabe." />
      <Group justify="space-between"><Text size="sm">Kamera und Einstellungen je Gerät</Text>
        <Button size="xs" disabled={!connected || pairing} onClick={onPair}>Gerät verbinden</Button></Group>
      {tabs.length ? <Tabs value={selected} onChange={value => value && onSelect(value)} keepMounted={false}>
        <Tabs.List aria-label="Kamerageräte" style={{flexWrap:'nowrap',overflowX:'auto'}}>
          {tabs.map(tab => <Tabs.Tab key={tab.id} value={tab.id} style={{flexShrink:0}}>{tab.label}</Tabs.Tab>)}
        </Tabs.List>
        <Tabs.Panel value={selected} pt="md"><Stack>{children}{management}</Stack></Tabs.Panel>
      </Tabs> : <Text size="sm">Noch kein Kameragerät verbunden. Verbinde zuerst ein Gerät.</Text>}
    </Stack>
  </Modal>;
}
