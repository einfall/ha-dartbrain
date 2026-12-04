import { AppNotification } from './AppNotifications';
import { CameraTransmissionReadout } from './CameraTransmissionReadout';
import { cameraPreviewUrl } from '../lib/cameraPreviewUrl';
import { useCameraPinchZoom } from '../hooks/useCameraPinchZoom';
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { Alert, Button, Checkbox, Group, NativeSelect, NumberInput, Paper, SimpleGrid, Slider, Stack, Switch, Text } from '@mantine/core';
import type { CameraControlAction, CameraControlSnapshot, CameraSettingsPatch } from '../../shared/cameraControl';
import { startCanvasPreview } from '../lib/canvasPreview';
import {NativeCameraVideo} from './NativeCameraVideo';
import type {PrivateCameraPreviewFeed} from '../hooks/usePrivateCameraPreview';
import { RecognitionSettings } from './RecognitionSettings';
import { DEFAULT_BOARD_THRESHOLD, DEFAULT_TIP_THRESHOLD } from '../../shared/vision/constants';

interface PreviewProps {
  source?: HTMLCanvasElement | null;
  stream?: MediaStream | null;
  nativeStream?: MediaStream | null;
  nativeReady?: boolean;
  onNativeFrame?: () => void;
  onNativePresentation?: (active: boolean) => void;
  active: boolean;
  zoom?: number;
  calibration?: CameraControlSnapshot['calibration'];
  fallback?: CameraControlSnapshot['previewFrame'];
  pinch?: ReturnType<typeof useCameraPinchZoom>;
  pinchEnabled?: boolean;
  check?: { online: boolean; nativePresented: boolean; cameraKey: string };
}

