import { Alert, ActionIcon, Button, Group, Modal, Stack, Text } from '@mantine/core';
import { useEffect, useRef, useState } from 'react';
import type { DiagnosticCaptureKind, DiagnosticCaptureReceipt, DiagnosticCaptureStatus } from '../../shared/collection';
import { CameraIcon } from './AppIcons';
import { errorText, jsonOptions, settingsRequest } from './dartbrain/settingsApi';

export function DartDiagnosticCapture({ turn }: { turn: string }) {
  const [opened, setOpened] = useState(false);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState<DiagnosticCaptureReceipt>();
  const [progress, setProgress] = useState<DiagnosticCaptureStatus>();
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  function close() {
    request.current?.abort();
    request.current = null;
    setBusy(false);
    setOpened(false);
    setError('');
    setReceipt(undefined);
    setProgress(undefined);
  }

  async function capture(kind: DiagnosticCaptureKind) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    const timeout = setTimeout(() => controller.abort('timeout'), 55_000);
    try {
      const { data } = await settingsRequest<DiagnosticCaptureReceipt>('/training/capture', {
        ...jsonOptions('POST', { kind, turn }), signal: controller.signal,
      });
      if (request.current !== controller) return;
      setReceipt(data);
      for (;;) {
        const status = await settingsRequest<DiagnosticCaptureStatus>('/training/capture/' + encodeURIComponent(data.throwId), { signal: controller.signal });
        if (request.current !== controller) return;
        setProgress(status.data);
        if (!status.data.pending.length) break;
        await new Promise(resolve => setTimeout(resolve, 750));
      }
    } catch (failure) {
      if (request.current === controller) {
        setError(controller.signal.reason === 'timeout' ? 'Die Kameraaufnahme konnte nicht vollständig bestätigt werden.' : errorText(failure));
      }
    } finally {
      clearTimeout(timeout);
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  return <>
    <ActionIcon size={28} variant="default" aria-label="Wurfdiagnose sichern" title="Wurfdiagnose sichern"
      onClick={() => setOpened(true)}><CameraIcon size={16} /></ActionIcon>
    <Modal opened={opened} onClose={close} title="Wurfdiagnose sichern" closeButtonProps={{ 'aria-label': 'Schließen' }} centered>
      <Stack gap="sm">
        <Text size="sm">Lass die Darts für das Foto stecken. DartBrain sichert je ein Bild von den aktiven Kameras mit Medienfreigabe. Die Bilder bleiben lokal und sind unter Kameras → Bildsammlung &amp; Modelltraining → Wurfdiagnose zu finden.</Text>
        {error && <Alert color="red" role="alert">{error}</Alert>}
        {!receipt && <Group gap="xs">
          <Button size="sm" disabled={busy} onClick={() => void capture('missed')}>Übersehenen Wurf sichern</Button>
          <Button size="sm" variant="default" disabled={busy} onClick={() => void capture('duplicate')}>Doppelerkennung sichern</Button>
        </Group>}
        {busy && !receipt && <Text role="status" size="sm">Kamerabilder werden angefordert …</Text>}
        {receipt && <Stack gap={4} role="status" aria-live="polite">
          <Text size="sm" fw={700}>{progress?.saved.length ?? 0} / {receipt.requested.length} Kamerabilder gespeichert</Text>
          {receipt.requested.map(camera => <Text key={camera} size="sm">{camera} · {progress?.saved.includes(camera)
            ? 'Gespeichert' : busy && (!progress || progress.pending.includes(camera)) ? 'Wird aufgenommen' : 'Kein Bild bestätigt'}</Text>)}
        </Stack>}
      </Stack>
    </Modal>
  </>;
}
