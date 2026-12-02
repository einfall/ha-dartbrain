import { CheckoutRoundDialog } from './components/CheckoutRoundDialog';
import {useCameraControl} from './hooks/useCameraControl';
import {BoardCameraPicker} from './components/BoardCameraPicker';
import {RemoteCameraPanel} from './components/RemoteCameraPanel';
import { SpectateStatus } from './components/SpectateStatus';
import type {RemoteBoardPreview} from './components/RemoteBoardImage';
import type {CameraControlStateMessage} from '../shared/cameraControl';
import { Routes, Route, Navigate, matchPath, useLocation, useNavigate, useParams } from 'react-router';
import { useCallback, useEffect, useRef, useState, type RefCallback, type ReactNode } from 'react';
import { Alert, AppShell, Button, Center, Group, Loader, Modal, Overlay, Stack, Text } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { useMatch } from './hooks/useMatch';
import { handleEffectMessage, HitEffects } from './effects/HitEffects';
import { unlockEffectSound } from './effects/playback';
import { useScoringDevices } from './hooks/useScoringDevices';
import { useIntegratedCameraLink } from './hooks/useIntegratedCameraLink';
import { useMediaMesh } from './hooks/useMediaMesh';
import { useMatchMediaSetup } from './hooks/useMatchMediaSetup';
import { useDartEvidence } from './hooks/useDartEvidence';
import type { StillSource } from './hooks/useStillResponder';
import { labelVideoFeedsForMatch, selectVideoFeed, useVideoFeed } from './hooks/useVideoFeed';
import { MediaDebugPanel } from './components/MediaDebugPanel';
import { VideoOfferDialog } from './components/VideoOfferDialog';
import {
  loadBoardCamera, loadMediaEnabled, loadStraightenVideo,
  saveBoardCamera, saveMediaEnabled, saveStraightenVideo,
} from './lib/mediaStorage';
import { useNavigationGuard } from './hooks/useNavigationGuard';
import { HomePage } from './pages/HomePage';
import { LobbyPage } from './pages/LobbyPage';
import { MatchScreen } from './pages/MatchScreen';
import { JoinHandler } from './pages/JoinHandler';
import { TopBar } from './components/TopBar';
import { PlayerProfiles, PlayerStatisticsPage } from './components/profiles/PlayerProfiles';
import { CameraDeviceOptions } from './components/CameraDeviceOptions';
import { IpadCameraPanel, revealIpadCamera, type BoardCameraControl, type BoardCameraState, type IpadCameraAction } from './components/IpadCameraPanel';
import { loadSettings } from './lib/scorerStorage';
import { playPreference } from './lib/playPreferences';
import { loadReconnectInfo } from './lib/ws';
import { cameraDiagnostic } from './lib/cameraDiagnostics';
import type { ServerMessage } from '../shared/protocol';
import type { ControlMessage, VideoFeedId } from '../shared/media';
import type { VideoFeedView } from './hooks/useVideoFeed';
import type { DartThrow, Lobby, MatchState, ModePanel, ModeView, RematchAnswer } from '../shared/types';
import type { DartSlotTarget } from '../shared/visitEdits';
import { boardCount } from '../shared/types';
import type { ModeDescriptor } from '../shared/settings';
import { modeBans } from '../shared/settings';
import type { Standings } from '../shared/matchFormat';
import { CONFIG_DEFAULTS } from '../shared/config';

const CAMERA_OFF: BoardCameraState = { status: 'off', stream: null };

