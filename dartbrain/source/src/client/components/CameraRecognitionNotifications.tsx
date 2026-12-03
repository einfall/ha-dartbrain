import { useEffect, useRef, useState } from 'react';
import type { DeviceView } from '../hooks/useScoringDevices';
import { AppNotification } from './AppNotifications';

/** Private owner notifications, independent of which camera the board happens to display. */
export function CameraRecognitionNotifications({ devices, enabled }: { devices: DeviceView[]; enabled: boolean }) {
  return <>{devices.filter(device => device.active).map(device =>
    <DeviceRecognitionNotice key={device.deviceId} device={device} enabled={enabled} />)}</>;
}

function DeviceRecognitionNotice({ device, enabled }: { device: DeviceView; enabled: boolean }) {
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
    <AppNotification title={device.label} message={unavailable
      ? 'Kameraverbindung unterbrochen. Die Wurferkennung dieser Kamera ist pausiert. Gerät und Verbindung prüfen; nicht erfasste Würfe bitte manuell ergänzen.'
      : failed ? device.cameraError : null} />
    <AppNotification title={device.label} color="yellow" message={enabled && device.online && device.cameraActive && device.recognitionUncertain
      ? 'Wurf unsicher – bitte prüfen. Der zusätzliche Treffer wurde nicht automatisch gewertet. Vergleiche die Dart-Einträge mit der Scheibe und ergänze oder korrigiere sie bei Bedarf.' : null} />
    <AppNotification title={device.label} color="green" role="status" message={enabled && recovered
      ? 'Kamera wieder verbunden – Wurferkennung aktiv.' : null} />
  </>;
}
