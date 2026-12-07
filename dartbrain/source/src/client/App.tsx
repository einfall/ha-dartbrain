import { AppNotification } from './components/AppNotifications';
import { BoardRecognitionNotices, CameraRecognitionNotifications } from './components/CameraRecognitionNotifications';
import { LobbyWrapper,MatchWrapper,SpectateWrapper } from './components/AppRoutes';
import { CheckoutRoundDialog } from './components/CheckoutRoundDialog';
import { CameraCheckoutDialog } from './components/CameraCheckoutDialog';
import {useCameraControl} from './hooks/useCameraControl';
import {usePrivateCameraPreview} from './hooks/usePrivateCameraPreview';
import {BoardCameraPicker} from './components/BoardCameraPicker';
import {CameraControls} from './components/RemoteCameraPanel';
import {CamerasMenu, COLLECTION_CAMERA_TAB} from './components/CamerasMenu';
import {CollectionTrainingPanel} from './components/dartbrain/CollectionTrainingPanel';
import {CollectionModal as Modal} from './components/dartbrain/CollectionModal';
import type {CameraControlStateMessage} from '../shared/cameraControl';
import { Routes, Route, Navigate, matchPath, useLocation, useNavigate, type Location } from 'react-router';
import { useCallback, useEffect, useRef, useState, type RefCallback } from 'react';
import { AppShell, Button, Center, Group, Loader, Overlay, Stack, Text, TextInput } from '@mantine/core';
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
import { HomePage } from './pages/HomePage';
import { JoinHandler } from './pages/JoinHandler';
import { TopBar } from './components/TopBar';
import { GameGuidePage } from './components/GameGuidePage';
import { DartBrainSettings } from './components/dartbrain/DartBrainSettings';
import { SettingsLayoutControls } from './components/SettingsLayoutControls';
import { PlayerProfiles, PlayerStatisticsPage } from './components/profiles/PlayerProfiles';
import { CameraDeviceOptions, DeviceBox } from './components/CameraDeviceOptions';
import { IpadCameraPanel, type BoardCameraControl, type BoardCameraState, type IpadCameraAction } from './components/IpadCameraPanel';
import { loadDeviceName, loadSettings, saveDeviceName } from './lib/scorerStorage';
import { playPreference, usePlayPreference } from './lib/playPreferences';
import { loadReconnectInfo } from './lib/ws';
import { cameraDiagnostic } from './lib/cameraDiagnostics';
import type { BoardClearStateMessage, ServerMessage } from '../shared/protocol';
import type { ControlMessage } from '../shared/media';
import { boardCount } from '../shared/types';
import { turnKeyOf } from '../shared/matchFormat';
import { modeBans } from '../shared/settings';
import { CONFIG_DEFAULTS } from '../shared/config';

const CAMERA_OFF: BoardCameraState = { status: 'off', stream: null };

