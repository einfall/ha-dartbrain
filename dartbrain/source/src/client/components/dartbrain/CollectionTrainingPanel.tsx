import { Stack, Text } from '@mantine/core';
import type { DeviceView } from '../../hooks/useScoringDevices';
import { loadSettings, settingsForCamera } from '../../lib/scorerStorage';
import { deferredComponent } from '../DeferredComponent';

const TrainingEditor = deferredComponent(async () => ({ default: (await import('./TrainingEditor')).TrainingEditor }));

/** The complete existing collection workflow stays inside the camera menu's collection tab. */
export function CollectionTrainingPanel({ devices }: { devices: DeviceView[] }) {
  const saved = loadSettings();
  const model = settingsForCamera(saved, saved.camera).model;
  return <Stack>
    <Text size="sm">Spielmodell der Kamera dieser Anzeige: Original {model==='s_1280'?'1280':'960'} px</Text>
    {devices.map(device=><Text key={device.deviceId} size="xs">{device.label}: {device.cameraError??(!device.online?'Offline':device.cameraActive?'Kamera aktiv':'Kamera aus')}</Text>)}
    <TrainingEditor />
  </Stack>;
}
