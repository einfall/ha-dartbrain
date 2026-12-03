import { NativeSelect, NumberInput, Stack } from '@mantine/core';
import { DEFAULT_BOARD_THRESHOLD, DEFAULT_TIP_THRESHOLD } from '../../shared/vision/constants';
import { normalizeConfirmationFrames } from '../../shared/vision/recognitionSettings';

interface Props {
  boardThreshold: number;
  tipThreshold: number;
  confirmationFrames?: number;
  disabled?: boolean;
  onThresholds: (patch: { board?: number; tip?: number }) => void;
  onConfirmationFrames: (frames: number) => void;
}

/** Storage and wire values stay 0..1; people change percentages, with the same controls on every device. */
export function RecognitionSettings({ boardThreshold, tipThreshold, confirmationFrames, disabled,
  onThresholds, onConfirmationFrames }: Props) {
  const percent = (value: number, fallback: number) => Math.round((Number.isFinite(value) ? value : fallback) * 100);
  return <Stack gap="sm">
    <NumberInput label="Spitzenerkennung – Mindestkonfidenz (%)" min={0} max={100} step={1} allowDecimal={false} suffix=" %"
      description="Standard: 80 %. Niedrigere Werte erkennen eher schwache Spitzen, können aber zusätzliche Fehlzählungen erzeugen."
      value={percent(tipThreshold, DEFAULT_TIP_THRESHOLD)} disabled={disabled}
      onChange={value => typeof value === 'number' && value >= 0 && value <= 100 && onThresholds({ tip: value / 100 })} />
    <NativeSelect label="Bestätigungsbilder" value={String(normalizeConfirmationFrames(confirmationFrames))} disabled={disabled}
      description="Gilt für neue Treffer. Leere Scheibe und regelmäßige Kontrollbilder brauchen aus Sicherheitsgründen weiterhin mindestens zwei passende Bilder."
      data={[{ value: '1', label: '1 Bild – schnell, wie bisher nach Bewegung' },
        { value: '2', label: '2 Bilder – empfohlen' }, { value: '3', label: '3 Bilder – zusätzliche Bestätigung' }]}
      onChange={event => onConfirmationFrames(Number(event.currentTarget.value))} />
    <NumberInput label="Scheibenerkennung – Mindestkonfidenz (%)" min={0} max={100} step={1} allowDecimal={false} suffix=" %"
      description="Sicherheit der erkannten Scheibenmarkierungen; unabhängig von den Dartspitzen."
      value={percent(boardThreshold, DEFAULT_BOARD_THRESHOLD)} disabled={disabled}
      onChange={value => typeof value === 'number' && value >= 0 && value <= 100 && onThresholds({ board: value / 100 })} />
  </Stack>;
}