function Preview({ source, stream, nativeStream, nativeReady, onNativeFrame, onNativePresentation, active, zoom = 1, calibration, fallback, pinch, pinchEnabled, check }: PreviewProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [fresh, setFresh] = useState(false);
  const [loadedStill, setLoadedStill] = useState(false);
  const [localVideoPlaying, setLocalVideoPlaying] = useState(false);
  const [magnifiedAt, setMagnifiedAt] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if(calibration?.active&&fallback){setFresh(true);return;}
    const remaining = active&&fallback ? Math.max(0, 5000 - (Date.now() - fallback.capturedAt)) : 0;
    setFresh(remaining > 0);
    const timer = setTimeout(() => setFresh(false), remaining);
    return () => clearTimeout(timer);
  }, [fallback,calibration?.active,active]);
  useEffect(() => {
    setLocalVideoPlaying(false);
    if (!active || calibration?.active || !stream || !video.current) return;
    const element = video.current;
    element.srcObject = stream;
    void element.play().catch(() => {});
    return () => { element.srcObject = null; };
  }, [stream,active,calibration?.active]);
  useEffect(() => {
    if (!active || !source || !canvas.current) return;
    return startCanvasPreview(source, canvas.current, !calibration?.active);
    // Lens/snapshot updates can also invalidate a reused calibration canvas.
  }, [active,source, calibration?.active, calibration?.lens, fallback?.capturedAt]);
  useEffect(() => {
    setMagnifiedAt(null);
    // On narrow screens the calibration button is below the picture. Bring the whole square
    // back into view, clear of the sticky modal header, when entering calibration.
    if (calibration?.active) viewport.current?.scrollIntoView({ block: 'center', inline: 'nearest' });
  }, [calibration?.active]);

  const magnify = (event: MouseEvent<HTMLDivElement>) => {
    if (!calibration?.active) return;
    if (magnifiedAt) { setMagnifiedAt(null); return; }
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    setMagnifiedAt({ x: Math.max(0, Math.min(100, (event.clientX - bounds.left) / bounds.width * 100)),
      y: Math.max(0, Math.min(100, (event.clientY - bounds.top) / bounds.height * 100)) });
  };
  const magnifyByKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!calibration?.active || !['Enter', ' '].includes(event.key)) return;
    event.preventDefault();
    setMagnifiedAt(previous => previous ? null : { x: 50, y: 50 });
  };

  const showingVideo = nativeStream ? nativeReady && check?.nativePresented : stream && localVideoPlaying;
  const showingStill = fresh && loadedStill && (!stream || Boolean(nativeStream));
  const previewReady = active && !calibration?.active && Boolean(showingVideo || showingStill);
  function still(testId: string, label: string) {
    return fresh && fallback ? <img data-testid={testId} src={cameraPreviewUrl(fallback.image)} alt={label}
      style={{width: '100%', height: '100%', objectFit: 'contain'}}
      onLoad={check ? () => setLoadedStill(true) : undefined}
      onError={check ? () => setLoadedStill(false) : undefined} /> : null;
  }
  return <><div ref={viewport} style={{ scrollMarginTop: '5rem', position: 'relative', width: '100%', aspectRatio: '1', maxWidth: 'min(480px, max(160px, calc(100dvh - 35rem)))', margin: '0 auto', overflow: 'hidden', background: '#111',
    cursor: calibration?.active ? magnifiedAt ? 'zoom-out' : 'zoom-in' : undefined, touchAction: pinchEnabled ? 'pan-y' : undefined }} data-testid="camera-settings-preview"
    role={calibration?.active ? 'button' : undefined} tabIndex={calibration?.active ? 0 : undefined}
    aria-label={calibration?.active ? magnifiedAt ? 'Kalibrierungsbild verkleinern' : 'Kalibrierungsbild vergrößern' : undefined}
    aria-pressed={calibration?.active ? Boolean(magnifiedAt) : undefined}
    data-magnified={Boolean(magnifiedAt)} data-pinch-zoom={pinchEnabled ? 'optical' : undefined} {...pinch?.handlers} onClick={magnify} onKeyDown={magnifyByKey}>
    <div style={{ position: 'absolute', inset: 0, transform: magnifiedAt ? 'scale(4)' : undefined,
      transformOrigin: magnifiedAt ? `${magnifiedAt.x}% ${magnifiedAt.y}%` : undefined }}>
      {active&&source ? <canvas ref={canvas} style={{ width: '100%', height: '100%' }} />
        : active&&nativeStream&&!calibration?.active ? <NativeCameraVideo stream={nativeStream} label="Livevideo der ausgewählten Kamera" testId="camera-settings-native-video"
            onPresented={onNativeFrame} onPresentationChange={onNativePresentation} ready={nativeReady}
            fallback={still('camera-settings-fallback', 'Private Einzelbild-Vorschau der ausgewählten Kamera')
              ?? <Text c="white" p="md">Warte auf ein aktuelles Bild der ausgewählten Kamera …</Text>}
            style={{position:'absolute',inset:0}} />
        : active&&stream&&!calibration?.active ? <video ref={video} autoPlay muted playsInline style={{ width: '100%', height: '100%', objectFit: 'cover', transform: `scale(${zoom})` }}
            onPlaying={check ? () => setLocalVideoPlaying(true) : undefined}
            onWaiting={check ? () => setLocalVideoPlaying(false) : undefined}
            onPause={check ? () => setLocalVideoPlaying(false) : undefined} />
        : active&&fresh && fallback ? still('camera-settings-fallback', 'Private Vorschau der ausgewählten Kamera')
        : <Text c="white" p="md">Warte auf ein aktuelles Bild der ausgewählten Kamera …</Text>}
      {calibration?.active && <svg data-testid="remote-calibration-overlay" viewBox="0 0 1 1" aria-label="Kalibrierung der ausgewählten Kamera"
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }} fill="none" stroke="#4ade80" strokeWidth={0.002}>
        {[...calibration.rings, ...calibration.radials].map((line, i) => <polyline key={i} points={line.map(point => point.join(',')).join(' ')} />)}
      </svg>}
    </div>
  </div>
    {check && <Paper withBorder p="sm" radius="md">
      <Stack gap="xs">
        <Text fw={700} size="sm">Kameraverbindung</Text>
        <Text size="sm" role="status">{!check.online ? 'Kameragerät nicht verbunden.'
          : !active ? 'Kameragerät verbunden. Starte die Kamera.'
          : calibration?.active ? 'Kalibrierung läuft. Prüfe danach das aktuelle Bild.'
          : previewReady ? 'Kamera verbunden. Vorschau verfügbar.' : 'Kamera eingeschaltet. Warte auf die Vorschau …'}</Text>
        {check.online && previewReady && <Stack key={check.cameraKey} gap="xs" role="group" aria-label="Scheibe im Vorschaubild prüfen">
          <Text size="sm" fw={700}>Im Vorschaubild prüfen</Text>
          <Checkbox label="Die ganze Scheibe ist zu sehen" />
          <Checkbox label="Die Scheibe ist gleichmäßig ausgeleuchtet" />
          <Checkbox label="Es stecken keine Darts in der Scheibe" />
        </Stack>}
      </Stack>
    </Paper>}
  </>;
}

/** Controls for one selected device. Its runtime owns and persists every setting, including the
 * lens calibration for its selected physical camera. The surrounding menu owns device tabs. */
