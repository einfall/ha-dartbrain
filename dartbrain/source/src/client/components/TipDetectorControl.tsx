import { NativeSelect, Stack, Text } from '@mantine/core';
import { isLocalAlternativeModel, tipDetectorLabels, validTipDetector, type LocalAlternativeModelKey, type TipDetectorKey, type TipDetectorState } from '../../shared/vision/detectorSettings';

const messages: Record<TipDetectorState['status'], string> = {
  ready: '',
  loading: 'Das Modell wird lokal geladen.',
  'waiting-for-clear': 'Die Auswahl wird nach zwei frischen Bildern einer leeren Scheibe aktiv.',
  recovering: 'Der Spitzendetektor ist ausgefallen. DartBrain übernimmt, sobald die Scheibe leer erkannt wurde.',
  fallback: 'Das Modell konnte nicht verwendet werden. DartBrain wertet weiter.',
};

const keys = Object.keys(tipDetectorLabels) as TipDetectorKey[];

export function TipDetectorControl({ value, state, model, localModels = [], disabled, onChange }: {
  value: TipDetectorKey; state: TipDetectorState; model: string; localModels?: LocalAlternativeModelKey[];
  disabled?: boolean; onChange: (value: TipDetectorKey) => void;
}) {
  const active = state.active === 'dartbrain' ? `DartBrain ${model === 's_1280' ? '1280' : '960'}` : tipDetectorLabels[state.active];
  const options = keys.map(key => {
    const missing = isLocalAlternativeModel(key) && !localModels.includes(key);
    const suffix = missing ? ' (Datei fehlt auf diesem Gerät)' : key !== 'dartbrain' ? ' (Experiment)' : '';
    return { value: key, label: tipDetectorLabels[key] + suffix, disabled: missing };
  });
  const fallbackMessage = value === 'dartscribe' && state.status === 'fallback'
    ? 'dartscribe konnte nicht verwendet werden. DartBrain wertet weiter.' : messages[state.status];
  return <Stack gap={4}>
    <NativeSelect label="Spitzendetektor dieser Kamera" value={value} disabled={disabled}
      data={options} onChange={event => {
        const key = event.currentTarget.value;
        if (validTipDetector(key)) onChange(key);
      }} />
    <Text size="sm" c="dimmed" role="status">Aktiv: {active}{fallbackMessage && ` · ${fallbackMessage}`}</Text>
    {value !== 'dartbrain' && <Text size="xs" c="dimmed">Das Modell verfeinert bestätigte Spitzen im selben Feld. DartBrain sichert die Wertung ab.</Text>}
  </Stack>;
}
