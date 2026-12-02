import { useState } from 'react';
import {
  ActionIcon,
  AppShell,
  Badge,
  Box,
  Button,
  Divider,
  Group,
  Indicator,
  Modal,
  Stack,
  Switch,
  Text,
  UnstyledButton,
} from '@mantine/core';
import type { DeviceView, PairingCode } from '../hooks/useScoringDevices';
import { textOf, type ViewText } from '../../shared/types';
import type { IpadCameraAction } from './IpadCameraPanel';
import { DartBrainSettings } from './dartbrain/DartBrainSettings';
import { FullscreenButton } from './FullscreenButton';
import { HomeButton } from './HomeButton';
import { CameraIcon, ExitIcon, HistoryIcon, SettingsIcon } from './AppIcons';
import { Mark } from './Wordmark';
import { AutoFitText } from './AutoFitText';
import { modeTextProps } from './modeText';
import { SOURCE_CODE_URL } from '../lib/links';
import { PairDeviceDialog } from './PairDeviceDialog';
import {CollectionStatusButton} from './dartbrain/CollectionStatusButton';
import { useLayoutEditor } from '../layout/LayoutEditorContext';
import {
  applyAppZoom,
  APP_ZOOM_STEP,
  loadAppZoom,
  MAX_APP_ZOOM,
  MIN_APP_ZOOM,
  saveAppZoom,
} from '../layout/appZoom';

interface TopBarProps {
  home?: boolean;
  onHome: () => void;
  matchHeader?: { headline: ViewText; spectator: boolean; exitLabel: string; onExit: () => void; onOpenVisitHistory?: () => void };
  ipadCamera?: IpadCameraAction;
  ipadEnabled?: boolean;
  connected: boolean;
  devices: DeviceView[];
  pairing: boolean;
  pairingCode: PairingCode | null;
  onRequestPairingCode: () => void;
  onCancelPairing: () => void;
  onCameraSettings: () => void;
  onDisconnectCamera?: () => void;
  /**
   * How a received board is drawn, which is why it sits under `Layout` rather than beside the media
   * switch: the camera menu decides whether video happens, and this decides what it looks like.
   */
  straightenVideo: boolean;
  onStraightenVideoChange: (enabled: boolean) => void;
}