export function App() {
  const [selectedCameraKey,setSelectedCameraKey]=useState<string|null>(null);
  const [cameraControlOpen,setCameraControlOpen]=useState(false);
  const [cameraRequested, setCameraRequested] = useState(false);
  const [boardCameraState, setBoardCameraState] = useState<BoardCameraState>(CAMERA_OFF);
  const [cameraSettingsRequest, setCameraSettingsRequest] = useState(0);
  const [deviceSettingsOpen, setDeviceSettingsOpen] = useState(false);
  const [disconnectCamera, setDisconnectCamera] = useState<{ deviceId: string | null; label: string } | null>(null);
  const [exitMatchId, setExitMatchId] = useState<string | null>(null);
  const [visitHistoryMatchId, setVisitHistoryMatchId] = useState<string | null>(null);
  // Keep the playback layer when the board is remounted for the match result or a layout change.
  const [boardEffectHost] = useState(() => document.createElement('div'));
  const mountBoardEffectHost = useCallback<RefCallback<HTMLDivElement>>(target => {
    if (!target) return;
    target.append(boardEffectHost);
    return () => boardEffectHost.remove();
  }, [boardEffectHost]);
  const autoCameraMatch = useRef<string | null>(null);
  const parkedCameraMatch = useRef<string | null>(null);
  const pendingHomeNavigation = useRef<'lobby' | { matchId: string } | { rematchFrom: string | null } | null>(null);
  const stopIpadCamera = useCallback(() => {
    setCameraRequested(false);
    setBoardCameraState(CAMERA_OFF);
    setCameraSettingsRequest(0);
  }, []);
  const { pathname } = useLocation();
  // Scoring devices and media both share the match socket, but the socket is created inside
  // useMatch. The refs are what let them be introduced without any of them owning the other.
  const devicesHandler = useRef<((msg: ServerMessage) => void) | null>(null);
  const cameraControlHandler=useRef<((message:CameraControlStateMessage)=>void)|null>(null);
  const mediaHandler = useRef<((msg: ServerMessage) => void) | null>(null);

  const {
    lobby,
    match,
    view,
    standings,
    panel,
    modes,
    error,
    notice,
    connected,
    connectionGeneration,
    roomGeneration,
    mediaDisabled,
    ownPlayerIds,
    isSpectator,
    isHost,
    send,
    createLobby,
    resumeLocalMatch,
    joinLobby,
    addLocalPlayer,
    removePlayer,
    updateSettings,
    startMatch,
    submitVisit,
    submitPending,
    leaveMatch,
    spectate,
    reorderPlayer,
    voteRematch,
    addDart,
    correctDart,
    setDartSlot,
    confirmBoardEmpty,
    dismissError,
    undoDart,
    deleteDart,
  } = useMatch((msg) => {
    if (msg.type === 'seat_taken_over' || msg.type === 'match_closed' || msg.type === 'lobby_abandoned') stopIpadCamera();
    if(msg.type==='camera_control_state')cameraControlHandler.current?.(msg);
    devicesHandler.current?.(msg);
    mediaHandler.current?.(msg);
    handleEffectMessage(msg);
  });

  const devices = useScoringDevices(send, connected);
  devicesHandler.current = devices.handleMessage;

  // Room state and navigation arrive one render apart when the lobby becomes a match.
  const localLobby = !!lobby && !lobby.apiManaged && !lobby.acceptsJoins && isHost;
  const localMatch = !!match?.localMatch && ownPlayerIds.length > 0;
  const cameraAllowed = !isSpectator && (
    (pathname === '/' && !match && (!lobby || localLobby))
    || (pathname.startsWith('/lobby/') && !pathname.startsWith('/lobby/join/') && (localLobby || localMatch))
    || (pathname.startsWith('/match/') && localMatch)
  );
  const ipadEnabled = cameraRequested && cameraAllowed;
  const ipadStills = useRef<StillSource | null>(null);
  const cameraInBoard = pathname.startsWith('/match/') && localMatch && match?.status === 'in_progress';
  useEffect(() => {
    if (!cameraInBoard || !match?.id || !connected || autoCameraMatch.current === match.id) return;
    autoCameraMatch.current = match.id;
    if (playPreference('autoCamera') && loadSettings().camera) {
      setCameraRequested(true);
      cameraDiagnostic('ipad.auto-start');
    }
  }, [cameraInBoard, match?.id, connected]);
  useEffect(() => { if (!cameraAllowed) stopIpadCamera(); }, [cameraAllowed, stopIpadCamera]);
  useEffect(() => {
    if (!ipadEnabled) return;
    const suspend = () => setCameraRequested(false);
    window.addEventListener('pagehide', suspend);
    return () => window.removeEventListener('pagehide', suspend);
  }, [ipadEnabled]);

  const secure = window.isSecureContext;
  const integrated = useIntegratedCameraLink(send, connected, ipadEnabled && secure, devices.devices.filter(d => d.active).length);
  const openBoardCamera = () => {
    void unlockEffectSound();
    setCameraRequested(true);
    setCameraSettingsRequest(value => value + 1);
  };
  const defaultMatchCamera: BoardCameraControl | undefined = cameraInBoard ? {
    ...(ipadEnabled ? boardCameraState : CAMERA_OFF), onSettings: openBoardCamera,
  } : undefined;
  const ipadAction: IpadCameraAction | undefined = cameraAllowed ? {
    label: ipadEnabled ? 'iPad-Kamera anzeigen' : 'USB-Kamera auf diesem iPad verwenden',
    onClick: () => {
      if (cameraInBoard) openBoardCamera();
      else if (ipadEnabled) revealIpadCamera();
      else {
        void unlockEffectSound();
        cameraDiagnostic('ipad.enable', { secure, connected });
        setCameraRequested(true);
      }
    },
    disabled: !ipadEnabled && !connected,
  } : undefined;
  const selectedCameraId=selectedCameraKey==='local'?integrated.identity?.deviceId??null:selectedCameraKey;
  const leaveWithCamera = () => { stopIpadCamera(); leaveMatch(); };

  const [wantsMedia, setWantsMedia] = useState(() => loadMediaEnabled());
  // Purely how a received board is drawn, so it is held beside the media switches but reaches only
  // the board itself — nothing about it is declared, sent, or asked of a camera.
  const [straightenVideo, setStraightenVideo] = useState(() => loadStraightenVideo());
  // Which of this tab's claimed devices publishes this player's board as live video. Stills need no
  // nomination: every scorer of ours with a camera on may be asked for one.
  const [boardCamera, setBoardCamera] = useState(() => loadBoardCamera());
  // Nominating a board is asking to be watched, and the media switch is what decides whether this
  // browser takes part at all. Doing the first with the second off would be a control that did
  // nothing, so it turns the switch on rather than quietly disagreeing with it.
  //
  // The reverse is not symmetrical: switching media off leaves the nomination in place, so that
  // switching it back on restores the board somebody already chose. Nothing leaks in the meantime —
  // useMediaMesh sends boardCamera: null for tier `disabled`, and the top bar reads its switches
  // off to match.
  const changeBoardCamera = useCallback((deviceId: string | null) => {
    setBoardCamera(saveBoardCamera(deviceId));
    if (deviceId !== null && !wantsMedia) setWantsMedia(saveMediaEnabled(true));
  }, [wantsMedia]);
  // Whose visit is on screen — the thrower's, whoever that is. Only they may ask a camera for dart
  // evidence or direct their own feed.
  const currentPlayer = match?.players[match.currentPlayerIndex];
  const isThrower = !isSpectator && match?.status === 'in_progress'
    && ownPlayerIds.includes(currentPlayer?.id ?? '');

  const evidenceHandler = useRef<((from: string, message: ControlMessage, payload?: Uint8Array) => void) | null>(null);
  const feedHandler = useRef<((from: string, message: ControlMessage) => void) | null>(null);
  const feedMedia = useRef<((from: string, data: ArrayBuffer) => void) | null>(null);
  const media = useMediaMesh(send, connected, {
    tier: wantsMedia||(cameraInBoard&&selectedCameraKey&&selectedCameraKey!=='local') ? 'video' : 'disabled',
    shareMedia:wantsMedia,
    // A match with more than two boards is never given a session, so joining one would only build
    // peer machinery for a roster that is never coming. Respected here as well as enforced there.
    // This is now the only thing `mediaDisabled` does on the client: the screen no longer announces
    // it, because there is nothing there to look wrong — no feed is offered and none is missing.
    matchId: match?.status === 'in_progress' && !mediaDisabled ? match.id : null,
    declarationVersion: roomGeneration,
    declarationReady: devices.claimsReady,
    boardCamera:wantsMedia?boardCamera:null,
    previewCamera:cameraInBoard&&selectedCameraKey&&selectedCameraKey!=='local'?selectedCameraKey:null,
    onControl: (from, message, payload) => {
      evidenceHandler.current?.(from, message, payload);
      feedHandler.current?.(from, message);
    },
    onMedia: (from, data) => feedMedia.current?.(from, data),
  });
  mediaHandler.current = media.handleMessage;

  // What this match's game mode declined, if anything. The catalog arrives on connect, before any
  // lobby exists, so it is always here by match time — and if it somehow were not, `modeBans` reads
  // as banning nothing, which is the behaviour of every mode that says nothing.
  const modeDescriptor = modes.find((candidate) => candidate.id === match?.settings.mode);

  const liveVideoActive = Boolean(match?.status === 'in_progress');
  // One board means the only board is your own, so there is nothing for a player to receive — its
  // single feed is offered to spectators alone. The server says the same thing in `audienceFor`.
  const oneBoard = match ? boardCount(match.players) === 1 : false;
  const feed = useVideoFeed({
    mesh: media.mesh,
    config: media.config,
    links: media.links,
    // The server withholds the source directive for a mode that declined video, so there is
    // normally nothing to refuse. Said here as well because this is the side that would have to
    // draw it, and a screen that quietly refuses what it cannot use is worth more than the saving.
    receive: liveVideoActive && (!oneBoard || isSpectator || !!selectedCameraKey) && !modeBans(modeDescriptor, 'boardVideo'),
    anticipate: false,
  });
  feedHandler.current = feed.handleControl;
  feedMedia.current = feed.handleMedia;
  const videoFeeds = labelVideoFeedsForMatch(feed.feeds, match);
  useEffect(()=>{
    if(!selectedCameraKey||selectedCameraKey==='local')return;
    const offered=videoFeeds.find(f=>f.own&&f.deviceId===selectedCameraKey&&f.choice==='pending');
    if(offered)feed.accept(offered.feedId);
  },[selectedCameraKey,videoFeeds,feed.accept]);
  const displayFeed = { ...feed, feeds: videoFeeds };

  const currentBoardId = match?.players.find((p) => p.id === (match.currentVisit?.playerId ?? currentPlayer?.id))?.boardId ?? null;
  const awaitingBoardClear = !!currentBoardId && Boolean(match?.cameraBoardsAwaitingClear?.includes(currentBoardId));
  const evidence = useDartEvidence({
    mesh: media.mesh,
    links: media.links,
    matchId: match?.id ?? null,
    boardId: currentBoardId,
    currentVisit: match?.currentVisit,
    isThrower: Boolean(isThrower),
    localSource: ipadEnabled ? ipadStills : undefined,
    // Every dart the evidence asks about is also a shot the director calls, at the same square. Two
    // pictures of one dart, one still and one move, so the two can be compared directly.
    direct: feed.direct,
    // A still request never reaches the server — it is one peer asking another — so a mode that
    // declined evidence is honoured by not asking.
    enabled: !modeBans(modeDescriptor, 'dartEvidence'),
  });
  evidenceHandler.current = evidence.handleControl;
  // Null marks evidence as unavailable; an empty array reserves tiles for pictures yet to arrive.
  const evidenceImages = evidence.available ? evidence.images : null;

  const ownBoardId = match?.players.find((p) => ownPlayerIds.includes(p.id))?.boardId ?? null;
  const opponentLiveFeed = selectVideoFeed(videoFeeds, currentBoardId, ownBoardId, isSpectator);
  const selectedFeed=selectedCameraKey&&selectedCameraKey!=='local'?videoFeeds.find(f=>f.own&&f.deviceId===selectedCameraKey)??null:null;
  const liveFeed=selectedCameraKey&&selectedCameraKey!=='local'?selectedFeed:opponentLiveFeed;
  const cameraControl=useCameraControl(send,connected,cameraControlOpen||selectedCameraKey&&selectedCameraKey!=='local'&&selectedFeed?.status!=='live'?selectedCameraId:null);
  cameraControlHandler.current=cameraControl.handleMessage;
  const pendingVideoOffer = liveVideoActive
    ? videoFeeds.find((candidate) => !candidate.own && candidate.choice === 'pending') ?? null
    : null;
  const mediaSettingUp = useMatchMediaSetup(
    liveVideoActive ? match!.id : null,
    wantsMedia ? (media.config?.enabled ?? null) : false,
    media.config?.setupTimeoutMs ?? CONFIG_DEFAULTS.media.setupTimeoutMs,
    media.session,
    media.links,
  );
  const mediaSetupWasVisible = useRef(false);
  useEffect(() => {
    if (!match?.id) return;
    if (mediaSettingUp && !mediaSetupWasVisible.current) {
      mediaSetupWasVisible.current = true;
      performance.mark(`media-setup:${match.id}`);
      performance.mark(`media-setup-start:${match.id}`);
    } else if (!mediaSettingUp && mediaSetupWasVisible.current) {
      mediaSetupWasVisible.current = false;
      performance.mark(`media-setup-end:${match.id}`);
    }
  }, [mediaSettingUp, match?.id]);

  const navigate = useNavigate();
  const matchRoute = matchPath('/match/:id', pathname) ?? matchPath('/spectate/:id', pathname);
  const visibleMatch = match && matchRoute?.params.id === match.id ? match : null;
  const narrowHeader = useMediaQuery('(max-width: 26rem)');
  const showVisitHistory = !isSpectator && visibleMatch?.settings.mode === 'x01' && visibleMatch.status === 'in_progress';
  const confirmExit = !!visibleMatch?.localMatch && visibleMatch.status === 'in_progress' && !isSpectator;
  const [checkoutEffectComplete, setCheckoutEffectComplete] = useState<string | null>(null);
  const [reviewedCheckout, setReviewedCheckout] = useState<string | null>(null);
  const checkout = visibleMatch && !isSpectator && ownPlayerIds.includes(view?.checkout?.winnerId ?? '') ? view?.checkout : undefined;
  const finishAfterCheckout = useRef<{ matchId: string; leg: number } | null>(null);
  useEffect(() => { if (error || !connected) finishAfterCheckout.current = null; }, [error, connected]);
  useEffect(() => {
    const requested = finishAfterCheckout.current;
    if (!requested || !match || match.id !== requested.matchId || match.legs.length < requested.leg) return;
    finishAfterCheckout.current = null;
    leaveWithCamera();
    navigate('/', { replace: true });
  }, [match, navigate]);

  const leaveVisibleMatch = () => {
    setExitMatchId(null);
    leaveWithCamera();
    if (!visibleMatch?.localMatch || isSpectator) navigate('/');
  };
  const goHome = () => {
    pendingHomeNavigation.current = null;
    if (pathname === '/') return;
    if (cameraInBoard && ipadEnabled && match) parkedCameraMatch.current = match.id;
    if (isSpectator) leaveMatch();
    setExitMatchId(null);
    setVisitHistoryMatchId(null);
    navigate('/', { replace: true });
  };
  const resumableMatch = match?.status === 'in_progress' && !isSpectator && ownPlayerIds.length > 0 ? {
    id: match.id,
    players: match.players.map(player => player.name).join(' · '),
    resume: () => {
      if (pendingHomeNavigation.current) return;
      autoCameraMatch.current = null;
      if (parkedCameraMatch.current === match.id) {
        parkedCameraMatch.current = null;
        setCameraRequested(true);
      }
      navigate(`/match/${match.id}`, { replace: true });
    },
  } : undefined;

  // Home and profiles are stable destinations even when an attached match sends updates.
  useEffect(() => {
    if (error) pendingHomeNavigation.current = null;
  }, [error]);

  useEffect(() => {
    const request = pendingHomeNavigation.current;
    if (lobby && (request === 'lobby' || request && 'rematchFrom' in request) && window.location.pathname === '/') {
      pendingHomeNavigation.current = null;
      navigate(`/lobby/${lobby.id}`, { replace: true });
    }
  }, [lobby, navigate]);

  // Keyed on the match id, not merely on being somewhere under /match/: a re-match is a different
  // match, and leaving the old id in the URL would hand out a link to the wrong one. Spectators are
  // carried into a re-match too, and keep their own kind of link.
  useEffect(() => {
    if (!match || match.status !== 'in_progress') return;
    const currentPath = window.location.pathname;
    if (currentPath === '/profiles' || currentPath === '/statistics') return;
    if (currentPath === '/') {
      const request = pendingHomeNavigation.current;
      if (!request || request === 'lobby') return;
      if ('matchId' in request && request.matchId !== match.id && loadReconnectInfo()?.matchId !== match.id) return;
      if ('rematchFrom' in request && request.rematchFrom === match.id) return;
      pendingHomeNavigation.current = null;
    }
    const path = isSpectator ? `/spectate/${match.id}` : `/match/${match.id}`;
    if (window.location.pathname !== path) navigate(path, { replace: true });
  }, [match, isSpectator, navigate]);

  // Navigate to home when lobby/match is abandoned (skip if page reload with reconnect info)
  useEffect(() => {
    const path = window.location.pathname;
    if (!lobby && !match && (matchPath('/match/:id', path) || matchPath('/lobby/:id', path))) {
      // Don't navigate away if we're about to reconnect after a page reload
      if (loadReconnectInfo()) return;
      navigate('/', { replace: true });
    }
  }, [lobby, match, navigate]);

  // When entering a lobby, start cameras on all claimed+online devices so they are already
  // streaming by the time the match begins. The scorer device's own auto-start on match begin is
  // kept as a fallback for cameras that powered down during a long lobby.
  const lobbyCameraStarted = useRef(false);
  useEffect(() => {
    if (lobby && !lobbyCameraStarted.current) {
      lobbyCameraStarted.current = true;
      for (const d of devices.devices) {
        if (d.active && d.online && !d.cameraActive) {
          devices.setCamera(d.deviceId, true);
        }
      }
    }
    if (!lobby) lobbyCameraStarted.current = false;
  }, [lobby, devices.devices, devices.setCamera]);

  const activeCameras = devices.devices.filter(device => device.active && device.online && device.cameraActive && !device.cameraPending);
  const selectedCamera = activeCameras.find(device => device.deviceId === boardCamera)
    ?? (activeCameras.length === 1 ? activeCameras[0] : undefined);
  const privateTarget=selectedCameraKey&&selectedCameraKey!=='local'?devices.devices.find(d=>d.deviceId===selectedCameraKey):undefined;
  const disconnectTarget = selectedCameraKey==='local'?(ipadEnabled?{deviceId:null,label:'iPad-Kamera'}:null):selectedCameraKey?(privateTarget?{deviceId:privateTarget.deviceId,label:privateTarget.label}:null)
    : ipadEnabled && boardCameraState.stream ? { deviceId: null, label: 'iPad-Kamera' }
    : selectedCamera ? { deviceId: selectedCamera.deviceId, label: selectedCamera.label } : null;
  const selectedDevice=devices.devices.find(d=>d.deviceId===selectedCameraId);
  const localCameraName=boardCameraState.cameraName?'iPad-Kamera · '+boardCameraState.cameraName:'iPad-Kamera';
  const selectedCameraName=selectedCameraKey==='local'?localCameraName:selectedDevice?.label??'Ausgewählte Kamera';
  const selectedCameraOnline=connected&&(selectedCameraKey==='local'?!!integrated.identity:selectedDevice?.active&&selectedDevice.online)===true;
  const closeCameraControl=()=>{
    if(selectedCameraId)cameraControl.request(selectedCameraId,{kind:'calibration_cancel'});
    setCameraControlOpen(false);
  };
  const selectCamera=(id:string|null)=>{
    if(cameraControlOpen)closeCameraControl();
    setSelectedCameraKey(id);
    if(id==='local'&&!ipadEnabled)setCameraRequested(true);
  };
  useEffect(()=>{if(!cameraInBoard){setSelectedCameraKey(null);setCameraControlOpen(false);}},[cameraInBoard]);
  const cameraChoices=[...(cameraAllowed?[{id:'local',label:localCameraName,available:connected}]:[]),
    ...devices.devices.filter(d=>d.deviceId!==integrated.identity?.deviceId).map(d=>({id:d.deviceId,label:d.label,available:d.active&&d.online&&d.media==='video',reason:!d.active?'Auf diesem iPad nicht aktiv':!d.online?'Gerät offline':d.media!=='video'?'Live-Medienfreigabe am Gerät aktivieren':undefined}))];
  const boardCameraPicker=cameraInBoard?<BoardCameraPicker choices={cameraChoices} selected={selectedCameraKey} onSelect={selectCamera} onSettings={()=>setCameraControlOpen(true)} onManage={()=>setDeviceSettingsOpen(true)}/>:undefined;
  const remotePreview=selectedCameraKey&&selectedCameraKey!=='local'?cameraControl.values[selectedCameraKey]?.state?.previewFrame:undefined;
  const matchCamera=selectedCameraKey&&selectedCameraKey!=='local'?{
    status:(selectedDevice?.cameraError?'error':selectedFeed?.status==='live'||remotePreview&&Date.now()-remotePreview.capturedAt<5000?'ready':selectedDevice?.online?'searching':'off') as BoardCameraState['status'],
    stream:null,label:selectedCameraName,scoring:Boolean(selectedDevice?.active&&selectedDevice.online&&selectedDevice.cameraActive),message:selectedDevice?.cameraError??(selectedDevice?.media!=='video'?'Die Kamera muss Live-Medien freigeben.':undefined),onSettings:()=>setCameraControlOpen(true),
  }:selectedCameraKey==='local'&&defaultMatchCamera?{...defaultMatchCamera,label:localCameraName,onSettings:()=>setCameraControlOpen(true)}:defaultMatchCamera;
  const cameraOptions = <CameraDeviceOptions connected={connected} pairing={devices.pairing} devices={devices.devices}
    media={media.config?.enabled ? wantsMedia : null} onMediaChange={next => setWantsMedia(saveMediaEnabled(next))}
    boardCamera={boardCamera} onBoardCameraChange={changeBoardCamera} onStartPairing={devices.startPairing}
    onGrab={devices.grab} onRelease={devices.release} onForget={devices.forget}
    onSetCamera={devices.setCamera} onPowerOff={devices.powerOff} />;

  return (
    <AppShell header={{ height: visibleMatch && view && narrowHeader ? 74 : 52 }} padding={0} className="app-main">
      <TopBar
        home={pathname === '/'}
        onHome={goHome}
        matchHeader={visibleMatch && view ? {
          headline: view.headline,
          spectator: isSpectator,
          exitLabel: isSpectator ? 'Beobachtung beenden' : confirmExit ? 'Spiel beenden' : visibleMatch.status === 'finished' ? 'Exit' : 'Leave',
          onExit: confirmExit ? () => setExitMatchId(visibleMatch.id) : leaveVisibleMatch,
          onOpenVisitHistory: showVisitHistory ? () => setVisitHistoryMatchId(visibleMatch.id) : undefined,
        } : undefined}
        connected={connected}
        ipadCamera={ipadAction}
        devices={devices.devices}
        pairing={devices.pairing}
        pairingCode={devices.pairingCode}
        onRequestPairingCode={devices.requestPairingCode}
        onCancelPairing={devices.cancelPairing}
        onCameraSettings={() => setDeviceSettingsOpen(true)}
        straightenVideo={straightenVideo}
        onStraightenVideoChange={(next) => setStraightenVideo(saveStraightenVideo(next))}
      />
      <HitEffects matchId={visibleMatch?.id ?? null} ownPlayerIds={isSpectator ? [] : ownPlayerIds}
        connectionGeneration={connectionGeneration} boardHost={boardEffectHost} checkout={checkout}
        onCheckoutComplete={setCheckoutEffectComplete} />
      <AppShell.Main>
      {ipadEnabled && <IpadCameraPanel
        identity={integrated.identity}
        stillSource={ipadStills}
        awaitingBoardClear={awaitingBoardClear}
        controlsOnly={cameraInBoard}
        settingsRequest={cameraSettingsRequest}
        cameraOptions={cameraOptions}
        onRequestDisconnect={() => setDisconnectCamera({ deviceId: null, label: 'Kamera dieses Geräts' })}
        onBoardCameraChange={setBoardCameraState}
        error={secure ? integrated.error : 'Öffne die lokale HTTPS-Adresse deines DartBrain-Servers, damit Safari auf die Kamera zugreifen kann.'}
        onStop={stopIpadCamera}
      />}
      {checkout && reviewedCheckout === checkout.key && <Group p="xs" justify="center">
        <Button onClick={() => setReviewedCheckout(null)}>Rundenübersicht öffnen</Button>
      </Group>}
      <Routes>
        <Route path="/" element={
          <HomePage
            onResumeLocalMatch={saved => {
              if (pendingHomeNavigation.current) return;
              pendingHomeNavigation.current = { matchId: saved.matchId };
              resumeLocalMatch(saved);
            }}
            onCreateLocalMatch={() => {
              if (pendingHomeNavigation.current) return;
              if (lobby && localLobby) navigate(`/lobby/${lobby.id}`, { replace: true });
              else {
                pendingHomeNavigation.current = 'lobby';
                createLobby(false);
              }
            }}
            onOpenProfiles={() => {
              pendingHomeNavigation.current = null;
              navigate('/profiles');
            }}
            onConnectDevice={devices.startPairing}
            onOpenStatistics={() => {
              pendingHomeNavigation.current = null;
              navigate('/statistics');
            }}
            onRematch={matchId => {
              if (pendingHomeNavigation.current) return;
              pendingHomeNavigation.current = { rematchFrom: match?.id ?? null };
              void unlockEffectSound();
              createLobby(false, matchId);
            }}
            activeMatch={resumableMatch}
            ipadCamera={ipadAction}
            connected={connected}
            cameraStatus={boardCameraState.status}
            cameraConnected={Boolean(boardCameraState.stream)}
            remoteCameraConnected={activeCameras.length > 0}
            notice={notice}
            error={error}
          />
        } />

        <Route path="/profiles" element={<PlayerProfiles />} />
        <Route path="/statistics" element={<PlayerStatisticsPage />} />

        <Route path="/lobby/join/:code/*" element={
          <JoinHandler onJoin={joinLobby} lobby={lobby} match={match} error={error} />
        } />

        <Route path="/lobby/:id" element={
          <LobbyWrapper
            lobby={lobby}
            modes={modes}
            ownPlayerIds={ownPlayerIds}
            isSpectator={isSpectator}
            isHost={isHost}
            startMatch={() => { void unlockEffectSound(); startMatch(); }}
            joinLobby={joinLobby}
            leaveMatch={leaveWithCamera}
            ipadCamera={ipadAction}
            updateSettings={updateSettings}
            addLocalPlayer={addLocalPlayer}
            removePlayer={removePlayer}
            reorderPlayer={reorderPlayer}
            navigate={navigate}
            error={error}
          />
        } />

        <Route path="/match/:id" element={
          <MatchWrapper
            cameraPicker={boardCameraPicker}
            cameraSelection={selectedCameraKey}
            remotePreview={remotePreview}
            boardCameraControl={matchCamera}
            effectHost={mountBoardEffectHost}
            connected={connected}
            match={match}
            view={view}
            standings={standings}
            panel={panel}
            ownPlayerIds={ownPlayerIds}
            isSpectator={isSpectator}
            addDart={addDart}
            correctDart={correctDart}
            setDartSlot={setDartSlot}
            confirmBoardEmpty={confirmBoardEmpty}
            visitHistoryOpen={Boolean(showVisitHistory && visitHistoryMatchId === visibleMatch?.id)}
            onCloseVisitHistory={() => setVisitHistoryMatchId(null)}
            dismissError={dismissError}
            deleteDart={deleteDart}
            undoDart={undoDart}
            submitVisit={view?.checkout ? () => setReviewedCheckout(null) : submitVisit}
            submitPending={submitPending}
            onVoteRematch={voteRematch}
            evidence={evidenceImages}
            evidenceTips={evidence.imageTips}
            evidenceHistory={evidence.historyImages}
            liveFeed={liveFeed}
            straightenVideo={selectedCameraKey?false:straightenVideo}
            videoOffers={videoFeeds}
            onAcceptVideo={feed.accept}
            onDeclineVideo={feed.decline}
            navigate={navigate}
            error={error}
          />
        } />

        <Route path="/spectate/:id" element={
          <SpectateWrapper spectate={spectate} connected={connected} connectionGeneration={connectionGeneration} lobby={lobby} match={match} view={view} standings={standings} panel={panel} modes={modes} leaveMatch={leaveMatch} navigate={navigate} error={error} evidence={evidenceImages} liveFeed={liveFeed} straightenVideo={straightenVideo} videoOffers={videoFeeds} onAcceptVideo={feed.accept} onDeclineVideo={feed.decline} />
        } />

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </AppShell.Main>
      {deviceSettingsOpen && <Modal opened centered title="Kameras" size="md" onClose={() => setDeviceSettingsOpen(false)}
        closeButtonProps={{ 'aria-label': 'Kameras schließen' }}>
        <Stack>
          <Text size="sm" c="dimmed">Kameras verbinden, für diese Spielanzeige aktivieren und ihre Medienfreigabe verwalten.
            Die Ansicht und Einstellungen einer einzelnen Kamera wählst du während der Partie an der Board-Karte.</Text>
          {cameraInBoard && selectedCameraKey && <Button variant="default" disabled={!selectedCameraOnline} onClick={() => {
            setDeviceSettingsOpen(false);
            setCameraControlOpen(true);
          }}>Einstellungen für {selectedCameraName}</Button>}
          {ipadAction && (!cameraInBoard || !ipadEnabled) && <Button variant="light" disabled={ipadAction.disabled} onClick={() => {
            setDeviceSettingsOpen(false);
            ipadAction.onClick();
          }}>{ipadAction.label}</Button>}
          {cameraOptions}
          {connected && disconnectTarget && <Button variant="default" color="red"
            aria-label={'Kamera trennen: ' + disconnectTarget.label} onClick={() => {
              setDeviceSettingsOpen(false);
              setDisconnectCamera(disconnectTarget);
            }}>Kamera trennen: {disconnectTarget.label}</Button>}
        </Stack>
      </Modal>}
      {cameraControlOpen&&selectedCameraKey&&<RemoteCameraPanel key={selectedCameraId??'local'} label={selectedCameraName}
        state={selectedCameraId?cameraControl.values[selectedCameraId]?.state:undefined} busy={selectedCameraId?cameraControl.values[selectedCameraId]?.busy??false:false}
        error={selectedCameraId?cameraControl.values[selectedCameraId]?.error:undefined} online={selectedCameraOnline} feed={selectedFeed}
        stream={selectedCameraKey==='local'?boardCameraState.stream:undefined} calibrationCanvas={selectedCameraKey==='local'?boardCameraState.calibrationCanvas:undefined}
        onAction={action=>selectedCameraId&&cameraControl.request(selectedCameraId,action)} onClose={closeCameraControl}
        onCamera={active=>selectedCameraId&&devices.setCamera(selectedCameraId,active)}/> }
      {disconnectCamera && <Modal opened centered title="Kamera trennen?" size="sm" zIndex={450}
        closeButtonProps={{ 'aria-label': 'Schließen' }} onClose={() => setDisconnectCamera(null)}>
        <Stack>
          <Text size="sm">{disconnectCamera.label}. Die Partie läuft weiter.</Text>
          <Group justify="flex-end">
            <Button variant="default" data-autofocus onClick={() => setDisconnectCamera(null)}>Nein</Button>
            <Button color="red" onClick={() => {
              if (disconnectCamera.deviceId === null) stopIpadCamera();
              else devices.setCamera(disconnectCamera.deviceId, false);
              setDisconnectCamera(null);
            }}>Ja, trennen</Button>
          </Group>
        </Stack>
      </Modal>}
      {checkout && visibleMatch && checkoutEffectComplete === checkout.key && reviewedCheckout !== checkout.key &&
        <CheckoutRoundDialog match={visibleMatch} checkout={checkout} pending={submitPending || !connected}
          onReview={() => setReviewedCheckout(checkout.key)} onNext={submitVisit}
          onEnd={() => { finishAfterCheckout.current = { matchId: visibleMatch.id, leg: checkout.leg }; submitVisit(); }} />}
      {confirmExit && exitMatchId === visibleMatch.id && (
        <Modal opened centered title="Spiel beenden?" onClose={() => setExitMatchId(null)} closeButtonProps={{ 'aria-label': 'Schließen' }}>
          <Stack>
            <Text>Die laufende Partie wird abgebrochen. Sie zählt für niemanden als Sieg oder Niederlage.</Text>
            <Group justify="flex-end">
              <Button variant="default" data-autofocus onClick={() => setExitMatchId(null)}>Weiterspielen</Button>
              <Button color="red" onClick={leaveVisibleMatch}>Partie beenden</Button>
            </Group>
          </Stack>
        </Modal>
      )}
      <MediaDebugPanel media={media} evidenceTimings={evidence.timings} feed={displayFeed} />
      {visibleMatch && mediaSettingUp && (
        <Overlay fixed zIndex={500} backgroundOpacity={1} color="var(--dartbrain-app-bg)"
          style={{ top: 'var(--app-shell-header-height)' }} data-testid="media-setup-overlay">
          <Center h="100%">
            <Stack align="center">
              <Loader color="gray" />
              <Text fz="lg" fw={500}>Setting up match…</Text>
            </Stack>
          </Center>
        </Overlay>
      )}
      {visibleMatch && !mediaSettingUp && pendingVideoOffer && (
        <VideoOfferDialog
          feedId={pendingVideoOffer.feedId}
          label={pendingVideoOffer.label}
          onAccept={feed.accept}
          onDecline={feed.decline}
        />
      )}
    </AppShell>
  );
}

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