export function App() {
  // undefined follows accepted public game video; null explicitly keeps the graphical board.
  // Physical device IDs remain private camera selections owned by this display.
  const [selectedCameraKey,setSelectedCameraKey]=useState<string|null|undefined>(undefined);
  const [settingsCameraKey,setSettingsCameraKey]=useState('local');
  const [cameraRequested, setCameraRequested] = useState(false);
  const [boardCameraState, setBoardCameraState] = useState<BoardCameraState>(CAMERA_OFF);
  const [deviceName, setDeviceName] = useState(loadDeviceName);
  const [deviceSettingsOpen, setDeviceSettingsOpen] = useState(false);
  const [disconnectCamera, setDisconnectCamera] = useState<{ deviceId: string | null; label: string } | null>(null);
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
  }, []);
  const location = useLocation();
  const settingsPage = Boolean(matchPath('/settings', location.pathname));
  const guidePage = Boolean(matchPath('/guide', location.pathname));
  const subpage = settingsPage || guidePage;
  const subpageState = subpage ? location.state as { returnToPrevious?: boolean; background?: Location } | null : null;
  const background = subpageState?.background;
  const { pathname } = background ?? location;
  // Scoring devices and media both share the match socket, but the socket is created inside
  // useMatch. The refs are what let them be introduced without any of them owning the other.
  const devicesHandler = useRef<((msg: ServerMessage) => void) | null>(null);
  const cameraControlHandler=useRef<((message:CameraControlStateMessage)=>void)|null>(null);
  const privatePreviewHandler=useRef<((message:ServerMessage)=>void)|null>(null);
  const mediaHandler = useRef<((msg: ServerMessage) => void) | null>(null);
  const localCheckoutMatchId = useRef<string | null>(null);
  const [boardClear, setBoardClear] = useState<BoardClearStateMessage | null>(null);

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
    if (msg.type === 'board_clear_state') setBoardClear(msg);
    if (msg.type === 'seat_taken_over' || msg.type === 'match_closed' || msg.type === 'lobby_abandoned') stopIpadCamera();
    if(msg.type==='camera_control_state')cameraControlHandler.current?.(msg);
    privatePreviewHandler.current?.(msg);
    devicesHandler.current?.(msg);
    mediaHandler.current?.(msg);
    // Let the committed leg event announce a camera checkout after the player's review.
    const deferCaller = msg.type === 'dart_hit' && msg.hit.checkout && msg.hit.source === 'camera'
      && msg.hit.match_id === localCheckoutMatchId.current && playPreference('confirmCameraCheckout');
    handleEffectMessage(msg, Boolean(deferCaller));
  });
  localCheckoutMatchId.current = match?.localMatch && match.settings.mode === 'x01' ? match.id : null;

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
  const cameraInBoard = pathname.startsWith('/match/') && !!match && !isSpectator;
  useEffect(() => {
    if (!cameraInBoard || !localMatch || match?.status !== 'in_progress' || !connected || autoCameraMatch.current === match.id) return;
    autoCameraMatch.current = match.id;
    if (playPreference('autoCamera') && loadSettings().camera) {
      setCameraRequested(true);
      cameraDiagnostic('ipad.auto-start');
    }
  }, [cameraInBoard, localMatch, match?.id, match?.status, connected]);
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
    setSettingsCameraKey('local');
    setDeviceSettingsOpen(true);
  };
  const defaultMatchCamera: BoardCameraControl | undefined = cameraInBoard ? {
    ...(ipadEnabled ? boardCameraState : CAMERA_OFF), onSettings: openBoardCamera,
  } : undefined;
  const ipadAction: IpadCameraAction | undefined = cameraAllowed ? {
    label: ipadEnabled ? 'Kamera dieses Geräts anzeigen' : 'USB-Kamera auf diesem Gerät verwenden',
    onClick: openBoardCamera,
    disabled: !ipadEnabled && !connected,
  } : undefined;
  const selectedCameraId=selectedCameraKey==='local'?integrated.identity?.deviceId??null:selectedCameraKey??null;
  const settingsCameraId=settingsCameraKey===COLLECTION_CAMERA_TAB?null:settingsCameraKey==='local'?integrated.identity?.deviceId??null:settingsCameraKey;
  const leaveWithCamera = () => { stopIpadCamera(); leaveMatch(); };

  const [wantsMedia, setWantsMedia] = useState(() => loadMediaEnabled());
  // Purely how a received board is drawn, so it is held beside the media switches but reaches only
  // the board itself — nothing about it is declared, sent, or asked of a camera.
  const [straightenVideo, setStraightenVideo] = useState(() => loadStraightenVideo());
  // Which of this tab's claimed devices publishes this player's board as live video. Stills need no
  // nomination: every scorer of ours with a camera on may be asked for one.
  const [boardCamera, setBoardCamera] = useState(() => loadBoardCamera());
  // Keep the nominated public board camera when sharing is off; choosing it never enables sharing.
  const changeBoardCamera = useCallback((deviceId: string | null) => {
    setBoardCamera(saveBoardCamera(deviceId));
  }, []);
  // Whose visit is on screen — the thrower's, whoever that is. Only they may ask a camera for dart
  // evidence or direct their own feed.
  const currentPlayer = match?.players[match.currentPlayerIndex];
  const isThrower = !isSpectator && match?.status === 'in_progress'
    && ownPlayerIds.includes(currentPlayer?.id ?? '');
  const manualTurn = isThrower && match ? turnKeyOf(match) : null;
  const ownPlayer = match?.players.find(player => ownPlayerIds.includes(player.id));
  const manualBoard = ownPlayer?.boardId ?? ownPlayer?.id;
  const manualScoring = Boolean(manualBoard && match?.manualScoringBoards?.includes(manualBoard));
  const [manualEntryTurn, setManualEntryTurn] = useState<string | null>(null);
  useEffect(() => { setManualEntryTurn(null); }, [manualTurn]);
  const openManualEntry = () => {
    if (!connected || !manualTurn) return;
    setManualEntryTurn(manualTurn);
    if (!manualScoring) send({ type: 'set_manual_scoring', manual: true, expectedTurn: manualTurn });
  };
  const resumeCameraScoring = () => {
    if (!connected || !manualTurn || !manualScoring) return;
    setManualEntryTurn(null);
    send({ type: 'set_manual_scoring', manual: false, expectedTurn: manualTurn });
  };

  const evidenceHandler = useRef<((from: string, message: ControlMessage, payload?: Uint8Array) => void) | null>(null);
  const feedHandler = useRef<((from: string, message: ControlMessage) => void) | null>(null);
  const feedMedia = useRef<((from: string, data: ArrayBuffer) => void) | null>(null);
  const media = useMediaMesh(send, connected, {
    tier: wantsMedia ? 'video' : 'disabled',
    shareMedia:wantsMedia,
    // A match with more than two boards is never given a session, so joining one would only build
    // peer machinery for a roster that is never coming. Respected here as well as enforced there.
    // This is now the only thing `mediaDisabled` does on the client: the screen no longer announces
    // it, because there is nothing there to look wrong — no feed is offered and none is missing.
    matchId: match?.status === 'in_progress' && !mediaDisabled ? match.id : null,
    declarationVersion: roomGeneration,
    declarationReady: devices.claimsReady,
    boardCamera:wantsMedia?boardCamera:null,
    previewCamera:null,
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
  const displayFeed = { ...feed, feeds: videoFeeds };

  const currentBoardId = match?.players.find((p) => p.id === (match.currentVisit?.playerId ?? currentPlayer?.id))?.boardId ?? null;
  const awaitingBoardClear = !!currentBoardId && Boolean(match?.cameraBoardsAwaitingClear?.includes(currentBoardId));
  const boardClearTurn = cameraInBoard && !subpage && connected && awaitingBoardClear && !manualScoring ? manualTurn : null;
  useEffect(() => {
    if (!boardClearTurn) {
      setBoardClear(null);
      return;
    }
    const readBoardClear = () => send({ type: 'read_board_clear', turn: boardClearTurn });
    readBoardClear();
    const timer = window.setInterval(readBoardClear, 1500);
    return () => window.clearInterval(timer);
  }, [boardClearTurn, send]);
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
  const previewTargets=[...new Set([
    ...(cameraInBoard&&selectedCameraKey&&selectedCameraKey!=='local'?[selectedCameraKey]:[]),
    ...(deviceSettingsOpen&&settingsCameraKey!=='local'&&settingsCameraKey!==COLLECTION_CAMERA_TAB?[settingsCameraKey]:[]),
  ])].filter(id=>devices.devices.some(device=>device.deviceId===id&&device.active&&device.online));
  const privatePreview=usePrivateCameraPreview({send,connected,targets:previewTargets,iceServers:media.config?.iceServers});
  privatePreviewHandler.current=privatePreview.handleMessage;
  const selectedPrivatePreview=selectedCameraKey&&selectedCameraKey!=='local'?privatePreview.feeds[selectedCameraKey]:undefined;
  const liveFeed=selectedCameraKey?null:opponentLiveFeed;
  const acceptPublicVideo=(feedId:string)=>{
    feed.accept(feedId);
    setSelectedCameraKey(undefined);
  };
  const livePreviewIds=Object.entries(privatePreview.feeds).filter(([,feed])=>feed.status==='live').map(([id])=>id);
  const cameraControl=useCameraControl(send,connected,[...(deviceSettingsOpen&&settingsCameraId?[settingsCameraId]:[]),...(cameraInBoard&&selectedCameraKey&&selectedCameraKey!=='local'&&selectedCameraId?[selectedCameraId]:[])],livePreviewIds);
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
  const openSubpage = (path: '/settings' | '/guide') => {
    if (path === '/settings' ? settingsPage : guidePage) return;
    navigate(path, { state: { returnToPrevious: true, background: background ?? (subpage ? undefined : location) } });
  };
  const closeSubpage = () => {
    if (subpageState?.returnToPrevious) navigate(-1);
    else navigate('/', { replace: true });
  };
  useEffect(() => {
    if (subpage) window.scrollTo({ top: 0, behavior: 'instant' });
  }, [subpage, location.pathname]);
  const matchRoute = matchPath('/match/:id', pathname) ?? matchPath('/spectate/:id', pathname);
  const visibleMatch = match && matchRoute?.params.id === match.id ? match : null;
  const showVisitHistory = !isSpectator && visibleMatch?.settings.mode === 'x01' && visibleMatch.status === 'in_progress';
  const hideMatchExit = !!visibleMatch?.localMatch && visibleMatch.status === 'in_progress' && !isSpectator;
  const [checkoutEffectComplete, setCheckoutEffectComplete] = useState<string | null>(null);
  const [reviewedCheckout, setReviewedCheckout] = useState<string | null>(null);
  const [confirmedCheckout, setConfirmedCheckout] = useState<string | null>(null);
  const checkout = visibleMatch && !isSpectator && ownPlayerIds.includes(view?.checkout?.winnerId ?? '') ? view?.checkout : undefined;
  const confirmCameraCheckout = usePlayPreference('confirmCameraCheckout');
  const needsCheckoutConfirmation = Boolean(confirmCameraCheckout && checkout && confirmedCheckout !== checkout.key
    && checkout.visit.darts.some(dart => dart.id === checkout.winningDartId && dart.detection));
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
    leaveWithCamera();
    if (!visibleMatch?.localMatch || isSpectator) navigate('/');
  };
  const goHome = () => {
    pendingHomeNavigation.current = null;
    if (pathname === '/' && !subpage) return;
    if (cameraInBoard && ipadEnabled && match) parkedCameraMatch.current = match.id;
    if (isSpectator) leaveMatch();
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
    if (subpage || !match || match.status !== 'in_progress') return;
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
  }, [match, isSpectator, navigate, subpage]);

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
  const selectedDevice=devices.devices.find(d=>d.deviceId===selectedCameraId);
  const detectedCameraName = boardCameraState.cameraName || loadSettings().camera;
  const localCameraName = deviceName.trim() || detectedCameraName || 'Dieses Gerät';
  const selectedCameraName=selectedCameraKey==='local'?localCameraName:selectedDevice?.label??'Ausgewählte Kamera';
  const settingsDevice=devices.devices.find(device=>device.deviceId===settingsCameraId);
  const settingsPrivatePreview=settingsCameraKey!=='local'?privatePreview.feeds[settingsCameraKey]:undefined;
  const settingsEntry=settingsCameraId?cameraControl.values[settingsCameraId]:undefined;
  const settingsLabel=settingsCameraKey==='local'?localCameraName:settingsDevice?.label??'Kamera';
  const settingsOnline=connected&&(settingsCameraKey==='local'?Boolean(integrated.identity):Boolean(settingsDevice?.active&&settingsDevice.online));
  const closeCameras=()=>{
    if(settingsCameraId)cameraControl.request(settingsCameraId,{kind:'calibration_cancel'});
    setDeviceSettingsOpen(false);
  };
  const selectSettingsCamera=(id:string)=>{
    if(id===settingsCameraKey)return;
    if(settingsCameraId)cameraControl.request(settingsCameraId,{kind:'calibration_cancel'});
    setSettingsCameraKey(id);
  };
  const openCameras=()=>{
    setSettingsCameraKey(selectedCameraKey??(cameraAllowed?'local':devices.devices[0]?.deviceId??'local'));
    setDeviceSettingsOpen(true);
  };
  const selectCamera=(id:string|null|undefined)=>{
    setSelectedCameraKey(id);
    if(id==='local'&&!ipadEnabled)setCameraRequested(true);
  };
  useEffect(()=>{if(!cameraInBoard)setSelectedCameraKey(undefined);},[cameraInBoard]);
  const cameraChoices=[...(cameraAllowed?[{id:'local',label:localCameraName,available:connected}]:[]),
    ...devices.devices.filter(d=>d.deviceId!==integrated.identity?.deviceId).map(d=>({id:d.deviceId,label:d.label,displayLabel:cameraControl.values[d.deviceId]?.state?.cameraLabel?d.label+' · '+cameraControl.values[d.deviceId].state!.cameraLabel:d.label,available:d.active&&d.online,reason:!d.active?'Auf diesem Gerät nicht aktiv':!d.online?'Gerät offline':undefined}))];
  const cameraMenuTabs=[...(cameraAllowed||ipadEnabled?[{id:'local',label:localCameraName}]:[]),...devices.devices.filter(device=>device.deviceId!==integrated.identity?.deviceId).map(device=>({id:device.deviceId,label:device.label}))];
  const cameraMenuTabIds=cameraMenuTabs.map(tab=>tab.id).join(',');
  useEffect(()=>{
    if(deviceSettingsOpen&&settingsCameraKey!==COLLECTION_CAMERA_TAB&&cameraMenuTabs.length&&!cameraMenuTabs.some(tab=>tab.id===settingsCameraKey))setSettingsCameraKey(cameraMenuTabs[0].id);
  },[deviceSettingsOpen,settingsCameraKey,cameraMenuTabIds]);
  const connectedCameraCount=activeCameras.length+(ipadEnabled&&boardCameraState.stream?.getVideoTracks().some(track=>track.readyState==='live')&&!activeCameras.some(camera=>camera.deviceId===integrated.identity?.deviceId)?1:0);
  const publicView=videoFeeds.some(candidate=>!candidate.own&&candidate.choice==='accepted')?{
    label:'Livebild im Spiel',
    displayLabel:opponentLiveFeed?.status==='live'?'Livebild · '+(opponentLiveFeed.label??'Spielkamera'):'Grafische Scheibe',
  }:undefined;
  const boardCameraPicker=cameraInBoard?<BoardCameraPicker choices={cameraChoices} selected={selectedCameraKey} publicView={publicView}
    cameraCount={connectedCameraCount} onSelect={selectCamera} onManage={openCameras}/>:undefined;
  const remoteActive=selectedCameraKey&&selectedCameraKey!=='local'?(cameraControl.values[selectedCameraKey]?.state?.cameraActive??selectedDevice?.cameraActive??false):false;
  const remotePreview=remoteActive&&selectedCameraKey?cameraControl.values[selectedCameraKey]?.state?.previewFrame:undefined;
  const selectedCameraSettings = remoteActive && selectedCameraKey ? cameraControl.values[selectedCameraKey]?.state?.settings : undefined;
  const matchCamera=selectedCameraKey&&selectedCameraKey!=='local'?{
    status:(!remoteActive?'off':selectedDevice?.cameraError?'error':selectedPrivatePreview?.status==='live'||remotePreview&&Date.now()-remotePreview.capturedAt<5000?'ready':selectedDevice?.online?'searching':'off') as BoardCameraState['status'],
    stream:null,label:selectedCameraName,scoring:Boolean(selectedDevice?.active&&selectedDevice.online&&remoteActive),message:selectedDevice?.cameraError,onSettings:openCameras,
    recognitionModels: selectedCameraSettings ? { model: selectedCameraSettings.model, tipDetector: selectedCameraSettings.detectorState } : undefined,
  }:selectedCameraKey==='local'&&defaultMatchCamera?{...defaultMatchCamera,label:localCameraName,onSettings:openCameras}:defaultMatchCamera;
  const cameraOptions = <CameraDeviceOptions connected={connected} pairing={devices.pairing} devices={devices.devices}
    media={media.config?.enabled ? wantsMedia : null} onMediaChange={next => setWantsMedia(saveMediaEnabled(next))}
    boardCamera={boardCamera} onBoardCameraChange={changeBoardCamera} onStartPairing={devices.startPairing}
    onGrab={devices.grab} onRelease={devices.release} onForget={devices.forget}
    onSetCamera={devices.setCamera} onPowerOff={devices.powerOff} />;

  return (
    <Modal.Stack><AppShell header={{ height: 52 }} padding={0} className="app-main">
      <TopBar
        home={location.pathname === '/'}
        onHome={goHome}
        onOpenSettings={() => openSubpage('/settings')}
        matchHeader={!subpage && visibleMatch && view ? {
          spectator: isSpectator,
          exitLabel: isSpectator ? 'Beobachtung beenden' : visibleMatch.status === 'finished' ? 'Exit' : 'Leave',
          onExit: hideMatchExit ? undefined : leaveVisibleMatch,
          onOpenVisitHistory: showVisitHistory ? () => setVisitHistoryMatchId(visibleMatch.id) : undefined,
        } : undefined}
        connected={connected}
        pairedCount={devices.devices.length}
        pairing={devices.pairing}
        pairingCode={devices.pairingCode}
        onRequestPairingCode={devices.requestPairingCode}
        onCancelPairing={devices.cancelPairing}
      />
      <HitEffects matchId={visibleMatch?.id ?? null} ownPlayerIds={isSpectator ? [] : ownPlayerIds}
        connectionGeneration={connectionGeneration} boardHost={boardEffectHost} checkout={needsCheckoutConfirmation ? undefined : checkout}
        onCheckoutComplete={setCheckoutEffectComplete} />
      <AppNotification message={cameraInBoard && !manualScoring && boardCameraState.status === 'error' ? boardCameraState.message : null}
        title="Wurferkennung" actionLabel={manualTurn && connected ? 'Manuell werten' : undefined} onAction={openManualEntry} />
      <CameraRecognitionNotifications devices={devices.devices} enabled={cameraInBoard && connected && devices.claimsReady}
        manual={manualScoring} onManual={manualTurn && !manualScoring ? openManualEntry : undefined} />
      <AppNotification message={error} title="Spielmeldung" onClose={dismissError} />
      <AppNotification message={notice} title="Partie" color="yellow" role="status" />
      <AppShell.Main>
      {ipadEnabled && <IpadCameraPanel
        identity={integrated.identity}
        name={localCameraName}
        stillSource={ipadStills}
        awaitingBoardClear={awaitingBoardClear}
        controlsOnly
        settingsRequest={0}
        cameraOptions={cameraOptions}
        onRequestDisconnect={() => setDisconnectCamera({ deviceId: null, label: localCameraName })}
        onBoardCameraChange={setBoardCameraState}
        error={secure ? integrated.error : 'Öffne die lokale HTTPS-Adresse deines DartBrain-Servers, damit Safari auf die Kamera zugreifen kann.'}
        onStop={stopIpadCamera}
      />}
      {checkout && reviewedCheckout === checkout.key && <Group p="xs" justify="center">
        <Button onClick={() => setReviewedCheckout(null)}>{needsCheckoutConfirmation ? 'Checkout prüfen' : 'Rundenübersicht öffnen'}</Button>
      </Group>}
      {/* Keep the game and its layout editor registered while a full-page tool is open. */}
      {(!subpage || background) && <div className={subpage ? 'app-background-page' : undefined}
        style={subpage ? undefined : { display: 'contents' }} inert={subpage} aria-hidden={subpage || undefined}>
      <Routes location={background ?? location}>
        <Route path="/" element={
          <HomePage
            onOpenSettings={() => openSubpage('/settings')}
            onOpenGuide={() => openSubpage('/guide')}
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
            connected={connected}
            cameraStatus={boardCameraState.status}
            cameraConnected={Boolean(boardCameraState.stream)}
            remoteCameraConnected={activeCameras.length > 0}
            notice={null}
            error={null}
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
            manualInput={{
              active: manualScoring,
              cameraAvailable: activeCameras.length > 0,
              requestedTurn: manualEntryTurn,
              open: openManualEntry,
              close: () => setManualEntryTurn(null),
              resume: resumeCameraScoring,
            }}
            cameraPicker={boardCameraPicker}
            cameraSelection={selectedCameraKey}
            privatePreview={remoteActive?selectedPrivatePreview:undefined}
            cameraSourceKey={selectedCameraId ? cameraControl.values[selectedCameraId]?.state?.cameraDeviceId : undefined}
            remotePreview={remotePreview}
            boardCameraControl={matchCamera}
            boardClearCameras={boardClearTurn && boardClear?.turn === boardClearTurn ? boardClear.cameras : undefined}
            cameraRecognition={cameraInBoard && connected && devices.claimsReady && !manualScoring && devices.recognitionWarnings.length > 0
              ? <BoardRecognitionNotices warnings={devices.recognitionWarnings} /> : undefined}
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
            onAcceptVideo={acceptPublicVideo}
            onDeclineVideo={feed.decline}
            navigate={navigate}
            error={error}
          />
        } />

        <Route path="/spectate/:id" element={
          <SpectateWrapper spectate={spectate} connected={connected} connectionGeneration={connectionGeneration} lobby={lobby} match={match} view={view} standings={standings} panel={panel} modes={modes} leaveMatch={leaveMatch} navigate={navigate} error={error} evidence={evidenceImages} liveFeed={liveFeed} straightenVideo={straightenVideo} videoOffers={videoFeeds} onAcceptVideo={acceptPublicVideo} onDeclineVideo={feed.decline} />
        } />

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </div>}
      {settingsPage && <DartBrainSettings onClose={closeSubpage} ipadCamera={ipadAction}
        onOpenCameras={openCameras}
        layoutControls={<SettingsLayoutControls onOpenGuide={() => openSubpage('/guide')} straightenVideo={straightenVideo}
          onStraightenVideoChange={next => setStraightenVideo(saveStraightenVideo(next))} />} />}
      {guidePage && <GameGuidePage onBack={closeSubpage} />}
      </AppShell.Main>
      {deviceSettingsOpen && <CamerasMenu
        tabs={cameraMenuTabs}
        selected={settingsCameraKey} onSelect={selectSettingsCamera} onClose={closeCameras}
        collection={<CollectionTrainingPanel devices={devices.devices}/>}
        media={media.config?.enabled ? wantsMedia : null} onMediaChange={next=>setWantsMedia(saveMediaEnabled(next))}
        connected={connected} pairing={devices.pairing} onPair={devices.startPairing}
        management={settingsDevice&&settingsCameraKey!=='local'?<DeviceBox key={settingsDevice.deviceId} device={settingsDevice}
          showCameraToggle={false} boardCamera={wantsMedia?boardCamera:null} showBoardCamera={media.config?.enabled??false}
          onBoardCameraChange={on=>changeBoardCamera(on?settingsDevice.deviceId:null)} onGrab={()=>devices.grab(settingsDevice.deviceId)}
          onRelease={()=>devices.release(settingsDevice.deviceId)} onForget={()=>devices.forget(settingsDevice.deviceId)}
          onSetCamera={active=>devices.setCamera(settingsDevice.deviceId,active)} onPowerOff={()=>devices.powerOff(settingsDevice.deviceId)}/>:undefined}>
        {settingsCameraKey === 'local' && <TextInput
          label="Gerätename" description="Ohne eigenen Namen wird der erkannte Kameraname angezeigt."
          placeholder={detectedCameraName || 'Dieses Gerät'} defaultValue={deviceName} maxLength={80}
          onBlur={event => {
            const name = event.currentTarget.value.trim();
            saveDeviceName(name);
            setDeviceName(name);
          }}
          onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
        />}
        {settingsCameraKey==='local'&&!ipadEnabled?<Stack>
          <Text>Die Kamera dieses Geräts ist noch nicht verbunden. Vorschau und Kalibrierung bleiben privat.</Text>
          <Button disabled={!connected||!cameraAllowed} onClick={()=>{void unlockEffectSound();setCameraRequested(true);}}>USB-Kamera auf diesem Gerät verwenden</Button>
        </Stack>:<CameraControls key={settingsCameraId??'local'} label={settingsLabel} state={settingsEntry?.state} busy={settingsEntry?.busy??false}
          error={settingsEntry?.error} online={settingsOnline} privatePreview={settingsPrivatePreview}
          stream={settingsCameraKey==='local'?boardCameraState.stream:undefined}
          calibrationCanvas={settingsCameraKey==='local'?boardCameraState.calibrationCanvas:undefined}
          onAction={action=>settingsCameraId&&cameraControl.request(settingsCameraId,action)}
          onCamera={active=>settingsCameraId&&devices.setCamera(settingsCameraId,active)}/>}
        <AppNotification message={settingsCameraKey==='local' ? (integrated.error??(!secure?'Öffne DartBrain über seine lokale HTTPS-Adresse, damit das Gerät die Kamera freigeben kann.':null)) : null} title="Kamera" />
        {settingsOnline&&settingsEntry?.state?.cameraActive&&<Button variant="default" color="red"
          aria-label={'Kamera trennen: '+settingsLabel} onClick={()=>setDisconnectCamera({deviceId:settingsCameraKey==='local'?null:settingsCameraKey,label:settingsLabel})}>
          Kamera trennen: {settingsLabel}</Button>}
      </CamerasMenu>}
      {disconnectCamera && <Modal stackId="camera-disconnect" opened centered title="Kamera trennen?" size="sm" zIndex={450}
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
      {!subpage && checkout && needsCheckoutConfirmation && reviewedCheckout !== checkout.key &&
        <CameraCheckoutDialog checkout={checkout} connected={connected} onReview={() => setReviewedCheckout(checkout.key)}
          onConfirm={() => setConfirmedCheckout(checkout.key)} />}
      {!subpage && checkout && visibleMatch && !needsCheckoutConfirmation && checkoutEffectComplete === checkout.key && reviewedCheckout !== checkout.key &&
        <CheckoutRoundDialog match={visibleMatch} checkout={checkout} pending={submitPending || !connected}
          onReview={() => setReviewedCheckout(checkout.key)} onNext={submitVisit}
          onEnd={() => { finishAfterCheckout.current = { matchId: visibleMatch.id, leg: checkout.leg }; submitVisit(); }} />}
      <MediaDebugPanel media={media} evidenceTimings={evidence.timings} feed={displayFeed} />
      {!subpage && visibleMatch && mediaSettingUp && (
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
      {!subpage && visibleMatch && !mediaSettingUp && pendingVideoOffer && (
        <VideoOfferDialog
          feedId={pendingVideoOffer.feedId}
          label={pendingVideoOffer.label}
          onAccept={acceptPublicVideo}
          onDecline={feed.decline}
        />
      )}
    </AppShell></Modal.Stack>
  );
}
