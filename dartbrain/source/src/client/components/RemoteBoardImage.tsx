import { useEffect, useState } from 'react';
import type { CameraControlSnapshot } from '../../shared/cameraControl';

export type RemoteBoardPreview = CameraControlSnapshot['previewFrame'];
/** The selected camera stays visible while waiting; an expired still is never called live. */
export function RemoteBoardImage({ frame, label }: { frame?: RemoteBoardPreview; label?: string }) {
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    const remaining = frame ? Math.max(0, 5000 - (Date.now() - frame.capturedAt)) : 0;
    setFresh(remaining > 0);
    const timer = setTimeout(() => setFresh(false), remaining);
    return () => clearTimeout(timer);
  }, [frame]);
  return <div className="match-board__live" style={{ background: '#181818', display: 'grid', placeItems: 'center', overflow: 'hidden', color: '#fff' }}>
    {fresh && frame ? <img src={frame.image} alt={`Livebild · ${label ?? 'Kamera'}`} data-testid="remote-board-preview"
      onError={() => setFresh(false)} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
      : <span role="status">{label ?? 'Kamera'} · Warte auf Livebild …</span>}
  </div>;
}
