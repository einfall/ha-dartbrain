import { Box } from '@mantine/core';
import { useEffect, useRef, type RefCallback } from 'react';
import type { DartThrow } from '../../shared/types';
import type { VideoFeedId } from '../../shared/media';
import type { VideoFeedView } from '../hooks/useVideoFeed';
import type { BoardGeometry } from '../../shared/vision/feedGeometry';
import { Dartboard } from './Dartboard';
import { RemoteBoardImage, type RemoteBoardPreview } from './RemoteBoardImage';
import { LiveBoardFeed } from './LiveBoardFeed';
import { VideoFeedControls } from './VideoFeedControls';
import { BoardCalibrationOverlay, type BoardCalibrationConfirmation } from './BoardCalibrationOverlay';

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
}

/** The board input surface and overlays that must remain aligned with that surface. */
export function VirtualBoard({
  darts,
  dartsPerVisit,
  onAddDart,
  disabled,
  liveBoard,
  localStream,
  localZoom,
  remotePreview, cameraLabel, cameraPending,
  calibrationConfirmation,
  straightenVideo = false,
  videoOffers = [],
  onAcceptVideo = () => {},
  onDeclineVideo = () => {},
  effectHost,
}: VirtualBoardProps) {
  return (
    <Box className="frontend-board-area">
      <Dartboard darts={darts} onDartClick={onAddDart} disabled={disabled || !!localStream || !!liveBoard || !!cameraPending || darts.length >= dartsPerVisit}>
        {localStream ? <LocalBoardVideo stream={localStream} zoom={localZoom} calibrationConfirmation={calibrationConfirmation} /> : liveBoard ? (
          <LiveBoardFeed
            source={liveBoard.canvas}
            label={liveBoard.label}
            restingGeometry={liveBoard.restingGeometry}
            straighten={straightenVideo}
          />
        ) : cameraPending ? <RemoteBoardImage frame={remotePreview} label={cameraLabel} /> : null}
        {effectHost && <div ref={effectHost} />}
        <VideoFeedControls feeds={videoOffers} onAccept={onAcceptVideo} onDecline={onDeclineVideo} />
      </Dartboard>
    </Box>
  );
}

export function LocalBoardVideo({ stream, zoom = 1, calibrationConfirmation }: {
  stream: MediaStream;
  zoom?: number;
  calibrationConfirmation?: BoardCalibrationConfirmation;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current!;
    video.srcObject = stream;
    void video.play().catch(() => { /* An active track can still be waiting for its first frame. */ });
    return () => { video.srcObject = null; };
  }, [stream]);
  return <>
    <video ref={ref} className="match-board__live" aria-label="Livebild der Dartscheibe" autoPlay muted playsInline
      style={zoom === 1 ? undefined : { transform: `scale(${zoom})` }} />
    {calibrationConfirmation && <BoardCalibrationOverlay confirmation={calibrationConfirmation} />}
  </>;
}
