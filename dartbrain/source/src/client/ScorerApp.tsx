import type { RecognitionUncertainty } from '../shared/vision/types';
import { recognitionWarningText } from './components/CameraRecognitionNotifications';
import { CameraTransmission } from './media/cameraTransmission';
import { AppNotification } from './components/AppNotifications';
import {CameraRemoteBridge} from './lib/cameraRemoteBridge';
import { TrainingFrames } from './vision/trainingFrames';
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { MediaSourceStateMessage, ServerMessage } from '../shared/protocol';
import type { Mesh } from './media/mesh';
import type { ControlMessage, Region } from '../shared/media';
import { useStillResponder, type StillSource } from './hooks/useStillResponder';
import {usePrivateCameraSender} from './hooks/usePrivateCameraSender';
import { useVideoResponder } from './hooks/useVideoResponder';
import type { VideoFrameSource } from './media/videoPublisher';
import { useScorerLink } from './hooks/useScorerLink';
import { useMediaMesh } from './hooks/useMediaMesh';
import { JoinView } from './pages/scorer/JoinView';
import { ScorerPage } from './pages/scorer/ScorerPage';
import { MediaDebugPanel } from './components/MediaDebugPanel';
import { loadSettings, type ScorerIdentity } from './lib/scorerStorage';
import { IpadCamera } from './pages/scorer/IpadCamera';
import type { BoardCameraState } from './components/IpadCameraPanel';

/**
 * The scoring device app. A sibling of App, not a route inside it: it has its own socket, its own
 * storage keys and no business with lobbies, matches or navigation.
 *
 * Standby is held here rather than in either hook below, because it is the one thing they both
 * need: the page decides when this device has waited long enough, and the link is what closes the
 * socket when it has. Passing it down and taking it back up is what keeps that a single value.
 */
