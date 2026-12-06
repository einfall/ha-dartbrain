import { AppNotification } from './AppNotifications';
import { useEffect,useRef,type RefCallback,type ReactNode } from 'react';
import { useParams } from 'react-router';
import { Center,Loader,Stack,Text } from '@mantine/core';
import type { RemoteBoardPreview } from './RemoteBoardImage';
import type {PrivateCameraPreviewFeed} from '../hooks/usePrivateCameraPreview';
import type { BoardCameraControl,IpadCameraAction } from './IpadCameraPanel';
import { SpectateStatus } from './SpectateStatus';
import { LobbyPage } from '../pages/LobbyPage';
import { MatchScreen, type ManualInputControl } from '../pages/MatchScreen';
import { useNavigationGuard } from '../hooks/useNavigationGuard';
import { loadReconnectInfo } from '../lib/ws';
import { selectVideoFeed,type VideoFeedView } from '../hooks/useVideoFeed';
import type { VideoFeedId } from '../../shared/media';
import type { DartThrow,Lobby,MatchState,ModePanel,ModeView,RematchAnswer } from '../../shared/types';
import type { DartSlotTarget } from '../../shared/visitEdits';
import type { ModeDescriptor } from '../../shared/settings';
import type { Standings } from '../../shared/matchFormat';
import type { BoardClearCameraStatus } from '../../shared/protocol';

interface LobbyWrapperProps {
  ipadCamera?: IpadCameraAction;
  lobby: Lobby | null;
  modes: ModeDescriptor[];
  ownPlayerIds: string[];
  isSpectator: boolean;
  /** Whether this user created the lobby — the server's answer, sent to this connection alone. */
  isHost: boolean;
  startMatch: () => void;
  joinLobby: (code: string) => void;
  leaveMatch: () => void;
  updateSettings: (settings: any) => void;
  addLocalPlayer: (name: string, profileId?: string) => void;
  removePlayer: (playerId: string) => void;
  reorderPlayer: (playerId: string, direction: 'up' | 'down') => void;
  navigate: (path: string, opts?: { replace?: boolean }) => void;
  error: string | null;
}

export function LobbyWrapper({ lobby, modes, ownPlayerIds, isSpectator, isHost, startMatch, joinLobby, leaveMatch, ipadCamera, updateSettings, addLocalPlayer, removePlayer, reorderPlayer, navigate, error }: LobbyWrapperProps) {
  useNavigationGuard(lobby, error, navigate);

  if (!lobby) return <LoadingRoute label="Loading lobby…" />;
  return (
    <LobbyPage
      lobby={lobby}
      ipadCamera={ipadCamera}
      modes={modes}
      isCreator={isHost}
      ownPlayerIds={ownPlayerIds}
      isSpectator={isSpectator}
      onStartGame={startMatch}
      onJoinPlayer={joinLobby}
      error={null}
      onLeave={() => { leaveMatch(); navigate('/'); }}
      onUpdateSettings={updateSettings}
      onAddLocalPlayer={addLocalPlayer}
      onRemovePlayer={removePlayer}
      onReorderPlayer={reorderPlayer}
    />
  );
}

interface MatchWrapperProps {
  boardClearCameras?: readonly BoardClearCameraStatus[];
  manualInput?: ManualInputControl;
  cameraPicker?:ReactNode;
  cameraRecognition?: ReactNode;
  cameraSelection?:string|null;
  cameraSourceKey?:string;
  remotePreview?: RemoteBoardPreview;
  privatePreview?: PrivateCameraPreviewFeed;
  boardCameraControl?: BoardCameraControl;
  effectHost: RefCallback<HTMLDivElement>;
  connected: boolean;
  match: MatchState | null;
  view: ModeView | null;
  standings: Standings | null;
  panel?: ModePanel;
  ownPlayerIds: string[];
  isSpectator: boolean;
  addDart: (dart: DartThrow) => void;
  correctDart: (visitId: string, dartId: string, dart: DartThrow, imageTip?: [number, number], imageId?: string) => void;
  confirmBoardEmpty: (expectedTurn:string)=>void;
  setDartSlot: (target: DartSlotTarget, dart: DartThrow | null) => void;
  visitHistoryOpen: boolean;
  onCloseVisitHistory: () => void;
  deleteDart: (visitId: string, dartId: string, expected: string) => void;
  undoDart: () => void;
  submitVisit: () => void;
  submitPending: boolean;
  onVoteRematch: (playerId: string, answer: RematchAnswer | 'neutral') => void;
  evidence: (string | undefined)[] | null;
  evidenceTips?: ([number, number] | undefined)[];
  evidenceHistory?: Record<string, string>;
  liveFeed: ReturnType<typeof selectVideoFeed>;
  straightenVideo: boolean;
  videoOffers: readonly VideoFeedView[];
  onAcceptVideo: (feedId: VideoFeedId) => void;
  onDeclineVideo: (feedId: VideoFeedId) => void;
  navigate: (path: string, opts?: { replace?: boolean }) => void;
  error: string | null;
}

