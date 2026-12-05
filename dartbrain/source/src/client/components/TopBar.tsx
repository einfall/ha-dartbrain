import './spectate.css';
import {
  ActionIcon,
  AppShell,
  Badge,
  Box,
  Button,
  Group,
  Indicator,
  Modal,
  Stack,
  Text,
  VisuallyHidden,
} from '@mantine/core';
import type { PairingCode } from '../hooks/useScoringDevices';
import { FullscreenButton } from './FullscreenButton';
import { NotificationInboxButton } from './NotificationInboxButton';
import { HomeButton } from './HomeButton';
import { ExitIcon, HistoryIcon, SettingsIcon } from './AppIcons';
import { Mark } from './Wordmark';
import { PairDeviceDialog } from './PairDeviceDialog';
import { useLayoutEditor } from '../layout/LayoutEditorContext';

interface TopBarProps {
  home?: boolean;
  onHome: () => void;
  matchHeader?: { spectator: boolean; exitLabel: string; onExit?: () => void; onOpenVisitHistory?: () => void };
  connected: boolean;
  pairedCount: number;
  pairing: boolean;
  pairingCode: PairingCode | null;
  onRequestPairingCode: () => void;
  onCancelPairing: () => void;
  onOpenSettings: () => void;
}

export function TopBar({
  home = false,
  onHome,
  matchHeader,
  connected,
  pairedCount,
  pairing,
  pairingCode,
  onRequestPairingCode,
  onCancelPairing,
  onOpenSettings,
}: TopBarProps) {
  const editor = useLayoutEditor();
  const connectionLabel = connected ? 'Connected' : 'Waiting for server…';
  const connection = (
    <Group component="span" gap={6} wrap="nowrap" role="status" aria-label={connectionLabel} title={connectionLabel}>
      <Text component="span" className="top-bar__connection-label" fz="sm"
        c={connected ? 'var(--dartbrain-accent)' : 'var(--dartbrain-tone-warning-fg)'} ta="right" truncate>
        {connectionLabel}
      </Text>
      {!connected && <Indicator color="yellow" processing size={9} position="middle-center" data-testid="connection-indicator">
        <Box component="span" display="block" w={10} h={10} aria-hidden />
      </Indicator>}
    </Group>
  );

  return (
    <>
      <AppShell.Header bg="var(--dartbrain-header-bg)" withBorder>
        <div className={`top-bar${matchHeader ? ' top-bar--match' : ''}`}>
          <div className="top-bar__brand">
            <Mark size="2.25rem" />
            <Stack gap={0} miw={0}>
              <span className="top-bar__brand-name">DartBrain</span>
              {home && <Text component="span" size="xs" lh={1} fw={500} c="dimmed">Version {__APP_VERSION__}</Text>}
            </Stack>
          </div>
          <Group gap="xs" wrap="nowrap" className="top-bar__actions">
            {matchHeader?.spectator && <Badge className="top-bar__spectator" color="yellow" aria-label="Zuschauermodus">Beobachten</Badge>}
            {matchHeader ? <VisuallyHidden>{connection}</VisuallyHidden> : connection}
            <NotificationInboxButton />
            <FullscreenButton />
            {!home && <>
            {matchHeader?.onOpenVisitHistory && (
              <ActionIcon size="lg" variant="default" className="top-bar__history" aria-label="Aufnahmeverlauf öffnen" title="Aufnahmeverlauf öffnen"
                onClick={matchHeader.onOpenVisitHistory}><HistoryIcon /></ActionIcon>
            )}

            {!matchHeader?.spectator && <ActionIcon variant={editor.editing ? 'light' : 'default'} size="lg" aria-label="Settings" title="Einstellungen"
              onClick={onOpenSettings}><SettingsIcon /></ActionIcon>}</>}
            {matchHeader?.onExit && <Button className="top-bar__exit" variant="default" aria-label={matchHeader.exitLabel}
              title={matchHeader.exitLabel} disabled={!connected && !matchHeader.spectator} onClick={matchHeader.onExit}>
              <span className="top-bar__exit-label">{matchHeader.exitLabel}</span>
              <span className="top-bar__exit-icon" aria-hidden="true"><ExitIcon /></span>
            </Button>}
            <HomeButton onHome={onHome} />
          </Group>
        </div>
      </AppShell.Header>

      <Modal stackId="camera-pairing" opened={pairing} onClose={onCancelPairing} title={home ? "Gerät verbinden" : "Pair scoring device"} aria-label={home ? "Gerät verbinden" : "Pair scoring device"} centered size="sm" zIndex={440}>
        <PairDeviceDialog language={home ? "de" : undefined} pairedCount={pairedCount} code={pairingCode} onRequest={onRequestPairingCode} onCancel={onCancelPairing} />
      </Modal>
    </>
  );
}