function LobbyWrapper({ lobby, modes, ownPlayerIds, isSpectator, isHost, startMatch, joinLobby, leaveMatch, ipadCamera, updateSettings, addLocalPlayer, removePlayer, reorderPlayer, navigate, error }: LobbyWrapperProps) {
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
      error={error}
      onLeave={() => { leaveMatch(); navigate('/'); }}
      onUpdateSettings={updateSettings}
      onAddLocalPlayer={addLocalPlayer}
      onRemovePlayer={removePlayer}
      onReorderPlayer={reorderPlayer}
    />
  );
}

interface MatchWrapperProps {
  cameraPicker?:ReactNode;
  cameraSelection?:string|null;
  remotePreview?: RemoteBoardPreview;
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
  dismissError: () => void;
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

function MatchWrapper({ cameraPicker,cameraSelection,remotePreview,connected, match, view, standings, panel, ownPlayerIds, isSpectator, evidence, evidenceTips, evidenceHistory, liveFeed, straightenVideo, videoOffers, onAcceptVideo, onDeclineVideo, addDart, correctDart, setDartSlot, confirmBoardEmpty, deleteDart, undoDart, submitVisit, submitPending, onVoteRematch, navigate, error, boardCameraControl, effectHost, visitHistoryOpen, onCloseVisitHistory, dismissError }: MatchWrapperProps) {
  useNavigationGuard(match, error, navigate, 8000, !connected && !!loadReconnectInfo());

  if (!match || !view || !standings) return <LoadingRoute label="Loading match…" />;
  return (
    <>
      {!connected && <Alert color="yellow" role="status">Verbindung unterbrochen. Die Partie wird fortgesetzt, sobald der Server wieder erreichbar ist.</Alert>}
      {error && <Alert color="orange" withCloseButton closeButtonLabel="Meldung schließen" onClose={dismissError}>{error}</Alert>}
      <div inert={!connected} data-pending-checkout={view?.checkout ? 'true' : undefined}>
        <MatchScreen
          key={match.id}
          cameraPicker={cameraPicker}
          cameraSelection={cameraSelection}
          remotePreview={remotePreview}
          boardCameraControl={boardCameraControl}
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

function SpectateWrapper({ spectate, connected, connectionGeneration, lobby, match, view, standings, panel, modes, leaveMatch, navigate, error, evidence, liveFeed, straightenVideo, videoOffers, onAcceptVideo, onDeclineVideo }: SpectateWrapperProps) {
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
