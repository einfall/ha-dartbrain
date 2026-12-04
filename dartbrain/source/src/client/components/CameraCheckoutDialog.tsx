import { Button, Group, Modal, Stack, Text } from '@mantine/core';
import type { PendingCheckout } from '../../shared/types';

export function CameraCheckoutDialog({ checkout, connected, onReview, onConfirm }: {
  checkout: PendingCheckout;
  connected: boolean;
  onReview: () => void;
  onConfirm: () => void;
}) {
  return <Modal opened centered title="Kamera-Checkout prüfen" onClose={onReview}
    closeOnClickOutside={false} closeButtonProps={{ 'aria-label': 'Zur Wurfkorrektur' }}>
    <Stack>
      <Text>Die Kamera hat ein Finish erkannt. Prüfe die Wurfwerte vor der Rundenübersicht.</Text>
      <Group gap="xs" aria-label="Gewertete Darts">
        {checkout.visit.darts.map((dart, index) =>
          <Text key={dart.id ?? index} fw={700}>Dart {index + 1} · {dart.score.label}</Text>)}
      </Group>
      <Group justify="flex-end">
        <Button variant="default" size="md" data-autofocus onClick={onReview}>Würfe korrigieren</Button>
        <Button size="md" disabled={!connected} onClick={onConfirm}>Checkout bestätigen</Button>
      </Group>
    </Stack>
  </Modal>;
}
