import { BoardModelStatus } from '../components/BoardModelStatus';
import type {PrivateCameraPreviewFeed} from '../hooks/usePrivateCameraPreview';
import {usePrivatePreviewBytes} from '../hooks/usePrivatePreviewBytes';
import { ProfileAvatar } from '../components/profiles/AvatarPicker';
import { ProfileStatistics } from '../components/profiles/ProfileStatistics';
import { useEffect, useMemo, useRef, useState, type RefCallback,type ReactNode } from 'react';
import { ActionIcon, Badge, Button, Group, Modal, Paper, SegmentedControl, SimpleGrid, Stack, Text, UnstyledButton } from '@mantine/core';
import { useMediaQuery, useViewportSize } from '@mantine/hooks';
import type { DartThrow, MatchState, ModePanel, ModeView, RematchAnswer } from '../../shared/types';
import { textOf, toneOf } from '../../shared/types';
import { turnKeyOf, type Standings } from '../../shared/matchFormat';
import { liveX01Stats, visitPoints } from '../../shared/x01Stats';
import { dartSlotVersion, type DartSlotTarget } from '../../shared/visitEdits';
import type { VideoFeedId } from '../../shared/media';
import type { BoardClearCameraStatus } from '../../shared/protocol';
import type { VideoFeedView } from '../hooks/useVideoFeed';
import { VisitInput } from '../components/VisitInput';
import { DartDiagnosticCapture } from '../components/DartDiagnosticCapture';
import { DartScorePicker, dartScoreDialogClassNames } from '../components/DartScorePicker';
import { DartScoreDialogTitle } from '../components/DartScoreDialogTitle';
import { CameraIcon, DartboardIcon, DartIcon, StatisticsIcon } from '../components/AppIcons';
import { VisitHistoryDialog, type VisitHistoryEntry } from '../components/VisitHistoryDialog';
import type { RemoteBoardPreview } from '../components/RemoteBoardImage';
import { VirtualBoard } from '../components/VirtualBoard';
import type { BoardCameraControl } from '../components/IpadCameraPanel';
import { BoardCameraStatus } from '../components/BoardCameraStatus';
import { BoardCameraMetrics } from '../components/BoardCameraMetrics';
import { BoardReceiveMetrics } from '../media/boardReceiveMetrics';
import { savePlayPreference, useEffectDisplay, usePlayPreference } from '../lib/playPreferences';
import { RematchPanel } from '../components/RematchPanel';
import { MatchHistory } from '../components/MatchHistory';
import { PlayerLegProgress } from '../components/PlayerLegProgress';
import { PageDots } from '../components/PageDots';
import { modeTextProps } from '../components/modeText';
import { ModePanelBlock } from '../components/ModePanelBlock';
import { AutoFitText } from '../components/AutoFitText';
import { GridBox } from '../layout/GridBox';
import { ResponsiveBoxGrid, type ResponsiveBoxItem } from '../layout/ResponsiveBoxGrid';
import {
  LIVE_MATCH_LAYOUTS,
  PORTRAIT_MATCH_LAYOUTS,
  SUMMARY_MATCH_BOARD_LAYOUTS,
  SUMMARY_MATCH_LAYOUTS,
} from '../layout/frontendLayout';
import './desktop-match.css';

export interface ManualInputControl {
  active: boolean;
  cameraAvailable: boolean;
  requestedTurn: string | null;
  open: () => void;
  close: () => void;
  resume: () => void;
}

const DESKTOP_MATCH_QUERY = '(min-width: 1280px) and (orientation: landscape) and (hover: hover) and (pointer: fine)';

