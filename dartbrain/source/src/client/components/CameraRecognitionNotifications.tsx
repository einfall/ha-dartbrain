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
    <AppNotification title={device.label} color="yellow" message={enabled && !manual && device.online && device.cameraActive && device.recognitionUncertain
      ? 'Wurf unsicher – bitte prüfen. Der zusätzliche Treffer wurde nicht automatisch gewertet. Vergleiche die Dart-Einträge mit der Scheibe und ergänze oder korrigiere sie bei Bedarf.' : null} />
    <AppNotification title={device.label} color="green" role="status" message={enabled && recovered
      ? manual ? 'Kamera wieder verbunden. Du kannst die Kamera-Wertung nach dieser Aufnahme fortsetzen.'
        : 'Kamera wieder verbunden – Wurferkennung aktiv.' : null} />
  </>;
}
