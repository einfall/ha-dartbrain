import { useEffect, useSyncExternalStore } from 'react';
import { boardReceiveLabels, type BoardReceiveMetrics } from '../media/boardReceiveMetrics';
import './board-camera.css';

export function BoardCameraMetrics({ metrics }: { metrics: BoardReceiveMetrics }) {
  const sample = useSyncExternalStore(metrics.subscribe, metrics.getSnapshot, metrics.getSnapshot);
  useEffect(() => {
    const timer = setInterval(() => metrics.sample(), 1000);
    return () => clearInterval(timer);
  }, [metrics]);
  const [fps, rate] = boardReceiveLabels(sample);
  return <div className="board-camera-metrics" role="group" aria-label="Angezeigte Kamera: Bildrate und Empfang" data-testid="board-camera-metrics"
    title="Auf dieser Anzeige dargestellte Bilder und empfangene Bilddaten bzw. WebRTC-RTP-Nutzdaten, über drei Sekunden gemittelt. Die lokale Vorschau benötigt kein Netzwerk; USB-Datenrate wird nicht gemessen.">
    <span className="board-camera-metrics__pill" data-testid="board-camera-fps" aria-label="Dargestellte Bildrate">{fps}</span>
    <span className="board-camera-metrics__pill" data-testid="board-camera-rate" aria-label="Empfangene Vorschau-Datenrate">{rate}</span>
  </div>;
}
