import { Button, Group, Menu, Text } from '@mantine/core';
import { CameraIcon } from './AppIcons';
import './board-camera.css';

export interface BoardCameraChoice { id: string; label: string; available: boolean; reason?: string; displayLabel?: string }

export function BoardCameraPicker({ choices, selected, cameraCount, onSelect, onManage }: {
  choices: BoardCameraChoice[];
  selected: string | null;
  cameraCount: number;
  onSelect: (id: string | null) => void;
  onManage: () => void;
}) {
  const choice = choices.find(camera => camera.id === selected);
  const label = choice?.displayLabel ?? choice?.label ?? (selected ? 'Kamera nicht verfügbar' : 'Grafische Scheibe');

  return <div className="board-camera-picker" data-selected-camera={selected??''}>
    <Group gap={5} wrap="nowrap" justify="flex-end" className="board-camera-picker__actions">
      <Menu withinPortal position="bottom-end">
        <Menu.Target><Button size="compact-xs" variant="default" aria-label="Ansicht wählen" title="Grafik oder Livebild wählen">Ansicht</Button></Menu.Target>
        <Menu.Dropdown>
          <Menu.Item onClick={() => onSelect(null)}>Grafik</Menu.Item>
          {choices.map(camera => <Menu.Item key={camera.id} disabled={!camera.available} title={camera.reason}
            onClick={() => onSelect(camera.id)}>{camera.label}</Menu.Item>)}
        </Menu.Dropdown>
      </Menu>
      <Button size="compact-xs" variant="default" leftSection={<CameraIcon />} aria-label="Kameras"
        title={`${cameraCount} Kameras verbunden – verbinden, verwalten und einstellen`} onClick={onManage}>
        <span data-testid="connected-camera-count">{cameraCount}</span>
      </Button>
    </Group>
    <Text size="xs" fw={600} className="board-camera-picker__selected-name" truncate
      data-testid="selected-camera-name" title={label}>{label}</Text>
  </div>;
}
