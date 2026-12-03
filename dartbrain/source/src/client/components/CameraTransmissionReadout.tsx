import { useEffect, useState, useSyncExternalStore } from 'react';
import { Text } from '@mantine/core';
import { cameraTransmissionText, type CameraTransmissionSample } from '../../shared/cameraTransmission';
import type { CameraTransmission } from '../media/cameraTransmission';

function Sample({ sample }: { sample?: CameraTransmissionSample }) {
  const [fresh, setFresh] = useState(Boolean(sample));
  useEffect(() => {
    // Freshness follows this device's receipt clock. Phone clocks can differ from the iPad.
    setFresh(Boolean(sample));
    const timer = setTimeout(() => setFresh(false), 6000);
    return () => clearTimeout(timer);
  }, [sample?.sampledAt]);
  return <Text size="xs" c="dimmed" role="status" data-testid="camera-transmission"
    data-sampled-at={sample?.sampledAt} data-mode={fresh ? sample?.mode : 'unavailable'}
    title="Vom Kameragerät gemessene Bilddaten bzw. WebRTC-RTP-Nutzdaten. Drei-Sekunden-Fenster; ohne IP-/TLS-Overhead. Bei mehreren Empfängern zählen die gesendeten Bytes je Empfänger, Video-FPS je Bild nur einmal.">
    {!sample ? 'Übertragungswerte werden geladen …' : !fresh ? 'Übertragungswerte nicht aktuell' : cameraTransmissionText(sample)}
  </Text>;
}

export function CameraTransmissionReadout({ source, sample }: { source?: CameraTransmission; sample?: CameraTransmissionSample }) {
  return source ? <LiveSample source={source} /> : <Sample sample={sample} />;
}
function LiveSample({ source }: { source: CameraTransmission }) {
  const sample = useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot);
  return <Sample sample={sample} />;
}
