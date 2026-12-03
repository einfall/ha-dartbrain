import { useState } from 'react';
import { Box, Button, Card, Divider, Group, SimpleGrid, Stack, Switch, Text } from '@mantine/core';
import type { DeviceView } from '../hooks/useScoringDevices';

interface CameraDeviceOptionsProps {
  connected: boolean;
  pairing: boolean;
  devices: DeviceView[];
  media: boolean | null;
  boardCamera: string | null;
  onStartPairing: () => void;
  onMediaChange: (enabled: boolean) => void;
  onBoardCameraChange: (deviceId: string | null) => void;
  onGrab: (deviceId: string) => void;
  onRelease: (deviceId: string) => void;
  onForget: (deviceId: string) => void;
  onSetCamera: (deviceId: string, active: boolean) => void;
  onPowerOff: (deviceId: string) => void;
}

export function CameraDeviceOptions({
  connected, pairing, devices, media, boardCamera, onStartPairing, onMediaChange, onBoardCameraChange,
  onGrab, onRelease, onForget, onSetCamera, onPowerOff,
}: CameraDeviceOptionsProps) {
  return (
    <Stack gap="sm">
      <Group justify="space-between" gap="xs">
        <Button size="xs" onClick={onStartPairing} disabled={!connected || pairing}
          className={devices.length === 0 ? 'button-hint' : undefined}>Pair scoring device</Button>
        {media !== null && <Switch label="Kamerabilder im Spiel teilen" checked={media}
          onChange={event => onMediaChange(event.currentTarget.checked)} />}
      </Group>
      {devices.length === 0 && <Text size="sm" c="dimmed">No scoring devices paired to this browser yet.</Text>}
      {devices.length > 0 && <SimpleGrid minColWidth={230} spacing="sm">
        {devices.map(device => <DeviceBox key={device.deviceId} device={device} boardCamera={media ? boardCamera : null}
          showBoardCamera={media !== null} onBoardCameraChange={on => onBoardCameraChange(on ? device.deviceId : null)}
          onGrab={() => onGrab(device.deviceId)} onRelease={() => onRelease(device.deviceId)} onForget={() => onForget(device.deviceId)}
          onSetCamera={active => onSetCamera(device.deviceId, active)} onPowerOff={() => onPowerOff(device.deviceId)} />)}
      </SimpleGrid>}
    </Stack>
  );
}

export interface DeviceBoxProps {
  showCameraToggle?: boolean;
  device: DeviceView;
  boardCamera: string | null;
  showBoardCamera: boolean;
  onBoardCameraChange: (on: boolean) => void;
  onGrab: () => void;
  onRelease: () => void;
  onForget: () => void;
  onSetCamera: (active: boolean) => void;
  onPowerOff: () => void;
}

export function DeviceBox({
  showCameraToggle = true,
  device,
  boardCamera,
  showBoardCamera,
  onBoardCameraChange,
  onGrab,
  onRelease,
  onForget,
  onSetCamera,
  onPowerOff,
}: DeviceBoxProps) {
  const [confirmingPowerOff, setConfirmingPowerOff] = useState(false);
  const reachable = device.active && device.online;
  // Only a phone willing to send live video can be the board camera. A stills phone still takes dart
  // evidence without being nominated; nominating it would be a switch that did nothing.
  const streams = device.media === 'video';

  return (
    <Card
      withBorder
      bg="var(--dartbrain-surface-sunken)"
      padding="sm"
      role="group"
      aria-label={`Scoring device: ${device.label}`}
    >
      <Stack gap="xs">
        <Group justify="space-between" gap="xs" wrap="nowrap">
          <Group gap="xs" wrap="nowrap" miw={0}>
            <Box w={8} h={8} bg={statusColor(device)} style={{ borderRadius: '50%', flexShrink: 0 }} />
            <Text fz="sm" truncate data-testid="device-name">{device.label}</Text>
          </Group>
          <Text fz="xs" c="dimmed" style={{ flexShrink: 0 }} data-testid="device-status">
            {statusLabel(device)}
          </Text>
        </Group>

        <Group gap="xs">
          {reachable && showCameraToggle && (
            <Button
              size="compact-xs"
              variant="default"
              onClick={() => onSetCamera(!device.cameraActive)}
              disabled={device.cameraPending}
            >
              {device.cameraPending ? '…' : device.cameraActive ? 'Camera off' : 'Camera on'}
            </Button>
          )}
          <Button size="compact-xs" variant={device.active ? 'default' : 'light'} onClick={device.active ? onRelease : onGrab}>
            {device.active ? 'Release' : 'Use here'}
          </Button>
          <Button size="compact-xs" variant="subtle" color="gray" onClick={onForget}>Forget</Button>
        </Group>

        {device.cameraError && <Text fz="xs" c="var(--dartbrain-tone-warning-fg)">{device.cameraError}</Text>}

        {showBoardCamera && reachable && (
          <Switch
            label="Live-Boardkamera für Mitspieler"
            description={device.media === 'disabled'
              ? 'This device is not sharing its view'
              : device.media === 'stills' ? 'Stills only — takes dart evidence, no live video' : undefined}
            // A nomination outlives a phone dropping to stills, and comes back with live video.
            checked={streams && boardCamera === device.deviceId}
            disabled={!streams}
            onChange={(event) => onBoardCameraChange(event.currentTarget.checked)}
          />
        )}

        {reachable && (
          <>
            <Divider />
            {confirmingPowerOff ? (
              <Stack gap="xs">
                <Text fz="xs" c="dimmed">It will disconnect until somebody wakes it at the board.</Text>
                <Group gap="xs" justify="flex-end">
                  <Button size="compact-xs" variant="default" onClick={() => setConfirmingPowerOff(false)}>Cancel</Button>
                  <Button
                    size="compact-xs"
                    color="red"
                    onClick={() => { setConfirmingPowerOff(false); onPowerOff(); }}
                  >
                    Power off
                  </Button>
                </Group>
              </Stack>
            ) : (
              <Button size="compact-xs" variant="subtle" color="gray" onClick={() => setConfirmingPowerOff(true)}>
                Power off
              </Button>
            )}
          </>
        )}
      </Stack>
    </Card>
  );
}

function statusColor(device: DeviceView): string {
  if (!device.active) return 'var(--dartbrain-tone-muted-fg)';
  if (device.cameraActive) return 'var(--dartbrain-accent)';
  if (device.online) return 'var(--dartbrain-tone-info-fg)';
  return 'var(--dartbrain-tone-muted-fg)';
}

function statusLabel(device: DeviceView): string {
  if (device.poweredOff) return 'powered off';
  if (!device.active) return 'not in use here';
  if (device.cameraActive) return 'camera on';
  if (device.online) return 'connected';
  return 'offline';
}
