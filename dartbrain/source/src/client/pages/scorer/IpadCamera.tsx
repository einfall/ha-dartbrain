import type { RecognitionUncertainty } from '../../../shared/vision/types';
import { CameraTransmissionReadout } from '../../components/CameraTransmissionReadout';
import { RecognitionSettings } from '../../components/RecognitionSettings';
import { TipDetectorControl } from '../../components/TipDetectorControl';
import type {CameraRemoteBridge} from '../../lib/cameraRemoteBridge';
import {useRemoteCameraRuntime} from '../../hooks/useRemoteCameraRuntime';
import { Alert, Box, Button, Divider, Group, Modal, NativeSelect, Paper, SimpleGrid, Stack, Switch, Text } from '@mantine/core';
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useScreenWakeLock } from '../../hooks/useScreenWakeLock';
import type { useScorerLink } from '../../hooks/useScorerLink';
import type { StillSource } from '../../hooks/useStillResponder';
import { useVisionRuntime } from '../../hooks/useVisionRuntime';
import { CalibrationView } from './CalibrationView';
import { Slider } from './Slider';
import { LocalBoardVideo } from '../../components/VirtualBoard';
import { BoardCalibrationOverlay, type BoardCalibrationConfirmation } from '../../components/BoardCalibrationOverlay';
import { CameraIcon, DartboardIcon, SettingsIcon } from '../../components/AppIcons';
import { MAX_DIGITAL_ZOOM } from '../../vision/frame';
import { projectBoardRings } from '../../vision/lensGeometry';
import { invertMatrix3x3 } from '../../../shared/vision/homography';
import { sliderValueToLensK1 } from '../../../shared/vision/lensDistortion';
import { MODELS } from '../../vision/visionRuntime';
import { loadSettings, saveSettings } from '../../lib/scorerStorage';
import { cameraDiagnostic, traceCameraStep } from '../../lib/cameraDiagnostics';
import type { TrainingFrames } from '../../vision/trainingFrames';
import type { BoardCameraState } from '../../components/IpadCameraPanel';
import { playBoardReadySound, unlockEffectSound } from '../../effects/playback';

interface Props {
  remoteCamera?:CameraRemoteBridge;
  link: ReturnType<typeof useScorerLink>;
  trainingFrames: TrainingFrames;
  stillSource: RefObject<StillSource | null>;
  onCameraActive: (active: boolean, error?: string) => void;
  onRecognitionWarning?: (warning: RecognitionUncertainty | null) => void;
  onStop?: () => void;
  awaitingBoardClear: boolean;
  settingsRequest: number;
  cameraOptions?: ReactNode;
  onRequestDisconnect?: () => void;
  onBoardCameraChange?: (state: BoardCameraState) => void;
}

function cameraMessage(reason: string): string {
  if (/camera did not respond|sent no picture/i.test(reason)) {
    return 'Die Kamera hat kein Bild geliefert. Starte sie erneut oder wähle eine andere Kamera.';
  }
  if (/permission|denied|notallowed/i.test(reason)) return 'Kein Kamerazugriff. Erlaube dieser Website die Kamera und tippe erneut auf „Kamera starten“.';
  if (/not found|no camera|notfound|disconnected|overconstrained|device missing/i.test(reason)) {
    return 'Die gewählte Kamera ist nicht verfügbar. Prüfe den USB-Anschluss oder wähle eine andere Kamera.';
  }
  if (/in use|notreadable|busy|could not start video/i.test(reason)) return 'Die Kamera ist gerade belegt. Schließe andere Kamera-Apps und versuche es erneut.';
  return 'Die Kameraerkennung konnte nicht gestartet werden. ' + reason;
}

