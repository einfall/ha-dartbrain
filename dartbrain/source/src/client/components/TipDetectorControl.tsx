import { NativeSelect, Stack, Text } from '@mantine/core';
import { TIP_DETECTORS, validTipDetector, type TipDetectorKey, type TipDetectorState } from '../../shared/vision/detectorSettings';

const messages: Record<TipDetectorState['status'], string> = {
  ready: '',
  loading: 'dartscribe wird lokal geladen.',
  'waiting-for-clear': 'Die Auswahl wird nach zwei frischen Bildern einer leeren Scheibe aktiv.',
  recovering: 'dartscribe ist ausgefallen. DartBrain übernimmt, sobald die Scheibe leer erkannt wurde.',
  fallback: 'dartscribe konnte nicht verwendet werden. DartBrain wertet weiter.',
};

export function TipDetectorControl({ value, state, model, disabled, onChange }: {
  value: TipDetectorKey; state: TipDetectorState; model: string; disabled?: boolean; onChange: (value: TipDetectorKey) => void;
}) {
  const active = state.active === 'dartbrain' ? `DartBrain ${model === 's_1280' ? '1280' : '960'}` : 'dartscribe · ONNX';
  return <Stack gap={4}>
    <NativeSelect label="Spitzendetektor dieser Kamera" value={value} disabled={disabled}
      data={TIP_DETECTORS.map(item => ({ ...item }))} onChange={event => {
        const key = event.currentTarget.value;
        if (validTipDetector(key)) onChange(key);
      }} />
    <Text size="sm" c="dimmed" role="status">Aktiv: {active}{messages[state.status] && ` · ${messages[state.status]}`}</Text>
    {value === 'dartscribe' && <Text size="xs" c="dimmed">Im Spiel bestätigt DartBrain die ONNX-Spitzen. Der Modellvergleich wertet beide Detektoren unabhängig aus.</Text>}
  </Stack>;
}
