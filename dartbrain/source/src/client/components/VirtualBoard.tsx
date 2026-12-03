import { Box } from '@mantine/core';
import { useEffect, useRef, type RefCallback } from 'react';
import type { DartThrow } from '../../shared/types';
import type { VideoFeedId } from '../../shared/media';
import type { VideoFeedView } from '../hooks/useVideoFeed';
import type { BoardGeometry } from '../../shared/vision/feedGeometry';
import { Dartboard } from './Dartboard';
import { RemoteBoardImage, type RemoteBoardPreview } from './RemoteBoardImage';
import { LiveBoardFeed } from './LiveBoardFeed';
import {NativeCameraVideo} from './NativeCameraVideo';
import { VideoFeedControls } from './VideoFeedControls';
import { BoardCalibrationOverlay, type BoardCalibrationConfirmation } from './BoardCalibrationOverlay';
import type { BoardReceiveMetrics } from '../media/boardReceiveMetrics';
import { watchBoardVideo } from '../media/boardPresentation';

export interface LiveBoardView {
  canvas: HTMLCanvasElement;
  label?: string;
  /** Where the board is in that canvas. A getter, because it changes faster than a render. */
  restingGeometry: () => BoardGeometry | null;
}

interface VirtualBoardProps {
  darts: DartThrow[];
  dartsPerVisit: number;
  onAddDart: (dart: DartThrow) => void;
  disabled?: boolean;
  liveBoard?: LiveBoardView | null;
  localStream?: MediaStream | null;
  nativeStream?: MediaStream | null;
  nativeReady?: boolean;
  onNativeFrame?: () => void;
  onNativePresentation?: (active: boolean) => void;
  localZoom?: number;
  remotePreview?: RemoteBoardPreview;
  cameraLabel?: string;
  cameraPending?: boolean;
  calibrationConfirmation?: BoardCalibrationConfirmation;
  /** This browser's own choice to see a remote board square-on. Nothing is sent or asked for it. */
  straightenVideo?: boolean;
  videoOffers?: readonly VideoFeedView[];
  onAcceptVideo?: (feedId: VideoFeedId) => void;
  onDeclineVideo?: (feedId: VideoFeedId) => void;
  effectHost?: RefCallback<HTMLDivElement>;
  metrics?: BoardReceiveMetrics;
}

/** The board input surface and overlays that must remain aligned with that surface. */
export function VirtualBoard({
  darts,
  dartsPerVisit,
  onAddDart,
  disabled,
  liveBoard,
  localStream,
  nativeStream, nativeReady, onNativeFrame, onNativePresentation,
  localZoom,
  remotePreview, cameraLabel, cameraPending,
  calibrationConfirmation,
  straightenVideo = false,
  videoOffers = [],
  onAcceptVideo = () => {},
  onDeclineVideo = () => {},
  effectHost,
  metrics,
}: VirtualBoardProps) {
  return (
    <Box className="frontend-board-area">
      <Dartboard darts={darts} onDartClick={onAddDart} disabled={disabled || !!localStream || !!nativeStream || !!liveBoard || !!cameraPending || darts.length >= dartsPerVisit}>
        {nativeStream ? <NativeCameraVideo stream={nativeStream} label={`Livevideo · ${cameraLabel??'Kamera'}`} className="match-board__live"
            metrics={nativeReady ? metrics : undefined} onPresented={onNativeFrame} onPresentationChange={onNativePresentation}
            ready={nativeReady} fallback={<RemoteBoardImage key={metrics?.id} frame={remotePreview} label={cameraLabel} metrics={nativeReady?undefined:metrics} />} testId="native-board-video" /> : localStream ? <LocalBoardVideo stream={localStream} zoom={localZoom} calibrationConfirmation={calibrationConfirmation} metrics={metrics} /> : liveBoard ? (
          <LiveBoardFeed
            source={liveBoard.canvas}
            label={liveBoard.label}
            restingGeometry={liveBoard.restingGeometry}
            straighten={straightenVideo}
            metrics={metrics}
          />
        ) : cameraPending ? <RemoteBoardImage key={metrics?.id} frame={remotePreview} label={cameraLabel} metrics={metrics} /> : null}
        {effectHost && <div ref={effectHost} />}
        <VideoFeedControls feeds={videoOffers} onAccept={onAcceptVideo} onDecline={onDeclineVideo} />
      </Dartboard>
    </Box>
  );
}

export function LocalBoardVideo({ stream, zoom = 1, calibrationConfirmation, metrics }: {
  stream: MediaStream;
  zoom?: number;
  calibrationConfirmation?: BoardCalibrationConfirmation;
  metrics?: BoardReceiveMetrics;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current!;
    video.srcObject = stream;
    void video.play().catch(() => { /* An active track can still be waiting for its first frame. */ });
    return () => { video.srcObject = null; };
  }, [stream]);
  useEffect(() => metrics && ref.current ? watchBoardVideo(ref.current, metrics) : undefined, [stream, metrics]);
  return <>
    <video ref={ref} className="match-board__live" aria-label="Livebild der Dartscheibe" autoPlay muted playsInline
      style={zoom === 1 ? undefined : { transform: `scale(${zoom})` }} />
    {calibrationConfirmation && <BoardCalibrationOverlay confirmation={calibrationConfirmation} />}
  </>;
}