interface MatchScreenProps {
  manualInput?: ManualInputControl;
  cameraPicker?:ReactNode;
  cameraRecognition?: ReactNode;
  cameraSelection?:string|null;
  cameraSourceKey?:string;
  remotePreview?: RemoteBoardPreview;
  privatePreview?: PrivateCameraPreviewFeed;
  match: MatchState;
  view: ModeView;
  standings: Standings;
  panel?: ModePanel;
  onAddDart: (dart: DartThrow) => void;
  onCorrectDart?: (visitId: string, dartId: string, dart: DartThrow, imageTip?: [number, number], imageId?: string) => void;
  onConfirmBoardEmpty?: (expectedTurn:string)=>void;
  onSetDartSlot?: (target: DartSlotTarget, dart: DartThrow | null) => void;
  visitHistoryOpen?: boolean;
  onCloseVisitHistory?: () => void;
  onDeleteDart?: (visitId: string, dartId: string, expected: string) => void;
  onUndoDart: () => void;
  onSubmitVisit: () => void;
  submitPending?: boolean;
  onVoteRematch: (playerId: string, answer: RematchAnswer | 'neutral') => void;
  ownPlayerIds: string[];
  isSpectator: boolean;
  evidence: (string | undefined)[] | null;
  evidenceTips?: ([number, number] | undefined)[];
  evidenceHistory?: Record<string, string>;
  liveFeed: VideoFeedView | null;
  /** This browser's display choice for a remote board. Nothing about it leaves the browser. */
  straightenVideo: boolean;
  videoOffers: readonly VideoFeedView[];
  onAcceptVideo: (feedId: VideoFeedId) => void;
  onDeclineVideo: (feedId: VideoFeedId) => void;
  boardCameraControl?: BoardCameraControl;
  boardClearCameras?: readonly BoardClearCameraStatus[];
  effectHost?: RefCallback<HTMLDivElement>;
}

const HISTORY_ROWS = 12;

function lastCameraDart(darts: readonly DartThrow[] = []) {
  for (let index = darts.length - 1; index >= 0; index--) {
    const dart = darts[index];
    if (!dart.corrected && dart.detection) return dart;
  }
}

