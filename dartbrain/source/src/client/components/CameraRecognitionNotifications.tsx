import { Stack, Text } from '@mantine/core';
import type { RecognitionUncertainty } from '../../shared/vision/types';
import { useEffect, useRef, useState } from 'react';
import type { DeviceView } from '../hooks/useScoringDevices';
import { AppNotification } from './AppNotifications';

/** Private owner notifications, independent of which camera the board happens to display. */
interface RecognitionActions {
  manual?: boolean;
  onManual?: () => void;
}

export function CameraRecognitionNotifications({ devices, enabled, manual, onManual }: { devices: DeviceView[]; enabled: boolean } & RecognitionActions) {
  return <>{devices.filter(device => device.active).map(device =>
    <DeviceRecognitionNotice key={device.deviceId} device={device} enabled={enabled} manual={manual} onManual={onManual} />)}</>;
}

function DeviceRecognitionNotice({ device, enabled, manual, onManual }: { device: DeviceView; enabled: boolean } & RecognitionActions) {
  const unavailable = enabled && !device.poweredOff && !device.cameraPending && !device.online;
  const failed = enabled && device.online && Boolean(device.cameraError);
  const hadFailure = useRef(false);
  const [recovered, setRecovered] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    if (unavailable || failed) { hadFailure.current = true; setRecovered(false); return; }
    if (!device.online || !device.cameraActive || !hadFailure.current) return;
    hadFailure.current = false;
    setRecovered(true);
    const timer = setTimeout(() => setRecovered(false), 5000);
    return () => clearTimeout(timer);
  }, [enabled, unavailable, failed, device.online, device.cameraActive]);
  return <>
    <AppNotification title={device.label} message={manual ? null : unavailable
      ? 'Kameraverbindung unterbrochen. Prüfe Gerät und Verbindung oder gib die Punkte manuell ein.'
      : failed ? device.cameraError : null} actionLabel={onManual ? 'Manuell werten' : undefined} onAction={onManual} />
    <AppNotification title={device.label} color="green" role="status" message={enabled && recovered
      ? manual ? 'Kamera wieder verbunden. Du kannst die Kamera-Wertung nach dieser Aufnahme fortsetzen.'
        : 'Kamera wieder verbunden – Wurferkennung aktiv.' : null} />
  </>;
}

const percent = new Intl.NumberFormat('de-DE', { style: 'percent', maximumFractionDigits: 1 });
export const formatRecognitionConfidence = (confidence: number) => percent.format(confidence);

export function recognitionWarningText(info: RecognitionUncertainty) {
  return `Wurf unsicher – bitte prüfen. ${recognitionExplanation(info)}`;
}

function recognitionExplanation(info: RecognitionUncertainty) {
  const values = `Spitze: ${formatRecognitionConfidence(info.confidence)} · Mindestwert: ${formatRecognitionConfidence(info.threshold)}`;
  if (info.reason === 'field-conflict') return `${values}. Die Bilder zeigen unterschiedliche Felder.`;
  return info.reason === 'ambiguous' ? `${values}. Zuordnung zu einem Dart unklar.` : `${values}. Unter dem Mindestwert.`;
}

export function BoardRecognitionNotices({ warnings }: {
  warnings: { deviceId: string; label: string; recognition?: RecognitionUncertainty }[];
}) {
  if (!warnings.length) return null;
  return <Stack gap={4}>
    {warnings.map(device => {
      const title = 'Wurf unsicher – bitte prüfen.';
      const message = device.label + ' · ' + (device.recognition ? recognitionExplanation(device.recognition)
        : 'Bitte Dart-Einträge mit der Scheibe vergleichen.');
      return <div key={device.deviceId} role="alert" className="match-board__recognition-warning">
        <Text size="xs" fw={700}>{title}</Text>
        <Text size="xs">{message}</Text>
        <AppNotification title={title} message={message} historyOnly />
      </div>;
    })}
  </Stack>;
}
