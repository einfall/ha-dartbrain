import { useEffect, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import { Alert, Button, Group, Loader, Modal, Paper, Stack, Text } from '@mantine/core';
import type { ScorerIdentity } from '../lib/scorerStorage';
import type { StillSource } from '../hooks/useStillResponder';
import type { TipDetectorState } from '../../shared/vision/detectorSettings';
import type { BoardCalibrationConfirmation } from './BoardCalibrationOverlay';
import { cameraDiagnostic, cameraDiagnosticsStatus, subscribeCameraDiagnostics, traceCameraStep } from '../lib/cameraDiagnostics';

export interface IpadCameraAction {
  label: string;
  onClick: () => void;
  disabled: boolean;
}

export interface BoardCameraState {
  status: 'off' | 'searching' | 'ready' | 'error';
  stream: MediaStream | null;
  label?: string;
  cameraName?:string;
  scoring?: boolean;
  digitalZoom?: number;
  recognitionModels?: { model: string; tipDetector?: TipDetectorState };
  calibrationConfirmation?: BoardCalibrationConfirmation;
  calibrationCanvas?:HTMLCanvasElement|null;
  message?: string;
}

export interface BoardCameraControl extends BoardCameraState {
  onSettings: () => void;
}

export const IPAD_CAMERA_PANEL = 'ipad-camera-panel';
const diagnosisLabels = {
  connecting: 'Kameradiagnose verbindet …',
  connected: 'Kameradiagnose aktiv · Protokoll am Server angekommen',
  unreachable: 'Kameradiagnose · Der Server hat das Protokoll nicht bestätigt',
};

export function revealIpadCamera() {
  const panel = document.getElementById(IPAD_CAMERA_PANEL);
  panel?.focus({ preventScroll: true });
  panel?.scrollIntoView({ block: 'nearest' });
}

/** Load the camera code on demand. A failed download leaves the scoreboard usable. */
export function IpadCameraPanel({ identity, name, error, onStop, stillSource, awaitingBoardClear, controlsOnly, settingsRequest,
  cameraOptions, onRequestDisconnect, onBoardCameraChange }: {
  identity: ScorerIdentity | null;
  name: string;
  error: string | null;
  onStop: () => void;
  stillSource: RefObject<StillSource | null>;
  awaitingBoardClear: boolean;
  controlsOnly?: boolean;
  settingsRequest: number;
  cameraOptions: ReactNode;
  onRequestDisconnect: () => void;
  onBoardCameraChange: (state: BoardCameraState) => void;
}) {
  const [Scorer, setScorer] = useState<typeof import('../ScorerApp').ScorerApp>();
  const [loadError, setLoadError] = useState(false);
  const diagnostics = useSyncExternalStore(subscribeCameraDiagnostics, cameraDiagnosticsStatus);
  useEffect(() => { if (!controlsOnly) revealIpadCamera(); }, []);
  useEffect(() => {
    if (error) cameraDiagnostic('ipad.panel-error', { message: error });
    if (!identity || error) return;
    let current = true;
    void traceCameraStep('ipad.load-panel', () => import('../ScorerApp')).then(module => {
      if (current) setScorer(() => module.ScorerApp);
    }).catch(() => { if (current) setLoadError(true); });
    return () => { current = false; };
  }, [identity, error]);
  const message = error ?? (loadError ? 'Die Kameraoberfläche konnte nicht geladen werden.' : null);
  useEffect(() => {
    if (message) onBoardCameraChange({ status: 'error', stream: null, message });
  }, [message, onBoardCameraChange]);
  return (
    <section id={IPAD_CAMERA_PANEL} data-testid={IPAD_CAMERA_PANEL} tabIndex={-1}
      className={'ipad-camera-panel' + (controlsOnly ? ' ipad-camera-panel--in-board' : '')} aria-label={name}
      inert={controlsOnly}>
      {diagnostics !== 'off' && <Text size="xs" role="status" mb="xs">{diagnosisLabels[diagnostics]}</Text>}
      {message || !Scorer || !identity ? (
        <Paper withBorder p="sm">
          <Group justify="space-between" gap="sm">
            {message ? <Alert color="orange" role="alert">{message}</Alert> : (
              <Group gap="xs" role="status"><Loader size="sm" /><Text size="sm">Kamera wird eingerichtet …</Text></Group>
            )}
            <Button variant="default" onClick={onStop}>Abbrechen</Button>
          </Group>
        </Paper>
      ) : <Scorer key={identity.deviceId} embedded={identity} embeddedName={name} onStop={onStop}
        embeddedStills={stillSource} awaitingBoardClear={awaitingBoardClear} settingsRequest={settingsRequest}
        cameraOptions={cameraOptions} onRequestDisconnect={onRequestDisconnect} onBoardCameraChange={onBoardCameraChange} />}
      {message && settingsRequest > 0 && <Modal opened title="Kameraeinstellungen" centered onClose={onStop}>
        <Stack><Alert color="orange">{message}</Alert>{cameraOptions}</Stack>
      </Modal>}
    </section>
  );
}
