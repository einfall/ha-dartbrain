import { Group, Stack, Text } from '@mantine/core';
import type { CurrentVisit } from '../../shared/types';
import { CameraIcon, DartboardIcon } from './AppIcons';
import type { BoardCameraControl } from './IpadCameraPanel';
import './board-camera.css';

const cameraLabels = {
  off: 'Keine Kamera verbunden', searching: 'Scheibe nicht erkannt',
  ready: 'Scheibe erkannt', error: 'Kamerafehler',
};

function StatusIcon({ status, waiting }: { status: BoardCameraControl['status']; waiting: boolean }) {
  if (waiting) return <DartboardIcon />;
  if (status === 'off') return <CameraIcon crossedOut />;
  if (status === 'searching') return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="10" cy="10" r="6.5" /><path d="m15 15 6 6" />
  </svg>;
  if (status === 'error') return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M10.3 4a2 2 0 0 1 3.4 0l8 14a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3Z" />
    <path d="M12 9v5m0 3h.01" />
  </svg>;
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9" /><path d="m7.5 12 3 3 6-6" />
  </svg>;
}

/** One icon belongs to the whole status block, including its second line. */
export function BoardCameraStatus({ camera, visit, dartsPerVisit, awaitingClear, manual }: {
  camera: BoardCameraControl; visit: CurrentVisit | null | undefined; dartsPerVisit: number; awaitingClear: boolean; manual?: boolean;
}) {
  const waiting = awaitingClear && Boolean(camera.stream || camera.scoring) && camera.status !== 'error';
  const label = manual ? 'Manuelle Eingabe' : waiting ? 'Scheibe nicht leer' : cameraLabels[camera.status];
  const dartCount = visit?.darts.length ?? 0;
  const last = visit?.darts.at(-1);
  const recorded = last
    ? `Dart ${dartCount} ${last.corrected ? 'korrigiert' : last.detection ? 'erkannt' : 'manuell erfasst'} (${last.score.label}) · `
    : '';
  const skipped = visit?.darts.findIndex(dart => dart.unfilled) ?? -1;
  const next = skipped < 0 && (visit?.locked || dartCount >= dartsPerVisit) ? 'Aufnahme komplett'
    : `Dart ${(skipped < 0 ? dartCount : skipped) + 1} noch nicht erkannt${visit?.confirmCameraMisses ? ' · Fehlwürfe prüfen' : ''}`;
  const detail = manual ? 'Kamera-Wertung pausiert'
    : camera.status === 'error' && camera.message ? camera.message
    : awaitingClear ? 'Darts entfernen – die Kamera wartet auf ein leeres Board.'
    : camera.scoring ? recorded + next : 'Keine automatische Erkennung';

  return <Group gap="xs" wrap="nowrap" align="center" className="match-board__camera" data-status={camera.status}
    data-waiting={waiting || undefined} role="status">
    <span className="match-board__status-icon" data-status-icon={waiting ? 'board-not-empty' : camera.status}>
      <StatusIcon status={camera.status} waiting={waiting} />
    </span>
    <Stack gap={2} miw={0}>
      <Text size="xs" lh={1.2} fw={700}>{label}</Text>
      <Text size="xs" lh={1.2} className="match-board__recognition">{detail}</Text>
    </Stack>
  </Group>;
}
