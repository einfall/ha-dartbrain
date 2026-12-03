import { useEffect, useRef, useState } from 'react';
import type { CameraControlSnapshot } from '../../shared/cameraControl';
import type { BoardReceiveMetrics } from '../media/boardReceiveMetrics';
import { cameraPreviewUrl } from '../lib/cameraPreviewUrl';

export type RemoteBoardPreview = CameraControlSnapshot['previewFrame'];
/** The selected camera stays visible while waiting; an expired still is never called live. */
export function RemoteBoardImage({ frame, label, metrics, imageTestId='remote-board-preview' }: { frame?: RemoteBoardPreview; label?: string; metrics?: BoardReceiveMetrics; imageTestId?: string }) {
  const [fresh, setFresh] = useState(false);
  const [image, setImage] = useState<{ url: string; receipt: number; source: string }>();
  const ref = useRef<HTMLImageElement>(null);
  const displayed = useRef<string | null>(null);
  const objectUrls = useRef(new Set<string>());
  const pendingUrls = useRef(new Set<string>());
  const release = (url: string) => {
    pendingUrls.current.delete(url);
    if (objectUrls.current.delete(url)) URL.revokeObjectURL(url);
  };
  useEffect(() => {
    // This effect runs after the new image URL reaches the DOM. A fetch cleanup may run
    // earlier, while React is still displaying the previous URL, and must not revoke it.
    for (const url of objectUrls.current) if (url !== image?.url && !pendingUrls.current.has(url)) release(url);
  }, [image?.url]);
  useEffect(() => () => { for (const url of objectUrls.current) release(url); }, []);
  useEffect(() => {
    if (!frame || Date.now() - frame.capturedAt >= 5000) { setImage(undefined); return; }
    const controller = new AbortController();
    let url: string | undefined;
    void fetch(cameraPreviewUrl(frame.image), { signal: controller.signal, cache: 'no-store' }).then(async response => {
      if (!response.ok) throw new Error('Preview unavailable');
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      // A data URI was received in its camera-control message, not downloaded by this fetch.
      // An old cached snapshot selected again must not become new network traffic.
      if (!frame.image.startsWith('data:') || frame.capturedAt >= (metrics?.startedAtEpoch ?? 0)) metrics?.receive(blob.size);
      url = URL.createObjectURL(blob);
      objectUrls.current.add(url); pendingUrls.current.add(url);
      const decoded = new Image(); decoded.src = url;
      try { await decoded.decode(); }
      catch (error) { release(url); throw error; }
      if (controller.signal.aborted) { release(url); return; }
      pendingUrls.current.delete(url);
      setImage({ url, receipt: frame.capturedAt, source: frame.image });
    }).catch(() => { if (!controller.signal.aborted) { setImage(undefined); setFresh(false); } });
    return () => {
      controller.abort();
      // A pending decode has no DOM consumer. A published URL stays owned by the image
      // until the next DOM commit (or unmount), including a newly queued React update.
      if (url && pendingUrls.current.has(url)) release(url);
    };
  }, [frame?.image, frame?.capturedAt, metrics]);
  useEffect(() => {
    const remaining = frame ? Math.max(0, 5000 - (Date.now() - frame.capturedAt)) : 0;
    setFresh(remaining > 0);
    const timer = setTimeout(() => setFresh(false), remaining);
    return () => clearTimeout(timer);
  }, [frame]);
  return <div className="match-board__live" style={{ background: '#181818', display: 'grid', placeItems: 'center', overflow: 'hidden', color: '#fff' }}>
    {fresh && frame && image ? <img ref={ref} src={image.url} data-source={image.source} alt={`Einzelbild-Vorschau · ${label ?? 'Kamera'}`} data-testid={imageTestId}
      onLoad={() => {
        if (displayed.current === image.url) return;
        displayed.current = image.url;
        if (image.receipt < (metrics?.startedAtEpoch ?? 0)) return;
        // Loading is not displaying: wait for a compositor turn with this exact decoded image.
        requestAnimationFrame(() => {
          const element = ref.current;
          if (element?.src !== image.url || !element.isConnected || document.hidden) return;
          const rect = element.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth) metrics?.present();
        });
      }}
      onError={() => setFresh(false)} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
      : <span role="status">{label ?? 'Kamera'} · Warte auf Livebild …</span>}
  </div>;
}
