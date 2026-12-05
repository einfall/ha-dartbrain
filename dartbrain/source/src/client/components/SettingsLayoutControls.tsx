import { useState } from 'react';
import { ActionIcon, Badge, Button, Divider, Group, Stack, Switch, Text } from '@mantine/core';
import { SOURCE_CODE_URL } from '../lib/links';
import { useLayoutEditor } from '../layout/LayoutEditorContext';
import {
  applyAppZoom,
  APP_ZOOM_STEP,
  loadAppZoom,
  MAX_APP_ZOOM,
  MIN_APP_ZOOM,
  saveAppZoom,
} from '../layout/appZoom';

export function SettingsLayoutControls({ onOpenGuide, straightenVideo, onStraightenVideoChange }: {
  onOpenGuide: () => void;
  straightenVideo: boolean;
  onStraightenVideoChange: (enabled: boolean) => void;
}) {
  const editor = useLayoutEditor();
  const [frontendZoom, setFrontendZoom] = useState(() => loadAppZoom('frontend'));
  const changeFrontendZoom = (change: number) => {
    setFrontendZoom((current) => {
      const next = saveAppZoom('frontend', current + change);
      applyAppZoom('frontend', next);
      return next;
    });
  };

  return <section className="dartbrain-settings__section">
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
      <Button variant="subtle" onClick={onOpenGuide}>Spielanleitung mit Bildern</Button>
      <Button component="a" href={SOURCE_CODE_URL} target="_blank" rel="noopener noreferrer" variant="subtle">Source code</Button>
      {import.meta.env.PROD && <Button component="a" href="/THIRD-PARTY-NOTICES.txt" target="_blank" rel="noopener noreferrer"
        variant="subtle">Third-party notices</Button>}
    </Group>
  </section>;

}