export interface CameraControlsProps {
  label: string;
  state?: CameraControlSnapshot;
  busy: boolean;
  error?: string;
  online: boolean;
  privatePreview?: PrivateCameraPreviewFeed;
  stream?: MediaStream | null;
  calibrationCanvas?: HTMLCanvasElement | null;
  preflight?: boolean;
  onAction: (action: CameraControlAction) => void;
  onCamera: (active: boolean) => void;
}

export function CameraControls({ label, state, busy, error, online, privatePreview, stream, calibrationCanvas, preflight, onAction, onCamera }: CameraControlsProps) {
  const [zoom, setZoom] = useState(1);
  const [lens, setLens] = useState(0);
  const settings = state?.settings;
  const calibration = state?.calibration;
  const [nativePresented, setNativePresented] = useState(false);
  const active=state?.cameraActive===true;
  const nativeCandidate=active&&!calibration?.active&&privatePreview?.stream?privatePreview:undefined;
  const nativeLive=nativeCandidate?.status==='live'&&nativePresented?nativeCandidate:undefined;
  useEffect(() => setNativePresented(false), [nativeCandidate?.stream]);
  const previewMode=calibration?.active?'Kalibrierungsbild':nativeLive?'Livevideo':active&&stream?'Lokale Vorschau':active?'Einzelbild-Vorschau':'Kamera ausgeschaltet';
  useEffect(() => { if (settings) setZoom(settings.digitalZoom); }, [settings?.digitalZoom]);
  useEffect(() => { setLens(calibration?.lens ?? settings?.lens ?? 0); }, [calibration?.lens, settings?.lens]);
  const actionRef = useRef(onAction); actionRef.current = onAction;
  useEffect(() => {
    if (!active || calibration?.active || nativeCandidate?.status !== 'live' || nativePresented) return;
    const timer = setInterval(() => actionRef.current({kind:'preview'}), 1500);
    return () => clearInterval(timer);
  }, [active, calibration?.active, nativeCandidate?.status, nativeCandidate?.sessionId, nativePresented]);
  const disabled = busy || !online || !state;
  const settingsDisabled = disabled || Boolean(calibration?.active) || !state?.cameraActive;
  const patch = (change: CameraSettingsPatch) => onAction({ kind: 'settings', patch: change });
  const opticalRange = state?.capabilities.hardwareZoom ?? null;
  const pinchEnabled = Boolean(opticalRange && online && active && !calibration?.active);
  const pinch = useCameraPinchZoom({ cameraKey: state?.cameraDeviceId ?? '', enabled: pinchEnabled, busy,
    value: settings?.hardwareZoom ?? 1, range: opticalRange, onChange: hardwareZoom => patch({ hardwareZoom }) });

  return <Stack data-testid="camera-device-controls">
    <AppNotification message={state?.previewError&&!nativeLive&&(!stream||calibration?.active)?state.previewError:null} title="Kameravorschau" color="yellow" role="status" />
    <AppNotification message={!online ? 'Dieses Gerät ist nicht verbunden. Die Einstellungen anderer Kameras bleiben erhalten.' : error} title="Kamera" />

    <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="lg">
      <Stack pos={{ base: 'static', sm: 'sticky' }} top={0} style={{ alignSelf: 'start' }} gap="sm">
        <NativeSelect label="Kamera auf diesem Gerät" disabled={disabled || Boolean(calibration?.active)} value={state?.cameraDeviceId ?? ''}
          data={[{ value: '', label: 'Kamera auswählen', disabled: true },
            ...(state?.cameras.map(camera => ({ value: camera.deviceId, label: camera.label })) ?? [])]}
          onChange={event => patch({ cameraDeviceId: event.currentTarget.value })} />
        <Group>
          <Button variant="default" disabled={!online || busy || !state} onClick={() => onCamera(!state?.cameraActive)}>{!state?'Kamera wird abgefragt …':state.cameraActive ? 'Kamera beenden' : 'Kamera starten'}</Button>
          <Button variant="subtle" disabled={!online || busy} onClick={() => onAction({ kind: 'preview' })}>Aktualisieren</Button>
        </Group>
        <Preview key={state?.cameraDeviceId ?? 'camera'} active={active} nativeStream={nativeCandidate?.stream} nativeReady={nativeCandidate?.status==='live'} onNativeFrame={nativeCandidate?.reportPresentedFrame} onNativePresentation={setNativePresented} source={calibration?.active ? calibrationCanvas ?? null : null}
          stream={calibration?.active ? null : stream} zoom={zoom} calibration={calibration} fallback={state?.previewFrame} pinch={pinch} pinchEnabled={pinchEnabled}
          check={preflight ? { online, nativePresented, cameraKey: `${zoom}:${settings?.hardwareZoom}:${settings?.lens}` } : undefined} />
        {active && !calibration?.active && <Text size="xs" c="dimmed" data-testid="camera-pinch-hint">{opticalRange
          ? 'Mit zwei Fingern den vom Kameragerät bereitgestellten Zoom im Bild einstellen.'
          : 'Diese Kamera gibt keinen Geräte-Zoom frei. Der Kamera-Zoom-Regler vergrößert den Bildausschnitt digital.'}</Text>}
        <Text size="xs" c="dimmed">Kamera sendet</Text>
        <CameraTransmissionReadout sample={state?.transmission} />
        <Text size="xs" data-testid="camera-preview-mode">{previewMode} · {label}</Text>
        {calibration?.active&&<Text size="xs" c="dimmed">Eingefrorene Aufnahme. Zum Vergrößern auf das Bild tippen.</Text>}
        <Text size="xs" c="dimmed">{state?.cameraLabel ?? 'Kamera wird abgefragt'}{state?.cameraResolution ? ' · ' + state.cameraResolution : ''}</Text>
      </Stack>
      <Stack>
        <div><Text size="sm" id="remote-camera-zoom">Kamera-Zoom · {zoom.toFixed(2)}×</Text>
          <Slider aria-label="Kamera-Zoom" thumbLabel="Kamera-Zoom" min={1} max={state?.capabilities.digitalZoomMax ?? 4} step={0.05}
            value={zoom} disabled={settingsDisabled} onChange={setZoom} onChangeEnd={value => patch({ digitalZoom: value })} /></div>
        {state?.capabilities.hardwareZoom && <NumberInput label="Optischer Zoom" min={state.capabilities.hardwareZoom.min} max={state.capabilities.hardwareZoom.max}
          step={state.capabilities.hardwareZoom.step} value={pinch.value} disabled={settingsDisabled}
          onChange={value => typeof value === 'number' && patch({ hardwareZoom: value })} />}
        <Group><Button disabled={disabled || !state?.cameraActive} onClick={() => onAction({ kind: calibration?.active ? 'calibration_capture' : 'calibration_begin' })}>
          {calibration?.active ? 'Bild aktualisieren' : 'Kalibrieren'}</Button></Group>
        {calibration?.active ? <Stack gap="xs">
          <Text fw={700}>Kalibrierung · {label}</Text>
          <Text size="sm">Die grünen Linien auf die Drähte der Scheibe legen. Diese Kamera wertet während der Kalibrierung keine Würfe aus.</Text>
          <div><Text size="sm">Linsenkorrektur · {lens}</Text><Slider aria-label="Linsenkorrektur" thumbLabel="Linsenkorrektur" min={-100} max={100} value={lens}
            disabled={disabled} onChange={setLens} onChangeEnd={value => onAction({ kind: 'calibration_preview', value })} /></div>
          {!calibration.canCompute && <Alert color="yellow">Scheibe nicht ausreichend erkannt. Ausrichtung oder Beleuchtung prüfen und das Kalibrierungsbild erneuern.</Alert>}
          <Group><Button disabled={disabled || !calibration.canCompute} onClick={() => onAction({ kind: 'calibration_commit' })}>Speichern</Button>
            <Button disabled={disabled} variant="default" onClick={() => onAction({ kind: 'calibration_cancel' })}>Abbrechen</Button></Group>
        </Stack> : <Text size="sm">Gespeicherte Linsenkorrektur: {settings?.lens ?? 0}</Text>}
        <NativeSelect label="Erkennungsmodell dieser Kamera" disabled={settingsDisabled} value={settings?.model ?? 's_960'}
          data={[{ value: 's_960', label: '960 px' }, { value: 's_1280', label: '1280 px' }]}
          onChange={event => patch({ model: event.currentTarget.value as 's_960' | 's_1280' })} />
        <Switch label="Regelmäßige Scheibenprüfung" checked={settings?.periodicBoardChecks ?? false} disabled={settingsDisabled}
          onChange={event => patch({ periodicBoardChecks: event.currentTarget.checked })} />
        <RecognitionSettings boardThreshold={settings?.boardThreshold ?? DEFAULT_BOARD_THRESHOLD}
          tipThreshold={settings?.tipThreshold ?? DEFAULT_TIP_THRESHOLD} confirmationFrames={settings?.confirmationFrames}
          disabled={settingsDisabled} onThresholds={value => patch({
            ...(value.board !== undefined ? { boardThreshold: value.board } : {}),
            ...(value.tip !== undefined ? { tipThreshold: value.tip } : {}),
          })} onConfirmationFrames={confirmationFrames => patch({ confirmationFrames })} />
      </Stack>
    </SimpleGrid>
  </Stack>;
}