export function MatchScreen({
  manualInput,
  cameraRecognition,cameraPicker,cameraSelection,cameraSourceKey,remotePreview,privatePreview,
  match,
  view,
  standings,
  panel,
  onAddDart,
  onCorrectDart,
  onSetDartSlot,
  onConfirmBoardEmpty,
  visitHistoryOpen,
  onCloseVisitHistory,
  onDeleteDart,
  onUndoDart,
  onSubmitVisit,
  submitPending,
  onVoteRematch,
  ownPlayerIds,
  isSpectator,
  evidence,
  evidenceTips,
  evidenceHistory,
  liveFeed,
  straightenVideo,
  videoOffers,
  onAcceptVideo,
  onDeclineVideo,
  boardCameraControl,
  boardClearCameras,
  effectHost,
}: MatchScreenProps) {
  const [confirmEmptyOpen,setConfirmEmptyOpen]=useState(false);
  const desktop = useMediaQuery(DESKTOP_MATCH_QUERY, false, { getInitialValueInEffect: false });
  const viewport = useViewportSize();
  const headlineStyle = modeTextProps(view.headline, { tone: 'accent', weight: 'bold' });
  const boardHeadline = <AutoFitText component="h2" fitHeight={false} grow={false} horizontalAlign="start"
    color={headlineStyle.c} fontWeight={headlineStyle.fw} fontFamily="var(--mantine-font-family-headings)"
    maximumFontSize={desktop ? 26 : 18} minimumFontSize={9} text={textOf(view.headline)} />;
  const currentPlayer = match.players[match.currentPlayerIndex];
  const isMyTurn = !isSpectator && match.status === 'in_progress' && ownPlayerIds.includes(currentPlayer.id);
  const currentDarts = match.currentVisit?.darts ?? [];
  const awaitingClear = match.cameraBoardsAwaitingClear?.includes(currentPlayer.boardId ?? currentPlayer.id) ?? false;
  const visitLocked = match.currentVisit?.locked ?? false;
  const canAddDart = isMyTurn && !visitLocked && currentDarts.length < view.dartsPerVisit && match.status === 'in_progress';

  const over = match.status === 'finished';
  const [historyKey, setHistoryKey] = useState<string | null>(null);
  const [viewedPlayerId, setViewedPlayerId] = useState<string | null>(null);
  const viewed = match.players.find(player => player.id === viewedPlayerId);
  const closeProfile = () => setViewedPlayerId(null);
  const profileDialog = viewed?.profileId && (
    <Modal opened onClose={closeProfile} title="Spielerstatistik" centered size="lg"
      yOffset="clamp(.5rem, 3dvh, 1.5rem)"
      classNames={{ content: 'profile-statistics-dialog', body: 'profile-statistics-dialog__body' }}>
      <ProfileStatistics
        profile={{ id: viewed.profileId, name: viewed.name, avatarId: viewed.avatarId ?? null }}
        onBack={closeProfile}
        live={{ match, playerId: viewed.id, view, standings }}
      />
    </Modal>
  );

  useAutoSubmit({
    enabled: Boolean(view.autoSubmit) && isMyTurn,
    visitKey: turnKeyOf(match),
    onSubmit: onSubmitVisit,
  });
  const liveBoard = liveFeed?.status === 'live' && liveFeed.canvas ? {
    canvas: liveFeed.canvas,
    // Carried rather than read: the geometry belongs to the feed and changes with its frames, so it
    // travels as the getter the feed exposes and not as a value captured by this render.
    restingGeometry: liveFeed.restingGeometry,
    ...(liveFeed.label ? { label: liveFeed.label } : {}),
  } : null;
  const [boardView, setBoardView] = useState<'virtual' | 'camera' | null>(() => {
    try { const saved = localStorage.getItem('dartbrain.boardView'); return saved === 'camera' || saved === 'virtual' ? saved : null; }
    catch { return null; }
  });
  const [nativePresented, setNativePresented] = useState(false);
  const nativeCandidate=privatePreview?.stream&&boardCameraControl?.scoring!==false?privatePreview:undefined;
  const nativePreview=nativeCandidate?.status==='live'&&nativePresented?nativeCandidate:undefined;
  useEffect(() => setNativePresented(false), [nativeCandidate?.stream]);
  const cameraAvailable = Boolean(boardCameraControl?.stream || liveBoard || nativePreview);
  const x01 = match.settings.mode === 'x01' && !over;
  const entries: VisitHistoryEntry[] = x01 && !isSpectator
    ? [...match.legs.map(leg => leg.visits), match.visits].flatMap((visits, leg) =>
      visits.map((visit, index) => ({ key: `${leg}/${index}`, leg, index, visit })))
    : [];
  const reviewedIndex = entries.findIndex(entry => entry.key === historyKey);
  const reviewed = entries[reviewedIndex];
  const previous = entries[reviewed ? reviewedIndex - 1 : entries.length - 1];
  const navigation = x01 ? {
    back: previous ? () => setHistoryKey(previous.key) : undefined,
    forward: reviewed ? () => setHistoryKey(entries[reviewedIndex + 1]?.key ?? null) : undefined,
  } : undefined;
  const visitPlayer = reviewed ? match.players.find(player => player.id === reviewed.visit.playerId) : currentPlayer;
  const visibleDarts = reviewed ? reviewed.visit.recordedDarts ?? reviewed.visit.darts : currentDarts;
  const previousVisit = match.visits.at(-1) ?? match.legs.at(-1)?.visits.at(-1);
  const previousDarts = previousVisit?.recordedDarts ?? previousVisit?.darts;
  const recognitionDart = lastCameraDart(visibleDarts) ?? (reviewed ? undefined : lastCameraDart(previousDarts));
  const turn = turnKeyOf(match);
  const firstSkipped = x01 && onSetDartSlot ? currentDarts.findIndex(dart => dart.unfilled) : -1;
  const canEnterManually = canAddDart || (isMyTurn && firstSkipped >= 0);
  const manualEntryOpen = manualInput?.active && manualInput.requestedTurn === turn && canEnterManually;
  const manualSlot = firstSkipped >= 0 ? firstSkipped : currentDarts.length;
  useEffect(() => {
    if (manualEntryOpen) setHistoryKey(null);
  }, [manualEntryOpen]);
  const enterManualDart = (dart: DartThrow) => {
    if (!manualEntryOpen) return;
    if (x01 && onSetDartSlot) {
      onSetDartSlot({ kind: 'current', turn, slot: manualSlot, expected: dartSlotVersion(currentDarts[manualSlot]) }, dart);
    } else {
      onAddDart(dart);
    }
    manualInput.close();
  };
  const resumeCameraLabel = !manualInput?.cameraAvailable ? 'Verbinde zuerst eine aktive Kamera'
    : currentDarts.length ? 'Schließe zuerst die aktuelle Aufnahme ab' : 'Kamera-Wertung fortsetzen';
  const editSlot = onSetDartSlot && x01 && (reviewed ? ownPlayerIds.includes(reviewed.visit.playerId) : isMyTurn)
    ? (slot: number, expected: string, dart: DartThrow | null) => onSetDartSlot(reviewed
      ? { kind: 'history', leg: reviewed.leg, visit: reviewed.index, matchId: match.id, slot, expected }
      : { kind: 'current', turn, slot, expected }, dart)
    : undefined;
  const automaticCamera=cameraPicker?Boolean(liveBoard):cameraAvailable&&(boardView??(liveBoard?'camera':'virtual'))==='camera';
  const showCamera = !reviewed && (cameraSelection !== undefined ? !!cameraSelection : automaticCamera);
  // A remembered local camera must not cover an accepted public feed in automatic view.
  const displayedLocalStream=showCamera&&!liveBoard?boardCameraControl?.stream:null;
  // A new source starts with placeholders immediately. Source send-side measurements are not
  // receiver measurements, and neither an old canvas nor a previous camera may seed this window.
  const previewTransport = nativePreview ? 'native/'+nativePreview.sessionId : liveBoard ? 'video' : boardCameraControl?.stream ? 'local' : 'jpeg';
  const receiveMetrics = useMemo(() => showCamera ? new BoardReceiveMetrics(Boolean(displayedLocalStream)) : null,
    [showCamera, cameraSelection, cameraSourceKey, displayedLocalStream, liveBoard?.canvas,previewTransport]);
  usePrivatePreviewBytes(receiveMetrics,nativePreview);
  const currentPoints = Number(textOf(view.visitTotal)) || 0;
  const openScoring = view.openScoring ?? (currentDarts.length ? { playerId: currentPlayer.id, points: currentPoints, darts: currentDarts.length } : undefined);
  const autoAdvance = usePlayPreference('advance');
  const effectsEnabled = usePlayPreference('effects');
  const gifDisplay = useEffectDisplay();
  const portrait = useMediaQuery('(orientation: portrait)', false, { getInitialValueInEffect: false });
  const scorePageSize = portrait ? 4 : 3;
  const currentFirst = usePlayPreference('currentPlayerFirst');
  const totals = x01 ? liveX01Stats(match, currentPlayer.id, openScoring) : null;
  const best = x01 ? [...match.legs.flatMap(leg => leg.visits), ...match.visits]
    .filter(visit => visit.playerId === currentPlayer.id).reduce((max, visit) => Math.max(max, visitPoints(visit)), currentPoints) : 0;
  const averages = totals ? { dart: totals.darts ? totals.points / totals.darts : null,
    three: totals.darts ? 3 * totals.points / totals.darts : null, best: totals.darts ? best : null } : undefined;

  if (over) {
    const showBoard = Boolean(effectHost && match.winnerId && effectsEnabled && gifDisplay === 'board');
    const items: ResponsiveBoxItem[] = [
      {
        id: 'result',
        content: (
          <GridBox title="Result">
            <Stack gap="lg" align="stretch">
              {match.winnerId ? (
                <Text fz="xl" c="var(--dartbrain-tone-warning-fg)" fw={700} ta="center">
                  🎯 {match.players.find((player) => player.id === match.winnerId)?.name ?? 'Unknown'} wins!
                </Text>
              ) : (
                <Text fz="xl" c="dimmed" fw={700} ta="center">Match cancelled</Text>
              )}
              <PlayerCards match={match} standings={standings} onProfile={setViewedPlayerId} />
            </Stack>
          </GridBox>
        ),
      },
      {
        id: 'match-history',
        content: <GridBox title="Match history"><MatchHistory match={match} standings={standings} /></GridBox>,
      },
    ];
    if (showBoard) {
      const lastVisit = match.legs.at(-1)?.visits.at(-1);
      items.push({
        id: 'board',
        content: (
          <GridBox title="Board" titlePrefix={<span className="match-header-icon" aria-hidden="true"><DartboardIcon /></span>}
            subtitle={boardHeadline} padding="sm">
            <VirtualBoard darts={lastVisit?.darts ?? []} dartsPerVisit={view.dartsPerVisit}
              onAddDart={onAddDart} disabled effectHost={effectHost} />
          </GridBox>
        ),
      });
    }
    if (!match.apiManaged && !isSpectator && match.departed.length === 0) {
      items.push({
        id: 'rematch',
        content: (
          <GridBox title="Play again?" centered>
            <RematchPanel match={match} ownPlayerIds={ownPlayerIds} onVote={onVoteRematch} />
          </GridBox>
        ),
      });
    }

    return (
      <>
        <ResponsiveBoxGrid
          key="match-summary"
          profile="match-summary"
          defaultLayouts={showBoard ? SUMMARY_MATCH_BOARD_LAYOUTS : SUMMARY_MATCH_LAYOUTS}
          items={items}
        />
        {profileDialog}
      </>
    );
  }

  const scores = x01 && !currentFirst
    ? [...match.players].sort((a, b) => Number(match.departed.includes(a.id)) - Number(match.departed.includes(b.id))
      || liveX01Stats(match, a.id, openScoring).remaining - liveX01Stats(match, b.id, openScoring).remaining)
    : [...match.players.slice(match.currentPlayerIndex), ...match.players.slice(0, match.currentPlayerIndex)];
  const items: ResponsiveBoxItem[] = [
    { id: 'scores', content: <GridBox title="Scores"
      titlePrefix={<span className="match-header-icon" aria-hidden="true"><StatisticsIcon /></span>}
      padding={scores.length > scorePageSize ? 'xs' : 'md'} actions={<Group className="match-scores__actions" gap={6} wrap="nowrap">
      {x01 && <SegmentedControl size="xs" className="match-scores__sort" aria-label="Scores sortieren"
        value={currentFirst ? 'current' : 'best'} data={[
          { label: 'Am Zug', value: 'current' }, { label: 'Bestwert', value: 'best' },
        ]} title="Bestwert zeigt die wenigsten Restpunkte zuerst"
        onChange={value => savePlayPreference('currentPlayerFirst', value === 'current')} />}
      <Badge className="match-scores__player-count" size="sm" variant="light"
        aria-label={`${match.players.length} Spieler`} title={`${match.players.length} Spieler`}
        leftSection={<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
          <circle cx="6" cy="4.7" r="2" /><path d="M2 13v-1a4 4 0 0 1 8 0v1M10 3a2 2 0 0 1 0 4m.8 2a3.1 3.1 0 0 1 3.2 3v1" />
        </svg>}>
        {match.players.length}
      </Badge>
    </Group>}><ScoresPages match={match} players={scores} pageSize={scorePageSize} standings={standings} onProfile={setViewedPlayerId}
      scores={view.playerScores} currentPlayerHint={view.currentPlayerHint}
      orderKey={`${match.id}/${match.currentPlayerIndex}/${currentFirst}`} /></GridBox> },
    {
      id: 'board',
      autoHeight: portrait,
      content: (
        <GridBox title="Board" titlePrefix={<span className="match-header-icon" aria-hidden="true"><DartboardIcon /></span>}
          subtitle={boardHeadline} padding="sm" actions={cameraPicker??<SegmentedControl size="xs" className="match-board__view-switch" aria-label="Board-Ansicht"
          value={showCamera ? 'camera' : 'virtual'} data={[{ label: 'Grafik', value: 'virtual' }, { label: 'Live', value: 'camera', disabled: !cameraAvailable || Boolean(reviewed) }]}
          onChange={value => {
            const next = value === 'camera' ? 'camera' : 'virtual';
            setBoardView(next);
            try { localStorage.setItem('dartbrain.boardView', next); } catch { /* Optional. */ }
          }} />}>
          <div className={portrait ? 'match-board match-board--portrait' : 'match-board'}>
            <div className="match-board__preview">
              <VirtualBoard
                darts={visibleDarts}
                effectHost={effectHost}
                dartsPerVisit={view.dartsPerVisit}
                onAddDart={isSpectator ? () => {} : onAddDart}
                disabled={!canAddDart || Boolean(reviewed)}
                liveBoard={showCamera ? liveBoard : null}
                localStream={displayedLocalStream}
                localZoom={boardCameraControl?.digitalZoom}
                nativeStream={showCamera?nativeCandidate?.stream:null}
                nativeReady={nativeCandidate?.status==='live'} onNativeFrame={nativeCandidate?.reportPresentedFrame} onNativePresentation={setNativePresented}
                remotePreview={remotePreview}
                cameraPending={showCamera}
                cameraLabel={boardCameraControl?.label}
                metrics={receiveMetrics ?? undefined}
                calibrationConfirmation={boardCameraControl?.calibrationConfirmation}
                straightenVideo={straightenVideo}
                videoOffers={videoOffers}
                onAcceptVideo={onAcceptVideo}
                onDeclineVideo={onDeclineVideo}
              />
              {receiveMetrics && <div className="match-board__metrics"><BoardCameraMetrics metrics={receiveMetrics} /></div>}
            </div>
            <Modal opened={confirmEmptyOpen} onClose={()=>setConfirmEmptyOpen(false)} title="Leere Scheibe bestätigen" centered>
              <Stack><Text>Alle Darts entfernt? Die Kamerasperre wird für diese Aufnahme manuell aufgehoben. Punkte bleiben unverändert.</Text>
              <Group justify="flex-end"><Button variant="default" onClick={()=>setConfirmEmptyOpen(false)}>Abbrechen</Button>
                <Button onClick={()=>{onConfirmBoardEmpty?.(turn);setConfirmEmptyOpen(false);}}>Board ist leer bestätigen</Button></Group></Stack>
            </Modal>
            <div className="match-board__footer">
              <Stack className="match-board__readouts" gap={4}>
                {boardCameraControl && <BoardCameraStatus camera={boardCameraControl} visit={match.currentVisit}
                  dartsPerVisit={view.dartsPerVisit} awaitingClear={awaitingClear} manual={manualInput?.active}
                  clearance={isMyTurn && !reviewed ? boardClearCameras : undefined} />}
                {!reviewed && isMyTurn && awaitingClear && onConfirmBoardEmpty &&
                  <Button size="compact-xs" variant="default" w="fit-content" onClick={() => setConfirmEmptyOpen(true)}>Board ist leer</Button>}
              </Stack>
              <BoardModelStatus detection={isSpectator ? undefined : recognitionDart?.detection}
                models={isSpectator ? undefined : boardCameraControl?.recognitionModels}
                preview={receiveMetrics ? nativePreview || liveBoard ? 'Livevideo' : displayedLocalStream ? 'Lokale Vorschau' : 'Einzelbild-Vorschau' : undefined} />
              {!reviewed && cameraRecognition && <div className="match-board__warnings">{cameraRecognition}</div>}
            </div>
          </div>
        </GridBox>
      ),
    },
    {
      id: 'visit',
      content: (
        <GridBox
          title="Darts"
          titlePrefix={<span className="match-header-icon" aria-hidden="true"><DartIcon /></span>}
          padding="sm"
          headerCenter={reviewed ? (
            <Group gap={5} wrap="nowrap" justify="center">
              <ProfileAvatar avatarId={visitPlayer?.avatarId} name={visitPlayer?.name ?? 'Spieler'} size={22} />
              <Text size="xs" fw={700} truncate>{visitPlayer?.name} · Leg {reviewed.leg + 1} · Aufnahme {reviewed.index + 1}</Text>
            </Group>
          ) : view.notice ? (
            <Text
              ta="center"
              lh={1}
              tt="uppercase"
              truncate
              {...modeTextProps(view.notice, { tone: 'warning', weight: 'semibold' })}
            >
              {textOf(view.notice)}
            </Text>
          ) : undefined}
          actions={isMyTurn && !reviewed ? (
            <Group gap={5} wrap="nowrap">
              {manualInput && <Button className="match-header-pill" size="compact-xs" variant={manualInput.active ? 'filled' : 'default'}
                disabled={!canEnterManually} onClick={manualInput.open}>
                {manualInput.active ? 'Punkte eingeben' : 'Manuell werten'}
              </Button>}
              {manualInput?.active && <ActionIcon size={28} variant="default" aria-label="Kamera-Wertung fortsetzen"
                title={resumeCameraLabel} disabled={!manualInput.cameraAvailable || currentDarts.length > 0} onClick={manualInput.resume}>
                <CameraIcon size={16} />
              </ActionIcon>}
              {x01 && currentDarts.length > 0 && <ActionIcon size={28} variant="default" aria-label="Letzten Dart zurücknehmen"
                title="Letzten Dart zurücknehmen" onClick={onUndoDart}>↶</ActionIcon>}
              {match.localMatch && <DartDiagnosticCapture turn={turn} />}
            </Group>
          ) : undefined}
        >
          <VisitInput
            evidence={reviewed ? visibleDarts.map(dart => evidenceHistory?.[dart.id ?? '']) : evidence}
            evidenceTips={reviewed ? undefined : evidenceTips}
            darts={visibleDarts}
            dartsPerVisit={view.dartsPerVisit}
            slots={reviewed ? visibleDarts.map(dart => dart.score.label === 'miss' ? '0' : dart.score.label) : view.slots}
            visitTotal={reviewed ? String(visitPoints(reviewed.visit)) : view.visitTotal}
            averages={reviewed ? undefined : averages}
            autoAdvance={autoAdvance && x01 && !view.checkout && !reviewed && !visitHistoryOpen}
            playerName={visitPlayer?.name}
            playerAvatarId={visitPlayer?.avatarId}
            navigation={navigation}
            visitId={reviewed ? undefined : match.currentVisit?.id}
            countedDarts={reviewed ? undefined : match.currentVisit?.countedDarts}
            onDeleteDart={!reviewed && isMyTurn ? onDeleteDart : undefined}
            onCorrectDart={!reviewed && isMyTurn ? onCorrectDart : undefined}
            onSetSlot={editSlot}
            onUndoDart={isSpectator ? () => {} : onUndoDart}
            onSubmit={isSpectator ? () => {} : onSubmitVisit}
            turnKey={reviewed ? match.id + '/' + reviewed.key : turn}
            submitPending={submitPending}
            confirmCameraMisses={!reviewed && match.currentVisit?.confirmCameraMisses}
            awaitingClear={!reviewed && awaitingClear}
            readOnly={reviewed ? !editSlot : !isMyTurn || isSpectator}
            hideActions={isSpectator}
          />
        </GridBox>
      ),
    },
    {
      id: 'history',
      optional: { label: 'Visit history', defaultEnabled: false },
      content: (
        <GridBox title="Visit history">
          <Stack gap={0}>
            {Array.from({ length: HISTORY_ROWS }).map((_, index) => {
              const line = view.history[index];
              return (
                <Text
                  key={index}
                  ff="monospace"
                  py={4}
                  px="xs"
                  style={{ whiteSpace: 'pre-wrap' }}
                  {...modeTextProps(line ?? '', { size: 'sm' })}
                >
                  {line ? textOf(line) : ' '}
                </Text>
              );
            })}
          </Stack>
        </GridBox>
      ),
    },
  ];

  if (panel && match.settings.mode !== 'x01') {
    items.push({
      id: 'mode-panel',
      content: (
        <GridBox title={panel.title?.trim() || 'Game panel'}>
          <ModePanelBlock modeId={match.settings.mode} panel={panel} />
        </GridBox>
      ),
    });
  }

  return (
    <>
      <ResponsiveBoxGrid
        key={portrait ? 'match-portrait' : 'match-live'}
        profile={portrait ? 'match-portrait' : 'match-live'}
        defaultLayouts={portrait ? PORTRAIT_MATCH_LAYOUTS : LIVE_MATCH_LAYOUTS}
        items={items}
        compactPortraitBoard={match.players.length >= 3}
        desktopViewportHeight={desktop ? viewport.height : undefined}
      />
      {manualEntryOpen && <Modal opened centered size="36rem" xOffset=".75rem" yOffset=".75rem"
        classNames={dartScoreDialogClassNames}
        title={<DartScoreDialogTitle name={currentPlayer?.name} avatarId={currentPlayer?.avatarId} dartNumber={manualSlot + 1} />}
        onClose={manualInput.close} closeButtonProps={{ 'aria-label': 'Schließen' }}>
        <DartScorePicker key={manualSlot} onAccept={enterManualDart} onCancel={manualInput.close} />
      </Modal>}
      {x01 && visitHistoryOpen && onCloseVisitHistory && (
        <VisitHistoryDialog match={match} entries={entries} onClose={onCloseVisitHistory} onSelect={entry => {
          setHistoryKey(entry.key);
          onCloseVisitHistory();
        }} />
      )}
      {profileDialog}
    </>
  );
}

