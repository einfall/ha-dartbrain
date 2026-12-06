import { Alert, Button, FileButton, Group, Stack, Text } from '@mantine/core';
import { useEffect, useRef, useState } from 'react';
import {
  getInstanceAlternativeModels, getLocalAlternativeModels, importLocalAlternativeModel, localAlternativeModelLabels,
  removeLocalAlternativeModel,
  type LocalAlternativeModelKey,
} from '../../vision/localAlternativeModels';

const choices = Object.keys(localAlternativeModelLabels) as LocalAlternativeModelKey[];
const filenames: Record<LocalAlternativeModelKey, string> = {
  dart_sense: 'dart-sense.onnx',
  deepdarts_d2: 'deepdarts_d2.tflite',
  deepdarts_d1: 'deepdarts_d1.tflite',
};

export function LocalAlternativeModelFiles({ expanded = false, onChange }: { expanded?: boolean; onChange?: () => void }) {
  const [present, setPresent] = useState<LocalAlternativeModelKey[]>();
  const [instanceModels, setInstanceModels] = useState<LocalAlternativeModelKey[]>();
  const [busy, setBusy] = useState<LocalAlternativeModelKey>();
  const [error, setError] = useState('');

  function failure(error: unknown) {
    setError(error instanceof Error ? error.message : 'Die lokale Modelldatei konnte nicht verarbeitet werden.');
  }
  useEffect(() => {
    let active = true;
    void getLocalAlternativeModels().then(keys => { if (active) setPresent(keys); }, reason => { if (active) failure(reason); });
    void getInstanceAlternativeModels().catch(() => []).then(keys => { if (active) setInstanceModels(keys); });
    return () => { active = false; };
  }, []);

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

  const fields = <Stack gap="sm" mt={expanded ? undefined : 'xs'}>
    <Text size="sm">Modelle dieser DartBrain-Instanz sind im Kameramenü direkt auswählbar. Eigene Dateien bleiben in diesem Browser und haben Vorrang. Für Dart Sense brauchst du den ONNX-Export aus <code>weights.pt</code>.</Text>
    {(!instanceModels || (!present && !error)) && <Text role="status" size="sm">Verfügbare Modelle werden geprüft …</Text>}
    {choices.map(key => <ModelFile key={key} model={key} imported={present?.includes(key)}
      provided={instanceModels?.includes(key)}
      pending={busy === key} disabled={Boolean(busy) || !present} onChange={file => void change(key, file)} />)}
    {error && <Alert role="alert" color="red">{error}</Alert>}
  </Stack>;

  return expanded ? fields : <details><summary>Lokale Modelle hinzufügen</summary>{fields}</details>;
}

function ModelFile({ model, imported, provided, pending, disabled, onChange }: {
  model: LocalAlternativeModelKey; imported?: boolean; provided?: boolean; pending: boolean; disabled: boolean;
  onChange: (file: File | null) => void;
}) {
  const reset = useRef<() => void>(null);
  const label = localAlternativeModelLabels[model];
  return <Group justify="space-between" gap="xs">
    <div>
      <Text size="sm" fw={600}>{label}</Text>
      <Text c="dimmed" size="xs" role="status">{pending ? (imported ? 'Wird entfernt …' : 'Datei wird geprüft …')
        : imported ? 'Eigene Datei in diesem Browser' : provided ? 'Von dieser DartBrain-Instanz bereitgestellt' : filenames[model]}</Text>
    </div>
    {imported ? <Button size="sm" variant="subtle" disabled={disabled} onClick={() => onChange(null)}
      aria-label={`${label} entfernen`}>Entfernen</Button>
      : <FileButton resetRef={reset} accept={model === 'dart_sense' ? '.onnx' : '.tflite'} onChange={file => {
        if (file) onChange(file);
        reset.current?.();
      }}>
        {props => <Button {...props} size="sm" variant="default" loading={pending} disabled={disabled}
          aria-label={`${label} importieren`}>{provided ? 'Eigene Datei wählen' : 'Datei wählen'}</Button>}
      </FileButton>}
  </Group>;
}
