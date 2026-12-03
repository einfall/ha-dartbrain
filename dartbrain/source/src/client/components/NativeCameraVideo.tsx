import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { BoardReceiveMetrics } from '../media/boardReceiveMetrics';
import { watchBoardVideo } from '../media/boardPresentation';

/** A second display element reuses the received MediaStream; it never creates another connection. */
export function NativeCameraVideo({ stream, label, metrics, onPresented, onPresentationChange, ready = true, fallback, className, style, testId = 'private-camera-video' }: {
  stream: MediaStream; label: string; metrics?: BoardReceiveMetrics; onPresented?: () => void; onPresentationChange?: (active: boolean) => void;
  ready?: boolean; fallback?: ReactNode;
  className?: string; style?: CSSProperties; testId?: string;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [presenting, setPresenting] = useState(false);
  const lastFrame = useRef(0);
  const presentingRef = useRef(false);
  const changePresentation = (active: boolean) => {
    if (active === presentingRef.current) return;
    presentingRef.current = active; setPresenting(active); onPresentationChange?.(active);
  };
  const presentation = useRef(changePresentation); presentation.current = changePresentation;
  useEffect(() => {
    lastFrame.current = 0; presentation.current(false);
    const timer = setInterval(() => { if (performance.now() - lastFrame.current >= 3000) presentation.current(false); }, 500);
    return () => clearInterval(timer);
  }, [stream]);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    video.srcObject = stream;
    void video.play().catch(() => { /* Without a presented frame, JPEG fallback stays active. */ });
    return () => { video.srcObject = null; };
  }, [stream]);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    let callback = 0, closed = false;
    const quality = () => {
      const sample = video.getVideoPlaybackQuality?.();
      return sample ? sample.totalVideoFrames - sample.droppedVideoFrames : undefined;
    };
    let previousFrames = quality();
    const presented = () => {
      const rect = video.getBoundingClientRect();
      if (!document.hidden && !video.paused && video.readyState >= 2 && rect.width > 0 && rect.height > 0
        && rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth) {
        lastFrame.current = performance.now(); presentation.current(true); onPresented?.();
      }
    };
    if (typeof video.requestVideoFrameCallback === 'function') {
      const tick: VideoFrameRequestCallback = () => {
        if (closed) return;
        presented(); callback = video.requestVideoFrameCallback(tick);
      };
      callback = video.requestVideoFrameCallback(tick);
      return () => { closed = true; video.cancelVideoFrameCallback?.(callback); };
    }
    const tick = () => {
      const frames = quality();
      if (frames !== undefined && previousFrames !== undefined && frames > previousFrames) presented();
      previousFrames = frames;
      // A progressing media clock alone does not prove that the browser displayed a new picture.
      // Without either actual-frame API, keep the honest JPEG fallback.
      callback = requestAnimationFrame(tick);
    };
    callback = requestAnimationFrame(tick);
    return () => { closed = true; cancelAnimationFrame(callback); };
  }, [stream, onPresented]);
  useEffect(() => metrics && ref.current ? watchBoardVideo(ref.current, metrics) : undefined, [stream, metrics]);
  // Fully transparent videos can have every frame culled as dropped. A minimal compositor
  // contribution primes real presentation counters; the JPEG remains underneath until a
  // current frame is confirmed by RVFC or the presented-frame counter, never by media time.
  return <>
    {!(presenting && ready) && fallback}
    <video ref={ref} autoPlay muted playsInline disablePictureInPicture className={className}
    data-testid={testId} aria-label={label} style={{ width:'100%', height:'100%', objectFit:'contain', ...style, opacity:presenting&&ready?1:0.001 }} />
  </>;
}