export function ScorerApp({ embedded, embeddedName, onStop, embeddedStills, awaitingBoardClear = false, settingsRequest = 0,
  cameraOptions, onRequestDisconnect, onBoardCameraChange }: {
  embedded?: ScorerIdentity;
  embeddedName?: string;
  onStop?: () => void;
  embeddedStills?: RefObject<StillSource | null>;
  awaitingBoardClear?: boolean;
  settingsRequest?: number;
  cameraOptions?: ReactNode;
  onRequestDisconnect?: () => void;
  onBoardCameraChange?: (state: BoardCameraState) => void;
} = {}) {
  const [standby, setStandby] = useState(false);
  // Read once: the mesh only asks whether this phone takes part, and a phone that changes its mind
  // mid-evening is a reload away from being heard. The settings panel writes it either way.
  const [wantsMedia, setWantsMedia] = useState(() => loadSettings().media);
  // Media shares the link's socket, but the socket is created inside it. The ref is what lets the
  // two be introduced without either owning the other — the same arrangement App.tsx uses.
  const mediaHandler = useRef<((msg: ServerMessage) => void) | null>(null);
  const videoControl = useRef<((from: string, message: ControlMessage) => void) | null>(null);
  const privatePreviewHandler=useRef<((message:ServerMessage)=>void)|null>(null);
  const sourceControl = useRef<((message: MediaSourceStateMessage) => void) | null>(null);

  // The camera lives inside ScorerPage and the mesh lives here, so the two are introduced through
  // refs rather than one owning the other — the same arrangement as the message handler above.
  const meshRef = useRef<Mesh | null>(null);
  const scorerStills = useRef<StillSource | null>(null);
  const stillSource = embeddedStills ?? scorerStills;
  const [transmission] = useState(() => new CameraTransmission());
  const stills = useStillResponder(meshRef, stillSource, transmission);

  // The latency meter lives inside ScorerPage, but still requests arrive here via the mesh's
  // onControl. Same bridge pattern as stillSource / videoSource.
  const latencyMeterRef = useRef<{ onStillRequest: () => void } | null>(null);

  // The live feed's two halves of the same introduction. `directVideo` is separate from the frame
  // source because a director's region outlives a camera session and the frames do not.
  const videoSource = useRef<VideoFrameSource | null>(null);
  const directVideo = useRef<((region: Region | null, transitionMs: number, resetMs: number) => void) | null>(null);
  // Held here rather than read off the link, because the responder has to stop a feed the moment the
  // camera goes — including when power management is what turned it off.
  const [cameraActive, setCameraActive] = useState(false);
  const [recognitionWarning, setRecognitionWarning] = useState<RecognitionUncertainty | null>(null);

  const [remoteCamera] = useState(()=>new CameraRemoteBridge(transmission));
  const [trainingFrames] = useState(() => new TrainingFrames(transmission));
  const link = useScorerLink({ integratedIdentity: embedded, integratedName: embeddedName, standby, onServerMessage: (msg) => {
    if(msg.type==='camera_preview_request'||msg.type==='camera_preview_signal'){privatePreviewHandler.current?.(msg);}
    else if(msg.type==='camera_control_request'){remoteCamera.receive(msg,message=>link.sendBestEffort(message));}
    else if (msg.type === 'training_frame_request') {
      void trainingFrames.upload(msg.frameId, msg.tipIndex, msg.token, msg.beforeToken, wantsMedia !== 'disabled');
    } else {
      mediaHandler.current?.(msg);
    }
  } });
  useEffect(() => transmission.start(), [transmission]);
  useEffect(() => transmission.setConnected(link.connected && !standby), [transmission, link.connected, standby]);
  useEffect(()=>{if(!link.connected||link.state?.status!=='active'){remoteCamera.setControlPreview(false);remoteCamera.setPreview(false);}else if(embedded)remoteCamera.setPreview(true);},[embedded,link.connected,link.state?.status,remoteCamera]);
  const trainingContext = link.connected && wantsMedia !== 'disabled' && link.state?.training && link.scoring
    ? link.state.scoringContextId : null;
  useEffect(() => {
    trainingFrames.setContext(trainingContext);
    return () => trainingFrames.setContext(null);
  }, [trainingContext, trainingFrames]);
  // A sleeping phone holds no peer connections: the socket is deliberately shut in standby, and the
  // links would have nothing to renegotiate with and nobody to tell.
  // This screen already has the live pixels. It only needs WebRTC for still evidence,
  // so don't encode a second preview for a board that is attached to the display itself.
  const mediaTier = embedded && wantsMedia === 'video' ? 'stills' : wantsMedia;
  const mesh = useMediaMesh(link.send, link.connected && !standby, {
    tier: mediaTier,
    // Both responders see every message and each ignores what is not its own, so neither has to know
    // the other exists. Through a ref for the same reason the server messages are: the responder is
    // built below, and introducing the two by hand beats making one own the other.
    onControl: (from, message) => {
      stills.handleControl(from, message);
      videoControl.current?.(from, message);
      if (message.kind === 'still_request') latencyMeterRef.current?.onStillRequest();
    },
    onSourceState: (message) => sourceControl.current?.(message),
  });

  const nativePreview=usePrivateCameraSender({send:link.sendBestEffort,connected:link.connected&&!standby&&link.state?.status==='active',source:remoteCamera,iceServers:mesh.config?.iceServers??[]});
  privatePreviewHandler.current=nativePreview.handleMessage;

  const video = useVideoResponder({
    meshRef,
    transmission,
    links: mesh.links,
    sourceRef: videoSource,
    directRef: directVideo,
    tier: mediaTier,
    profile: mesh.config?.video ?? null,
    cameraActive,
    onPreviewChange:active=>remoteCamera.setPreview(active||Boolean(embedded&&link.connected&&link.state?.status==='active')),
  });
  videoControl.current = video.handleControl;
  sourceControl.current = video.handleSourceState;
  mediaHandler.current = mesh.handleMessage;
  meshRef.current = mesh.mesh;

  const reportCamera = (active: boolean, error?: string) => {
    setCameraActive(active);
    link.setCameraActive(active, error);
  };
  useEffect(() => {
    if (!link.connected) return;
    const recognition = cameraActive ? recognitionWarning : null;
    link.sendBestEffort({ type: 'scorer_warning', uncertain: Boolean(recognition), ...(recognition && { recognition }) });
  }, [link.connected, cameraActive, recognitionWarning, link.sendBestEffort]);
  if (embedded) return <>
    <IpadCamera
    remoteCamera={remoteCamera} link={link} trainingFrames={trainingFrames} stillSource={stillSource}
    onCameraActive={reportCamera} onStop={onStop} awaitingBoardClear={awaitingBoardClear}
    settingsRequest={settingsRequest} cameraOptions={cameraOptions} onRequestDisconnect={onRequestDisconnect}
    onBoardCameraChange={onBoardCameraChange}
    onRecognitionWarning={setRecognitionWarning}
  /></>;

  if (!link.identity) {
    return (
      <JoinView
        onPair={link.pair}
        pairing={link.status === 'pairing'}
        badCode={link.refusal === 'bad_code'}
        serverFull={link.refusal === 'server_full'}
        connected={link.connected}
      />
    );
  }

  return (
    <>
      <AppNotification message={cameraActive && recognitionWarning ? recognitionWarningText(recognitionWarning) : null} title="Wurferkennung" />
      <ScorerPage
        remoteCamera={remoteCamera}
        status={link.status}
        scoring={link.scoring}
        awaitingBoardClear={Boolean(link.state?.awaitingBoardClear)}
        activation={link.activation}
        command={link.command}
        onStandbyChange={setStandby}
        name={link.name}
        onRename={link.rename}
        onNameSettled={link.publishName}
        onUnpair={link.unpair}
        onTips={link.sendTips}
        trainingFrames={trainingFrames}
        onCameraActive={reportCamera}
        onRecognitionWarning={setRecognitionWarning}
        onMediaChange={setWantsMedia}
        stillSource={stillSource}
        videoSource={videoSource}
        directVideo={directVideo}
        latencyMeterRef={latencyMeterRef}
      />
      <MediaDebugPanel media={mesh} stillTimings={stills.timings} publisherStats={video.stats} publisherOffer={video.offer} />
    </>
  );
}