export function IpadCamera({ remoteCamera,link, trainingFrames, stillSource, onCameraActive, onRecognitionWarning, onStop, awaitingBoardClear, settingsRequest,
  cameraOptions, onRequestDisconnect, onBoardCameraChange }: Props) {
  // iPads can identify as desktop Safari. The touch count distinguishes them from a Mac.
  const backgroundInference = /AppleWebKit/.test(navigator.userAgent) &&
    (/iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
  const vision = useVisionRuntime({
    onTips: link.sendTips,
    trainingFrames, onCameraActive, backgroundInference, recoverLostBoard: true, scoring: link.scoring,
  });
  const {calibrating:remoteCalibrating,calibrationCanvas}=useRemoteCameraRuntime(vision,remoteCamera);
  const { ready, listCameras, start, stop, cameraActive, cameraDeviceId, runtimeRef, digitalZoom, frame } = vision;
  const [compact, setCompact] = useState(false);
  const [busy, setBusy] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const [notice, setNotice] = useState('');
  const [cameraMissing, setCameraMissing] = useState(false);
  const [tools, setTools] = useState<'settings' | 'calibration' | null>(null);
  const [testing, setTesting] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [testResult, setTestResult] = useState('');
  const [confirmation, setConfirmation] = useState<BoardCalibrationConfirmation>();
  const operation = useRef(0);
  const starting = useRef(false);
  const attempted = useRef(false);

  useEffect(() => { if (settingsRequest) setTools('settings'); }, [settingsRequest]);
  const fitted = Boolean(vision.frame?.result) && vision.located();
  const cameraState = vision.error || cameraMissing ? 'error' : !cameraActive && !busy ? 'off'
    : fitted && !busy && !testing && tools !== 'calibration' && !remoteCalibrating && link.status === 'active' ? 'ready' : 'searching';
  const stream = cameraActive ? (vision.refs.video.current?.srcObject as MediaStream | null) : null;
  const cameraLabel = cameraState === 'error' ? (cameraActive ? 'Fehler bei der Erkennung' : 'Kamerafehler')
    : link.status !== 'active' ? (link.status === 'full' ? 'Server ausgelastet' : 'Kamera wird mit dem Server verbunden …')
    : testing ? 'Selbsttest läuft · Erkennung pausiert'
    : tools === 'calibration'||remoteCalibrating ? 'Kalibrierung läuft · Erkennung pausiert'
    : busy ? 'Kamera wird eingerichtet …'
    : !cameraActive ? 'Keine Kamera verbunden'
    : !vision.frame && vision.status?.stage === 'model' ? 'Erkennung startet …'
    : fitted ? (link.scoring ? 'Scheibe erkannt · Erkennung aktiv' : 'Scheibe erkannt · Spielbereit')
    : vision.located() ? 'Scheibe gerade nicht erkannt · Erneute Prüfung'
    : 'Scheibe wird gesucht';
  const scoring = cameraState === 'ready' && link.scoring;
  const calibrationConfirmation = cameraActive && !busy && !testing && !vision.error &&
    tools !== 'calibration' && vision.located() ? confirmation : undefined;

  useEffect(() => {
    onBoardCameraChange?.({ status: cameraState, label: cameraLabel, cameraName:vision.cameraLabel,scoring, stream, digitalZoom, calibrationCanvas,calibrationConfirmation,
      message: vision.error ? cameraMessage(vision.error) : notice || undefined,
      recognitionModels: cameraActive ? { model: vision.settings.model, tipDetector: vision.tipDetector } : undefined });
  }, [cameraState, cameraLabel, cameraActive, vision.cameraLabel, vision.settings.model, vision.tipDetector,
    scoring, stream, digitalZoom, calibrationCanvas, calibrationConfirmation, notice, vision.error, onBoardCameraChange]);

  useEffect(() => {
    if (frame?.confirmedLens === undefined || !frame.result) return;
    const inverse = invertMatrix3x3(frame.result.homography);
    if (!inverse) return;
    const rings = projectBoardRings(inverse, sliderValueToLensK1(frame.confirmedLens));
    setConfirmation({ id: performance.now(), rings });
    cameraDiagnostic('ipad.calibration-confirmed', { rings: rings.length, lens: frame.confirmedLens });
  }, [frame]);

  useEffect(() => {
    if (!confirmation) return;
    const timer = window.setTimeout(() => setConfirmation(undefined), 2000);
    return () => window.clearTimeout(timer);
  }, [confirmation]);

  const readySoundPlayed = useRef(false);
  useEffect(() => { readySoundPlayed.current = false; }, [cameraDeviceId]);
  useEffect(() => {
    if (!cameraActive || tools === 'calibration') readySoundPlayed.current = false;
    else if (cameraState === 'ready' && !readySoundPlayed.current) readySoundPlayed.current = playBoardReadySound();
  }, [cameraActive, cameraState, tools]);

  stillSource.current = {
    capture: vision.captureStill,
    located: vision.located,
    identity: () => vision.videoElement()?.srcObject ?? null,
  };
  useScreenWakeLock(cameraActive);
  useEffect(() => {
    onRecognitionWarning?.(vision.recognitionWarning);
  }, [onRecognitionWarning, vision.recognitionWarning]);
  useEffect(() => () => onRecognitionWarning?.(null), [onRecognitionWarning]);
  useEffect(() => {
    runtimeRef.current?.setPeriodicBoardChecks(vision.settings.periodicBoardChecks);
  }, [ready, runtimeRef, vision.settings.periodicBoardChecks]);

  const previousClear = useRef(false);
  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    runtime.setAwaitingBoardClear(awaitingBoardClear);
    if (previousClear.current !== awaitingBoardClear) {
      cameraDiagnostic('ipad.awaiting-clear', { waiting: awaitingBoardClear });
      if (!awaitingBoardClear && cameraActive) void runtime.scanBoard('after-clear');
      previousClear.current = awaitingBoardClear;
    }
  }, [ready, runtimeRef, awaitingBoardClear, cameraActive]);

  const stopCamera = useCallback(() => {
    cameraDiagnostic('ipad.camera-stop');
    ++operation.current;
    starting.current = false;
    setBusy(false);
    setSelectedId('');
    setCameraMissing(false);
    setTestResult('');
    setConfirmation(undefined);
    setTools(null);
    void stop();
  }, [stop]);

  // The camera is selected on this display. Never silently switch to another lens if
  // the remembered USB camera is missing. Device IDs can change across browser sessions.
  const openCamera = useCallback(async (deviceId?: string) => {
    if (!runtimeRef.current || starting.current) return;
    const attempt = ++operation.current;
    starting.current = true;
    setBusy(true);
    setNotice('');
    setCameraMissing(false);
    setTestResult('');
    setConfirmation(undefined);
    try {
      let choice = deviceId;
      if (!choice) {
        cameraDiagnostic('ipad.discover');
        const inputs = await listCameras();
        if (operation.current !== attempt) return;
        const saved = loadSettings().camera;
        if (!inputs.length) { setCameraMissing(true); return; }
        const candidates = saved ? inputs.filter(input => input.label === saved) : inputs;
        const preferred = candidates.length === 1 ? candidates[0] : undefined;
        if (!preferred) {
          setCameraMissing(Boolean(saved));
          setNotice(saved ? 'Bitte wähle die Kamera erneut aus.'
            : 'Wähle die Kamera, die auf deine Dartscheibe zeigt.');
          return;
        }
        choice = preferred.deviceId;
        cameraDiagnostic('ipad.camera-selected', () => ({ label: preferred.label.slice(0, 80), automatic: true }));
      }
      setSelectedId(choice);
      const selected = vision.cameras.find(camera => camera.deviceId === choice);
      if (selected) saveSettings({ camera: selected.label });
      await start(choice);
    } finally {
      if (operation.current === attempt) {
        starting.current = false;
        setBusy(false);
      }
    }
  }, [listCameras, runtimeRef, start, vision.cameras]);

  useEffect(() => { cameraDiagnostic('ipad.link', { status: link.status, scoring: link.scoring }); }, [link.status, link.scoring]);

  useEffect(() => {
    if (ready && link.status === 'active' && !attempted.current) {
      attempted.current = true;
      void openCamera();
    }
  }, [ready, link.status, openCamera]);

  useEffect(() => {
    const onPageHide = () => stopCamera();
    window.addEventListener('pagehide', onPageHide);
    return () => {
      ++operation.current;
      starting.current = false;
      window.removeEventListener('pagehide', onPageHide);
      stillSource.current = null;
    };
  }, [stopCamera, stillSource]);

  useEffect(() => {
    const devices = navigator.mediaDevices;
    if (!devices) return;
    let active = true;
    const lost = () => {
      stopCamera();
      setCameraMissing(true);
      setNotice('Die Kameraverbindung wurde unterbrochen. Schließe die USB-Kamera wieder an und starte sie erneut.');
    };
    const track = (vision.refs.video.current?.srcObject as MediaStream | null)?.getVideoTracks()[0];
    const refresh = async () => {
      cameraDiagnostic('devices.changed');
      const inputs = await listCameras(false);
      if (active && cameraActive && track &&
          (track.readyState === 'ended' || (track.muted && inputs.length > 0 && !inputs.some(input =>
            input.deviceId === cameraDeviceId || input.label === vision.cameraLabel)))) lost();
    };
    track?.addEventListener('ended', lost);
    devices.addEventListener?.('devicechange', refresh);
    if (cameraActive && track?.readyState === 'ended') lost();
    return () => {
      active = false;
      track?.removeEventListener('ended', lost);
      devices.removeEventListener?.('devicechange', refresh);
    };
  }, [cameraActive, cameraDeviceId, listCameras, stopCamera, vision.cameraLabel, vision.refs.video]);

  const handledActivation = useRef(0);
  useEffect(() => {
    const activation = link.activation;
    if (!activation || !cameraActive || handledActivation.current === activation.seq) return;
    handledActivation.current = activation.seq;
    void runtimeRef.current?.scanBoard('activation');
  }, [link.activation, cameraActive, runtimeRef]);

  const handledCommand = useRef(0);
  useEffect(() => {
    const command = link.command;
    if (!command || command.seq === handledCommand.current) return;
    handledCommand.current = command.seq;
    if (command.name === 'camera_on') {
      if (!cameraActive) void openCamera();
    } else if (command.name === 'check_extra_tip') {
      if (cameraActive && link.scoring) void runtimeRef.current?.scanBoard('extra-tip-check');
    } else {
      stopCamera();
    }
  }, [link.command, link.scoring, openCamera, cameraActive, stopCamera, runtimeRef]);

  async function changeModel(model: string) {
    cameraDiagnostic('ipad.model-selected', { from: vision.settings.model, to: model });
    const attempt = ++operation.current;
    starting.current = true;
    setBusy(true);
    setTestResult('');
    setConfirmation(undefined);
    try { await vision.setModel(model); }
    finally {
      if (operation.current === attempt) {
        starting.current = false;
        setBusy(false);
      }
    }
  }

  useEffect(() => {
    const change = (event: Event) => { void vision.setModel((event as CustomEvent<string>).detail); };
    window.addEventListener('dartbrain-camera-model', change);
    return () => window.removeEventListener('dartbrain-camera-model', change);
  }, [vision.setModel]);

  async function checkModel() {
    const runtime = runtimeRef.current;
    if (!runtime || testing) return;
    const attempt = operation.current;
    setTesting(true);
    setTestResult('');
    try {
      const failure = await runtime.checkReferenceBoards();
      if (operation.current !== attempt) return;
      setTestResult(failure ? 'Selbsttest fehlgeschlagen. ' + failure
        : 'Selbsttest bestanden. Leere Scheibe und drei Dartspitzen richtig erkannt.');
    } catch (error) {
      if (operation.current === attempt) setTestResult('Selbsttest fehlgeschlagen. ' + String(error));
    } finally {
      setTesting(false);
      if (operation.current === attempt && runtime.camera.active) void runtime.infer();
    }
  }

  async function scanBoard() {
    const runtime = runtimeRef.current;
    if (!runtime || scanning) return;
    const attempt = operation.current;
    const previous = vision.frameRef.current;
    setScanning(true);
    setCompact(false);
    setNotice('');
    setConfirmation(undefined);
    try {
      await traceCameraStep('ipad.scan-board', () => runtime.scanBoard());
      const frame = vision.frameRef.current;
      if (operation.current !== attempt || !frame || frame === previous) return;
      const tips = frame.result?.tips.length;
      cameraDiagnostic('ipad.scan-result', { located: tips !== undefined, tips, scoring: link.scoring });
      setNotice(tips === undefined ? 'Scheibe nicht erkannt. Richte die Kamera so aus, dass die ganze Scheibe im Vorschaubild liegt.'
        : tips === 1 ? '1 Pfeil erkannt.' : `${tips} Pfeile erkannt.`);
    } finally { setScanning(false); }
  }

  function closeCalibration(next: 'settings' | null) {
    const runtime = runtimeRef.current;
    runtime?.setKeepInputFrame(false);
    setTools(next);
    if (runtime) void traceCameraStep('ipad.calibration.resume', () => runtime.scanBoard('after-calibration'));
  }

  const status = scoring && awaitingBoardClear ? 'Darts entfernen · Kamera prüft die leere Scheibe' : cameraLabel;
  useEffect(() => { cameraDiagnostic('ipad.status', { status }); }, [status]);
  const compactPreview = compact && cameraActive && !vision.error;

  return <Paper withBorder p="sm" data-testid="ipad-camera" aria-label={link.name}>
    <Group align="flex-start" wrap="wrap" gap="sm">
      <Box pos="relative" style={{
        width: compactPreview ? 54 : 'min(180px, 35vw)', aspectRatio: '1', overflow: 'hidden',
        borderRadius: 'var(--mantine-radius-sm)', background: '#151719', flexShrink: 0,
      }}>
        <video ref={vision.refs.video} muted autoPlay playsInline data-testid="ipad-camera-preview"
          className="match-board__live" aria-label={'Livebild · ' + link.name}
          style={digitalZoom === 1 ? undefined : { transform: `scale(${digitalZoom})` }} />
        {calibrationConfirmation && <BoardCalibrationOverlay confirmation={calibrationConfirmation} />}
      </Box>
      <Stack gap={5} style={{ flex: '1 1 175px', minWidth: 0 }}>
        <Text size="sm" fw={650} role="status">{status}</Text>
        <CameraTransmissionReadout source={remoteCamera?.transmission} />
        {!compactPreview && <>
          {vision.cameras.length > 0 && <NativeSelect label="Kamera auswählen" value={selectedId}
            disabled={busy || testing || link.status !== 'active'} onChange={event => {
              const input = event.currentTarget;
              cameraDiagnostic('ipad.camera-selected', () => ({ label: input.selectedOptions[0]?.label.slice(0, 80), automatic: false }));
              void openCamera(input.value);
            }}>
            <option value="" disabled>Kamera auswählen</option>
            {vision.cameras.map(camera => <option key={camera.deviceId} value={camera.deviceId}>{camera.label}</option>)}
          </NativeSelect>}
          {notice && <Text size="sm" aria-live="polite">{notice}</Text>}
          {vision.error && <Alert color="orange" role="alert">{cameraMessage(vision.error)}</Alert>}
        </>}
        <Group gap="xs">
          {!cameraActive && !busy && <Button size="xs" disabled={!ready || link.status !== 'active'} onClick={() => void openCamera(selectedId || undefined)}>Kamera starten</Button>}
          {busy && !cameraActive && <Button size="xs" variant="default" onClick={stopCamera}>Kamerastart abbrechen</Button>}
          {cameraActive && <Button size="xs" variant="light" loading={scanning} disabled={busy || testing || tools === 'calibration'}
            onClick={() => void scanBoard()}>Scheibe prüfen</Button>}
          {cameraActive && <Button size="xs" variant="subtle" onClick={() => setCompact(!compactPreview)}>
            {compactPreview ? 'Vorschau vergrößern' : 'Vorschau verkleinern'}
          </Button>}
          <Button size="xs" variant="light" disabled={!ready} onClick={() => setTools('settings')}>Kameraeinstellungen</Button>
          <Button size="xs" variant="default" onClick={() => { stopCamera(); onStop?.(); }}>Kamera trennen</Button>
        </Group>
      </Stack>
    </Group>
    <Modal opened={tools !== null} onClose={() => { if (tools === 'calibration') closeCalibration(null); else setTools(null); }}
      title={tools === 'calibration' ? 'Objektiv kalibrieren' : 'Kameraeinstellungen'} size="md" centered>
      {tools === 'calibration'
        ? <CalibrationView vision={vision} language="de" allowSupportedFit onClose={() => closeCalibration('settings')} />
        : <Stack gap="md">
          {stream && <>
            <Box className="camera-settings__preview" data-testid="camera-settings-preview">
              <LocalBoardVideo stream={stream} zoom={digitalZoom} calibrationConfirmation={calibrationConfirmation} />
            </Box>
            <Slider label="Kamera-Zoom" value={digitalZoom} min={1} max={MAX_DIGITAL_ZOOM} step={0.05}
              format={value => `${value.toLocaleString('de-DE', { maximumFractionDigits: 2 })}×`}
              onChange={value => {
                setConfirmation(undefined);
                vision.updateDigitalZoom(value);
              }} disabled={busy || testing}
              onChangeEnd={() => void runtimeRef.current?.scanBoard('zoom-change')}
              hint="Lass den äußeren Doppelring im Bild." />
          </>}
          {busy && !stream && <Text size="sm" role="status">{cameraLabel}</Text>}
          <NativeSelect label="Erkennungsmodell" value={vision.settings.model} disabled={busy || testing}
            onChange={event => void changeModel(event.currentTarget.value)}
            data={Object.entries(MODELS).map(([value, model]) => ({ value, label: model.inputSize + ' px' }))} />
          {vision.modelChangeMessage && <Text role="status" size="sm">{vision.modelChangeMessage}</Text>}
          <TipDetectorControl value={vision.settings.tipDetector} state={vision.tipDetector}
            model={vision.settings.model} localModels={vision.localTipModels} disabled={busy || testing || (!cameraActive && !vision.settings.camera)} onChange={vision.setTipDetector} />
          <Switch label="Regelmäßige Kontrollbilder" description="Prüft die ruhende Scheibe zusätzlich zur Bewegungserkennung."
            checked={vision.settings.periodicBoardChecks}
            onChange={event => vision.setPeriodicBoardChecks(event.currentTarget.checked)} />
          <RecognitionSettings boardThreshold={vision.settings.boardThreshold} tipThreshold={vision.settings.tipThreshold}
            confirmationFrames={vision.settings.confirmationFrames} onThresholds={vision.setThresholds}
            onConfirmationFrames={vision.setConfirmationFrames} disabled={busy || testing} />
          {!cameraActive && !busy && <Button disabled={!ready || link.status !== 'active'} onClick={() => {
            void unlockEffectSound();
            void openCamera(selectedId || undefined);
          }}>Kamera starten</Button>}
          {vision.cameras.length > 0 && <NativeSelect label="Kamera auswählen" aria-label="Kamera im Einstellungsdialog"
            value={selectedId} disabled={busy || testing} onChange={event => {
              void unlockEffectSound();
              void openCamera(event.currentTarget.value);
            }}>
            <option value="" disabled>Kamera auswählen</option>
            {vision.cameras.map(camera => <option key={camera.deviceId} value={camera.deviceId}>{camera.label}</option>)}
          </NativeSelect>}
          {notice && <Text size="sm">{notice}</Text>}
          {vision.error && <Alert color="orange">{cameraMessage(vision.error)}</Alert>}
          {cameraActive && <SimpleGrid cols={2} spacing="xs" className="camera-settings__actions">
            <Button variant="default" leftSection={<DartboardIcon />} loading={scanning} disabled={busy || testing}
              onClick={() => void scanBoard()}>Scheibe prüfen</Button>
            <Button variant="default" leftSection={<SettingsIcon />} disabled={busy || testing} onClick={() => {
              void unlockEffectSound();
              setConfirmation(undefined);
              setTools('calibration');
            }}>Objektiv kalibrieren</Button>
            <Button variant="default" leftSection={<CameraIcon />} disabled={busy} loading={testing}
              onClick={() => void checkModel()}>Modell-Selbsttest starten</Button>
            <Button variant="light" color="red" leftSection={<CameraIcon crossedOut />} onClick={() => {
              if (onRequestDisconnect) onRequestDisconnect();
              else { stopCamera(); onStop?.(); }
            }}>Kamera trennen</Button>
          </SimpleGrid>}
          {testResult && <Text role="status" size="sm">{testResult}</Text>}
          {cameraOptions && <><Divider />{cameraOptions}</>}
          <Button onClick={() => setTools(null)}>Zurück zum Spiel</Button>
        </Stack>}
    </Modal>
  </Paper>;
}
