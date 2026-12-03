import {CollectionModal as Modal} from './CollectionModal';
import { useState } from 'react';
import { ActionIcon,Alert,Button,Group,Indicator,Stack,Text } from '@mantine/core';
import type { DeviceView } from '../../hooks/useScoringDevices';
import { CameraIcon, CollectionIcon } from '../AppIcons';
import { loadSettings, settingsForCamera } from '../../lib/scorerStorage';
import { DartBrainSettings } from './DartBrainSettings';
import { CollectionControls } from './CollectionControls';
import { deferredComponent } from '../DeferredComponent';
import { SessionSummary } from './SessionSummary';
import { collectionAction,useCollectionStatus } from './collectionApi';
import { errorText } from './settingsApi';

const CollectionGallery = deferredComponent(async () => ({ default: (await import('./CollectionGallery')).CollectionGallery }));

export function CollectionStatusButton({devices}:{devices:DeviceView[]}) {
  const {status,error}=useCollectionStatus();
  const [opened,setOpened]=useState(false);
  const [training,setTraining]=useState(false);
  const [gallery,setGallery]=useState(false);
  const [captureError,setCaptureError]=useState('');
  const session=status?.sessions.find(s=>s.id===status.activeSessionId);
  const active=session?.state==='recording'&&!error;
  const label=active?'Bildsammlung aktiv':session?.state==='finishing'?'Bildziel erreicht – letzte Perspektiven':'Bildsammlung pausiert';
  const saved=loadSettings();
  const model=settingsForCamera(saved,saved.camera).model;
  return <Modal.Stack>
    <Indicator color={error?'orange':'red'} disabled={!active&&!error} size={7} offset={3}>
      <Button className="top-bar__collection-button" size="compact-sm" variant={active?'light':'default'} color={active?'red':undefined}
        leftSection={<CollectionIcon/>} title={label} aria-label={label} aria-haspopup="dialog" onClick={()=>setOpened(true)}>
        <span className="top-bar__collection-label">Sammlung</span>
      </Button>
    </Indicator>
    <Modal stackId="collection-status" opened={opened} onClose={()=>setOpened(false)} title="Bildsammlung und Modelltraining" aria-label="Bildsammlung und Modelltraining" centered size="md">
      <Stack>
        {(error||captureError)&&<Alert color="red" role="alert">{captureError||error}</Alert>}
        {session?<SessionSummary session={session}/>:<Text>Für diese Spielanzeige ist noch keine Sammelsession ausgewählt.</Text>}
        <Text size="sm">Ausgewähltes Spielmodell dieser Anzeige: Original {model==='s_1280'?'1280':'960'} px</Text>
        {devices.map(device=><Text key={device.deviceId} size="sm">{device.label||device.name}: {device.cameraError??(!device.online?'Offline':device.cameraActive?'Kamera aktiv':'Kamera aus')}
          {device.media==='disabled'?' · keine Medienfreigabe':''}</Text>)}
        <CollectionControls session={session} onReview={()=>{setOpened(false);setGallery(true);}} onTraining={()=>{setOpened(false);setTraining(true);}}/>
        {session?.state==='recording'&&<Group><ActionIcon size="lg" variant="light" aria-label="Übersehenen Wurf sichern" title="Übersehenen Wurf sichern"
          onClick={()=>{setCaptureError('');void collectionAction('capture',{kind:'missed'}).catch(reason=>setCaptureError(errorText(reason)));}}><CameraIcon/></ActionIcon>
          <Text size="sm">Übersehenen Wurf sichern – nur Bilder, keine Spielwertung</Text></Group>}
        <Text size="sm" c="dimmed">Kein Modelltraining gestartet. Datensätze und Training sind von der laufenden Aufnahme getrennt.</Text>
      </Stack>
    </Modal>
    {training&&<DartBrainSettings section="training" onClose={()=>setTraining(false)}/>}
    {gallery&&session&&<CollectionGallery sessionId={session.id} onClose={()=>setGallery(false)}/>}
  </Modal.Stack>;
}
