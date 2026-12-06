import { Button, FileButton, Group, Stack, Text } from '@mantine/core';
import { useEffect, useState } from 'react';
import {
  getLocalAlternativeModels, importLocalAlternativeModel, localAlternativeModelLabels, removeLocalAlternativeModel,
  type LocalAlternativeModelKey,
} from '../../vision/localAlternativeModels';

const choices = Object.keys(localAlternativeModelLabels) as LocalAlternativeModelKey[];

export function LocalAlternativeModelFiles({ onChange }: { onChange?: () => void }) {
  const [present, setPresent] = useState<LocalAlternativeModelKey[]>([]);
  const [busy, setBusy] = useState<LocalAlternativeModelKey>();
  const [error, setError] = useState('');

  function failure(error: unknown) {
    setError(error instanceof Error ? error.message : 'Die lokale Modelldatei konnte nicht verarbeitet werden.');
  }
  useEffect(() => { void getLocalAlternativeModels().then(setPresent, failure); }, []);

  async function change(key: LocalAlternativeModelKey, file: File | null) {
    setError('');
    setBusy(key);
    try {
      if (file) await importLocalAlternativeModel(key, file);
      else await removeLocalAlternativeModel(key);
      setPresent(await getLocalAlternativeModels());
      onChange?.();
    } catch (error) { failure(error); }
    finally { setBusy(undefined); }
  }

  return <details>
    <summary>Lokale Modelle hinzufügen</summary>
    <Stack gap="xs" mt="xs">
      <Text size="sm">Importierte Gewichte bleiben in diesem Browser. Dart Sense benötigt den lokalen ONNX-Export.</Text>
      {choices.map(key => <Group key={key} justify="space-between" gap="xs">
        <Text size="sm">{localAlternativeModelLabels[key]}</Text>
        {present.includes(key) ? <Button size="compact-sm" variant="subtle" disabled={Boolean(busy)}
          onClick={() => void change(key, null)} aria-label={`${localAlternativeModelLabels[key]} entfernen`}>Entfernen</Button>
          : <FileButton accept={key === 'dart_sense' ? '.onnx' : '.tflite'}
            onChange={file => { if (file) void change(key, file); }}>
            {props => <Button {...props} size="compact-sm" variant="default" loading={busy === key} disabled={Boolean(busy)}
              aria-label={`${localAlternativeModelLabels[key]} importieren`}>Datei wählen</Button>}
          </FileButton>}
      </Group>)}
      {error && <Text role="alert" size="sm" c="red">{error}</Text>}
    </Stack>
  </details>;
}