export function TopBar({
  home = false,
  onHome,
  matchHeader,
  ipadCamera,
  ipadEnabled = false,
  connected,
  devices,
  pairing,
  pairingCode,
  onRequestPairingCode,
  onCancelPairing,
  onCameraSettings,
  onDisconnectCamera,
  straightenVideo,
  onStraightenVideoChange,
}: TopBarProps) {
  const editor = useLayoutEditor();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [frontendZoom, setFrontendZoom] = useState(() => loadAppZoom('frontend'));
  const scoring = devices.filter((device) => device.active && device.online).length;
  const camerasLabel = `Cameras${scoring > 0 ? ' · ' + scoring : ''}${ipadEnabled ? ' · iPad' : ''}`;
  // Nothing has ever been paired to this browser, so this control is the whole camera feature as far
  // as its user knows it exists. Filled and pulsing until it has been used once; the label stays
  // "Cameras", because what the control opens has not changed.
  const unpaired = devices.length === 0 && !ipadEnabled;
  const connectionLabel = connected ? 'Connected' : 'Waiting for server…';
  const connection = (
    <Group component="span" gap={6} wrap="nowrap" role="status" aria-label={connectionLabel} title={connectionLabel}>
      <Text component="span" className="top-bar__connection-label" fz="sm"
        c={connected ? 'var(--dartbrain-accent)' : 'var(--dartbrain-tone-warning-fg)'} ta="right" truncate>
        {connectionLabel}
      </Text>
      <Indicator color={connected ? 'green' : 'yellow'} processing={!connected} size={9} position="middle-center">
        <Box component="span" display="block" w={10} h={10} aria-hidden />
      </Indicator>
    </Group>
  );
  const headlineStyle = modeTextProps(matchHeader?.headline, { tone: 'accent', weight: 'bold' });
  const changeFrontendZoom = (change: number) => {
    setFrontendZoom((current) => {
      const next = saveAppZoom('frontend', current + change);
      applyAppZoom('frontend', next);
      return next;
    });
  };

  const layoutControls = <section className="dartbrain-settings__section">
    <Group justify="space-between" gap="md" wrap="nowrap">
      <Text fz="sm">Zoom</Text>
      <Group gap={6} wrap="nowrap">
        <ActionIcon
          variant="default"
          size="sm"
          aria-label="Increase zoom"
          title="Increase zoom"
          disabled={frontendZoom >= MAX_APP_ZOOM}
          onClick={() => changeFrontendZoom(APP_ZOOM_STEP)}
        >
          +
        </ActionIcon>
        <Text fz="sm" fw={600} ta="center" w="3rem" ff="monospace">
          {frontendZoom}%
        </Text>
        <ActionIcon
          variant="default"
          size="sm"
          aria-label="Decrease zoom"
          title="Decrease zoom"
          disabled={frontendZoom <= MIN_APP_ZOOM}
          onClick={() => changeFrontendZoom(-APP_ZOOM_STEP)}
        >
          −
        </ActionIcon>
      </Group>
    </Group>
    <Switch
      label="Straighten board video"
      description="Shows a remote board square-on, laid over the virtual board."
      checked={straightenVideo}
      onChange={(event) => onStraightenVideoChange(event.currentTarget.checked)}
    />
    {editor.active && (
      <Group justify="space-between" gap="sm" align="flex-start" wrap="nowrap">
        <Switch
          label="Edit Match Layout"
          description="Drag box headers and resize corners"
          checked={editor.editing}
          onChange={(event) => editor.setEditing(event.currentTarget.checked)}
          style={{ flex: 1 }}
        />
        <Badge variant="light" size="sm" mt={2}>{editor.active.breakpoint}</Badge>
      </Group>
    )}
    {editor.active && editor.editing && editor.active.optionalItems.length > 0 && (
      <>
        <Divider />
        <Stack gap="xs">
          <Text fz="xs" c="dimmed" fw={600} tt="uppercase">
            Optional cards · {editor.active.breakpoint}
          </Text>
          {editor.active.optionalItems.map((item) => (
            <Switch
              key={item.id}
              label={item.label}
              checked={item.enabled}
              onChange={(event) => editor.active?.setOptionalItemEnabled(
                item.id,
                event.currentTarget.checked,
              )}
            />
          ))}
        </Stack>
      </>
    )}
    {editor.active && <Button variant="default" color="red" onClick={editor.reset}>Reset layout</Button>}
    <Group gap="xs">
      <Button component="a" href={SOURCE_CODE_URL} target="_blank" rel="noopener noreferrer" variant="subtle">Source code</Button>
      {import.meta.env.PROD && <Button component="a" href="/THIRD-PARTY-NOTICES.txt" target="_blank" rel="noopener noreferrer"
        variant="subtle">Third-party notices</Button>}
    </Group>
  </section>;

  return (
    <>
      <AppShell.Header bg="var(--dartbrain-header-bg)" withBorder>
        <div className={`top-bar${matchHeader ? ' top-bar--match' : ''}`}>
          <div className="top-bar__brand" aria-label="DartBrain"><Mark /><span className="top-bar__brand-name">DartBrain</span></div>
          {matchHeader && <div className="top-bar__match">
            <AutoFitText component="h2" fitHeight={false} color={headlineStyle.c} fontWeight={headlineStyle.fw}
              fontFamily="var(--mantine-font-family-headings)" maximumFontSize={26} text={textOf(matchHeader.headline)} />
            {matchHeader.spectator && <Badge className="top-bar__spectator" color="yellow">spectating</Badge>}
          </div>}

          <Group gap="xs" wrap="nowrap" className="top-bar__actions">
            <CollectionStatusButton devices={devices}/>
            {onDisconnectCamera ? <UnstyledButton className="top-bar__connection-button"
              title="Kamera trennen" aria-label={connectionLabel + ' · Kamera trennen'} aria-haspopup="dialog"
              onClick={onDisconnectCamera}>{connection}</UnstyledButton> : connection}

            {!home && <><FullscreenButton />
            {matchHeader?.onOpenVisitHistory && (
              <ActionIcon size="lg" variant="default" className="top-bar__history" aria-label="Aufnahmeverlauf öffnen" title="Aufnahmeverlauf öffnen"
                onClick={matchHeader.onOpenVisitHistory}><HistoryIcon /></ActionIcon>
            )}

            <ActionIcon variant="filled" color={unpaired ? 'red' : scoring > 0 ? 'green' : ipadEnabled ? 'blue' : 'orange'}
              size="lg" title="Kameraeinstellungen" aria-label={camerasLabel} aria-haspopup="dialog"
              className={unpaired ? 'button-hint' : undefined} onClick={onCameraSettings}><CameraIcon /></ActionIcon>

            <ActionIcon variant={editor.editing ? 'light' : 'default'} size="lg" aria-label="Settings" title="Einstellungen"
              onClick={() => setSettingsOpen(true)}><SettingsIcon /></ActionIcon></>}
            {matchHeader && <Button className="top-bar__exit" variant="default" aria-label={matchHeader.exitLabel}
              title={matchHeader.exitLabel} disabled={!connected && !matchHeader.spectator} onClick={matchHeader.onExit}>
              <span>{matchHeader.exitLabel}</span><ExitIcon />
            </Button>}
            <HomeButton onHome={onHome} />
          </Group>
        </div>
      </AppShell.Header>

      {settingsOpen && <DartBrainSettings ipadCamera={ipadCamera} layoutControls={layoutControls} onClose={() => setSettingsOpen(false)} />}
      <Modal opened={pairing} onClose={onCancelPairing} title={home ? "Gerät verbinden" : "Pair scoring device"} aria-label={home ? "Gerät verbinden" : "Pair scoring device"} centered size="sm" zIndex={440}>
        <PairDeviceDialog language={home ? "de" : undefined} pairedCount={devices.length} code={pairingCode} onRequest={onRequestPairingCode} onCancel={onCancelPairing} />
      </Modal>
    </>
  );
}