export function MatchWrapper({ manualInput, cameraRecognition, cameraPicker,cameraSelection,cameraSourceKey,remotePreview,privatePreview,connected, match, view, standings, panel, ownPlayerIds, isSpectator, evidence, evidenceTips, evidenceHistory, liveFeed, straightenVideo, videoOffers, onAcceptVideo, onDeclineVideo, addDart, correctDart, setDartSlot, confirmBoardEmpty, deleteDart, undoDart, submitVisit, submitPending, onVoteRematch, navigate, error, boardCameraControl, boardClearCameras, effectHost, visitHistoryOpen, onCloseVisitHistory }: MatchWrapperProps) {
  useNavigationGuard(match, error, navigate, 8000, !connected && !!loadReconnectInfo());

  if (!match || !view || !standings) return <LoadingRoute label="Loading match…" />;
  return (
    <>
      <AppNotification message={!connected ? "Verbindung unterbrochen. Die Partie wird fortgesetzt, sobald der Server wieder erreichbar ist." : null}
        title="Verbindung" color="yellow" role="status" />
      <div inert={!connected} data-pending-checkout={view?.checkout ? 'true' : undefined}>
        <MatchScreen
          key={match.id}
          manualInput={manualInput}
          cameraPicker={cameraPicker}
          cameraRecognition={cameraRecognition}
          cameraSelection={cameraSelection}
          cameraSourceKey={cameraSourceKey}
          remotePreview={remotePreview}
          privatePreview={privatePreview}
          boardCameraControl={boardCameraControl}
          boardClearCameras={boardClearCameras}
          effectHost={effectHost}
          match={match}
          view={view}
          standings={standings}
          panel={panel}
          ownPlayerIds={ownPlayerIds}
          isSpectator={isSpectator}
          onAddDart={addDart}
          onDeleteDart={deleteDart}
          onCorrectDart={correctDart}
          onSetDartSlot={setDartSlot}
          onConfirmBoardEmpty={confirmBoardEmpty}
          visitHistoryOpen={visitHistoryOpen}
          onCloseVisitHistory={onCloseVisitHistory}
          onUndoDart={undoDart}
          onSubmitVisit={submitVisit}
          submitPending={submitPending}
          onVoteRematch={onVoteRematch}
          evidence={evidence}
          evidenceTips={evidenceTips}
          evidenceHistory={evidenceHistory}
          liveFeed={liveFeed}
          straightenVideo={straightenVideo}
          videoOffers={videoOffers}
          onAcceptVideo={onAcceptVideo}
          onDeclineVideo={onDeclineVideo}
        />
      </div>
    </>
  );
}

interface SpectateWrapperProps {
  spectate: (id: string) => void;
  connected: boolean;
  connectionGeneration: number;
  lobby: Lobby | null;
  match: MatchState | null;
  view: ModeView | null;
  standings: Standings | null;
  panel?: ModePanel;
  modes: ModeDescriptor[];
  leaveMatch: () => void;
  navigate: (path: string, opts?: { replace?: boolean }) => void;
  error: string | null;
  evidence: (string | undefined)[] | null;
  liveFeed: ReturnType<typeof selectVideoFeed>;
  straightenVideo: boolean;
  videoOffers: readonly VideoFeedView[];
  onAcceptVideo: (feedId: VideoFeedId) => void;
  onDeclineVideo: (feedId: VideoFeedId) => void;
}

export function SpectateWrapper({ spectate, connected, connectionGeneration, lobby, match, view, standings, panel, modes, leaveMatch, navigate, error, evidence, liveFeed, straightenVideo, videoOffers, onAcceptVideo, onDeclineVideo }: SpectateWrapperProps) {
  const { id } = useParams<{ id: string }>();
  const lastSpectateRef = useRef<string | null>(null);

  // The same guard the other two routes have, and this route needs it most: a watcher arrives
  // holding nothing, so the effect that sends an empty page home has to leave `/spectate/` alone
  // until the server has answered. That exemption is what left a mistyped or expired link on a
  // spinner with nothing coming — the server does say `Lobby or match not found`, and until now
  // nobody on this route was listening.
  useNavigationGuard(lobby ?? match, error, navigate);

  useEffect(() => {
    if (!id || !connected) return;
    const requestKey = `${connectionGeneration}:${id}`;
    if (lastSpectateRef.current === requestKey) return;
    lastSpectateRef.current = requestKey;
    spectate(id);
  }, [id, connected, connectionGeneration, spectate]);

  const handleLeave = () => {
    leaveMatch();
    navigate('/');
  };

  if (lobby) {
    return (
      <LobbyPage
        lobby={lobby}
        modes={modes}
        isCreator={false}
        ownPlayerIds={[]}
        isSpectator={true}
        onStartGame={() => {}}
        onLeave={handleLeave}
        onUpdateSettings={() => {}}
        onAddLocalPlayer={() => {}}
        onRemovePlayer={() => {}}
        onReorderPlayer={() => {}}
      />
    );
  }

  if (match && view && standings) {
    return (
      <>
      <SpectateStatus matchId={match.id} finished={match.status === 'finished'} connected={connected} />
      <MatchScreen
        match={match}
        view={view}
        standings={standings}
        panel={panel}
        ownPlayerIds={[]}
        isSpectator={true}
        onAddDart={() => {}}
        onUndoDart={() => {}}
        onSubmitVisit={() => {}}
        onVoteRematch={() => {}}
        evidence={evidence}
        liveFeed={liveFeed}
        straightenVideo={straightenVideo}
        videoOffers={videoOffers}
        onAcceptVideo={onAcceptVideo}
        onDeclineVideo={onDeclineVideo}
      />
      </>
    );
  }

  return <LoadingRoute label="Loading…" />;
}

function LoadingRoute({ label }: { label: string }) {
  return (
    <Center mih="calc(100dvh - 52px)">
      <Stack align="center" gap="sm">
        <Loader color="green" />
        <Text c="dimmed">{label}</Text>
      </Stack>
    </Center>
  );
}