/**
 * How long a skipped turn stays on screen before it is submitted.
 *
 * Not zero. A turn that vanishes the instant it arrives reads as a dropped frame rather than as a
 * turn, and the player it belonged to never sees why they got nothing to throw — which for
 * Whac-A-Mole is the whole story of the darts they lost. Long enough to register, short enough that
 * nobody waits on it.
 */
const AUTO_SUBMIT_MS = 1400;

/**
 * Submit a visit the mode says is empty, once, for the player whose turn it is.
 *
 * Only that player's own client runs this — everyone else is watching a turn taken elsewhere, and a
 * second submit would be a second turn. The timer is cleared if anything moves first, so a state
 * that arrives mid-wait cannot land a submit for a turn that has already gone.
 */
function useAutoSubmit({
  enabled,
  visitKey,
  onSubmit,
}: {
  enabled: boolean;
  visitKey: string;
  onSubmit: () => void;
}) {
  const submitted = useRef<string | null>(null);

  useEffect(() => {
    if (!enabled || submitted.current === visitKey) return;
    const timer = setTimeout(() => {
      submitted.current = visitKey;
      onSubmit();
    }, AUTO_SUBMIT_MS);
    return () => clearTimeout(timer);
  }, [enabled, visitKey, onSubmit]);
}

interface PlayerCardsProps {
  onProfile: (playerId: string) => void;
  match: MatchState;
  players?: MatchState['players'];
  standings: Standings;
  scores?: ModeView['playerScores'];
  currentPlayerHint?: string;
}

function ScoresPages({ players, pageSize, orderKey, ...cards }: PlayerCardsProps & {
  players: MatchState['players'];
  pageSize: number;
  orderKey: string;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const count = Math.ceil(players.length / pageSize);
  const activePage = Math.min(active, count - 1);

  useEffect(() => {
    setActive(0);
    if (viewport.current) viewport.current.scrollLeft = 0;
  }, [orderKey, pageSize]);

  if (count <= 1) return <PlayerCards {...cards} players={players} />;

  return (
    <div className="match-scores__pages" data-page-size={pageSize}>
      <div className="match-scores__viewport" ref={viewport} onScroll={event => {
        const { scrollLeft, clientWidth } = event.currentTarget;
        if (clientWidth) setActive(Math.min(count - 1, Math.max(0, Math.round(scrollLeft / clientWidth))));
      }}>
        {Array.from({ length: count }, (_, page) => (
          <div className="match-scores__slide" key={page} inert={page !== activePage} data-score-page={page + 1}>
            <PlayerCards {...cards} players={players.slice(page * pageSize, (page + 1) * pageSize)} />
          </div>
        ))}
      </div>
      <PageDots count={count} active={activePage} viewport={viewport} label="Scores-Seiten" />
    </div>
  );
}

function PlayerCards({ match, players = match.players, standings, scores, currentPlayerHint, onProfile }: PlayerCardsProps) {
  const over = match.status === 'finished';

  return (
    <SimpleGrid className="match-scores__cards" data-solo={players.length === 1 || undefined}
      minColWidth={120} autoFlow="auto-fit" spacing="sm" h={over ? undefined : '100%'}>
      {players.map((player) => {
        const isCurrent = !over && player.id === match.players[match.currentPlayerIndex]?.id;
        const isDeparted = match.departed.includes(player.id);
        const score = scores?.[player.id] ?? '';
        // Three states, three surfaces: the player throwing is lit, the ones waiting sit in the
        // card, and somebody who has left is sunk into it.
        const background = isDeparted
          ? 'var(--dartbrain-surface-sunken)'
          : isCurrent ? 'var(--dartbrain-tone-accent-bg)' : 'var(--dartbrain-surface-raised)';
        const borderColor = isDeparted
          ? 'var(--dartbrain-tone-danger-fg)'
          : isCurrent ? 'var(--dartbrain-accent)' : undefined;
        const scoreTone = toneOf(score) ?? (isCurrent ? 'warning' : 'muted');
        const scoreColor = modeTextProps(undefined, { tone: scoreTone }).c;
        const identity = (
          <Group className="match-scores__identity" justify="center" wrap="nowrap">
            <ProfileAvatar avatarId={player.avatarId} name={player.name} size="var(--score-avatar-size)" />
            <Text className="match-scores__name" fw={700} lh="1em" truncate title={player.name}>{player.name}</Text>
          </Group>
        );

        return (
          <Paper
            key={player.id}
            className="match-scores__player-card"
            data-player={player.name}
            aria-current={isCurrent}
            p="var(--score-player-card-padding, var(--mantine-spacing-xs))"
            radius="md"
            bg={background}
            withBorder
            style={{
              borderColor,
              opacity: isDeparted ? 0.6 : 1,
            }}
          >
            <div className="match-scores__details">
              {player.profileId ? (
                <UnstyledButton aria-label={'Statistik von ' + player.name} aria-haspopup="dialog" onClick={() => onProfile(player.id)}>
                  {identity}
                </UnstyledButton>
              ) : identity}
              <PlayerLegProgress match={match} standings={standings} playerId={player.id} />
            </div>
            {over ? (
              <Verdict match={match} playerId={player.id} />
            ) : (
              <>
                <AutoFitText
                  text={textOf(score)}
                  minimumHeight="2rem"
                  color={scoreColor}
                  fontFamily="var(--mantine-font-family-headings)"
                  fontWeight={800}
                  lineHeight={1.2}
                  style={{ fontVariantNumeric: 'tabular-nums', textShadow: 'var(--dartbrain-score-glow)' }}
                />
                {isCurrent && currentPlayerHint && (
                  <Text size="sm" fw={600} lh={1.2} aria-live="polite" data-testid="current-player-hint">
                    {currentPlayerHint}
                  </Text>
                )}
              </>
            )}
          </Paper>
        );
      })}
    </SimpleGrid>
  );
}

function Verdict({ match, playerId }: { match: MatchState; playerId: string }) {
  if (match.departed.includes(playerId)) return <Text fz="xl" fw={700} c="var(--dartbrain-tone-danger-fg)">left</Text>;
  if (!match.winnerId) return <Text fz="xl" fw={700} c="dimmed">—</Text>;
  return match.winnerId === playerId
    ? <Text fz="xl" fw={700} c="var(--dartbrain-accent)">WINNER</Text>
    : <Text fz="xl" fw={700} c="dimmed">loser</Text>;
}
