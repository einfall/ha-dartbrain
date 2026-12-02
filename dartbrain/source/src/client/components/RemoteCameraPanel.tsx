import {useEffect,useRef,useState} from 'react';
import {Alert,Button,Group,Modal,NativeSelect,NumberInput,SimpleGrid,Slider,Stack,Switch,Text} from '@mantine/core';
import type {CameraControlAction,CameraControlSnapshot,CameraSettingsPatch} from '../../shared/cameraControl';
import type {VideoFeedView} from '../hooks/useVideoFeed';

function Preview({source,stream,zoom=1,calibration,fallback}:{source?:HTMLCanvasElement|null;stream?:MediaStream|null;zoom?:number;calibration?:CameraControlSnapshot['calibration'];fallback?:CameraControlSnapshot['previewFrame']}){
 const canvas=useRef<HTMLCanvasElement>(null),video=useRef<HTMLVideoElement>(null);
 const [fresh,setFresh]=useState(false);
 useEffect(()=>{const remaining=fallback?Math.max(0,5000-(Date.now()-fallback.capturedAt)):0;setFresh(remaining>0);const timer=setTimeout(()=>setFresh(false),remaining);return()=>clearTimeout(timer);},[fallback]);
 useEffect(()=>{
  if(!stream||!video.current)return;const element=video.current;element.srcObject=stream;void element.play().catch(()=>{});
  return()=>{element.srcObject=null;};
 },[stream]);
 useEffect(()=>{
  if(!source)return;let frame=0;const paint=()=>{frame=requestAnimationFrame(paint);const target=canvas.current;if(!target||!source.width||!source.height)return;
   if(target.width!==source.width||target.height!==source.height){target.width=source.width;target.height=source.height;}
   target.getContext('2d')?.drawImage(source,0,0);
  };paint();return()=>cancelAnimationFrame(frame);
 },[source]);
 return <div style={{position:'relative',width:'100%',aspectRatio:'1',maxWidth:360,margin:'0 auto',overflow:'hidden',background:'#111'}} data-testid="camera-settings-preview">
  {source?<canvas ref={canvas} style={{width:'100%',height:'100%'}}/>:stream?<video ref={video} autoPlay muted playsInline style={{width:'100%',height:'100%',objectFit:'cover',transform:calibration?.active?undefined:`scale(${zoom})`}}/>:fresh&&fallback?<img data-testid="camera-settings-fallback" src={fallback.image} alt="Private Vorschau der ausgewählten Kamera" style={{width:'100%',height:'100%',objectFit:'contain'}}/>:<Text c="white" p="md">Warte auf ein aktuelles Bild der ausgewählten Kamera …</Text>}
  {calibration?.active&&<svg data-testid="remote-calibration-overlay" viewBox="0 0 1 1" aria-label="Kalibrierung der ausgewählten Kamera" style={{position:'absolute',inset:0,width:'100%',height:'100%',pointerEvents:'none'}} fill="none" stroke="#4ade80" strokeWidth={0.002}>
   {[...calibration.rings,...calibration.radials].map((line,i)=><polyline key={i} points={line.map(p=>p.join(',')).join(' ')}/>)}
  </svg>}
 </div>;
}
export function RemoteCameraPanel({label,state,busy,error,online,feed,stream,calibrationCanvas,onAction,onClose,onCamera}:{label:string;state?:CameraControlSnapshot;busy:boolean;error?:string;online:boolean;feed?:VideoFeedView|null;stream?:MediaStream|null;calibrationCanvas?:HTMLCanvasElement|null;onAction:(action:CameraControlAction)=>void;onClose:()=>void;onCamera:(active:boolean)=>void}){
 const [zoom,setZoom]=useState(1),[lens,setLens]=useState(0);
 const settings=state?.settings,calibration=state?.calibration;
 useEffect(()=>{if(settings)setZoom(settings.digitalZoom);},[settings?.digitalZoom]);
 useEffect(()=>{setLens(calibration?.lens??settings?.lens??0);},[calibration?.lens,settings?.lens]);
 const disabled=busy||!online||!state;
 const patch=(patch:CameraSettingsPatch)=>onAction({kind:'settings',patch});
 return <Modal opened onClose={onClose} title={'Kameraeinstellungen · '+label} aria-label={'Kameraeinstellungen · '+label} closeButtonProps={{'aria-label':'Kameraeinstellungen schließen'}} centered size="xl">
  <Stack>
   {state?.previewError&&<Alert color="yellow" role="status">{state.previewError}</Alert>}
   {(!online||error)&&<Alert color="orange" role="alert">{!online?'Dieses Gerät ist nicht verbunden. Die Einstellungen anderer Kameras bleiben erhalten.':error}</Alert>}
   {feed&&(feed.status==='stalled'||feed.status==='unavailable')&&<Alert color="yellow">Das Livebild ist unterbrochen. Der Gerätename kennzeichnet weiterhin die ausgewählte Kamera.</Alert>}
   <SimpleGrid cols={{base:1,sm:2}} spacing="lg">
   <Stack pos={{base:'static',sm:'sticky'}} top={0} style={{alignSelf:'start'}}>
   <Text fw={700}>{label}</Text>
   <Text size="sm">{state?.cameraLabel??'Kamera wird abgefragt'}{state?.cameraResolution?' · '+state.cameraResolution:''}</Text>
   <Preview source={calibration?.active?calibrationCanvas??null:feed?.status==='live'?feed.canvas:null} stream={stream} zoom={zoom} calibration={calibration} fallback={state?.previewFrame}/>
   <Text size="xs">{calibration?.active ? 'Kalibrierungs-Standbild. „Kalibrierungsbild erneuern“ nimmt ein aktuelles Bild auf.' : state?.previewFrame&&!feed?.canvas&&!stream ? 'Private Live-Vorschau · regelmäßig aktualisiert' : 'Livebild'} · {label}</Text>
   </Stack><Stack>
   <Group><Button variant="default" disabled={!online||busy} onClick={()=>onCamera(!state?.cameraActive)}>{state?.cameraActive?'Kamera beenden':'Kamera starten'}</Button>
    <Button variant="subtle" disabled={!online||busy} onClick={()=>onAction({kind:'preview'})}>Aktualisieren</Button></Group>
   {state&&<>
    {!calibration?.active&&<>
    <NativeSelect label="Kamera auf diesem Gerät" disabled={disabled||!!calibration?.active} value={state.cameraDeviceId} data={state.cameras.map(c=>({value:c.deviceId,label:c.label}))} onChange={event=>patch({cameraDeviceId:event.currentTarget.value})}/>
    <div><Text size="sm" id="remote-camera-zoom">Kamera-Zoom · {zoom.toFixed(2)}×</Text><Slider aria-label="Kamera-Zoom" thumbLabel="Kamera-Zoom" min={1} max={state.capabilities.digitalZoomMax} step={0.05} value={zoom} disabled={disabled||!!calibration?.active} onChange={setZoom} onChangeEnd={value=>patch({digitalZoom:value})}/></div>
    {state.capabilities.hardwareZoom&&<NumberInput label="Optischer Zoom" min={state.capabilities.hardwareZoom.min} max={state.capabilities.hardwareZoom.max} step={state.capabilities.hardwareZoom.step} value={settings!.hardwareZoom} disabled={disabled||!!calibration?.active} onChange={value=>typeof value==='number'&&patch({hardwareZoom:value})}/>}
    </>}
    <Group><Button disabled={disabled||!state.cameraActive} onClick={()=>onAction({kind:calibration?.active?'calibration_capture':'calibration_begin'})}>{calibration?.active?'Kalibrierungsbild erneuern':'Kalibrierung starten'}</Button></Group>
    {calibration?.active&&<Stack gap="xs">
     <Text fw={700}>Kalibrierung · {label}</Text><Text size="sm">Die grünen Linien auf die Drähte der Scheibe legen. Diese Kamera wertet während der Kalibrierung keine Würfe aus.</Text>
     <div><Text size="sm">Linsenkorrektur · {lens}</Text><Slider aria-label="Linsenkorrektur" thumbLabel="Linsenkorrektur" min={-100} max={100} value={lens} disabled={disabled} onChange={setLens} onChangeEnd={value=>onAction({kind:'calibration_preview',value})}/></div>
     {!calibration.canCompute&&<Alert color="yellow">Scheibe nicht ausreichend erkannt. Ausrichtung oder Beleuchtung prüfen und das Kalibrierungsbild erneuern.</Alert>}
     <Group><Button disabled={disabled||!calibration.canCompute} onClick={()=>onAction({kind:'calibration_commit'})}>Kalibrierung übernehmen</Button><Button disabled={disabled} variant="default" onClick={()=>onAction({kind:'calibration_cancel'})}>Kalibrierung abbrechen</Button></Group>
    </Stack>}
    {!calibration?.active&&<Text size="sm">Gespeicherte Linsenkorrektur: {settings!.lens}</Text>}
    {!calibration?.active&&<>
    <NativeSelect label="Erkennungsmodell dieser Kamera" disabled={disabled||!!calibration?.active} value={settings!.model} data={[{value:'s_960',label:'960 px'},{value:'s_1280',label:'1280 px'}]} onChange={event=>patch({model:event.currentTarget.value as 's_960'|'s_1280'})}/>
    <Switch label="Regelmäßige Scheibenprüfung" checked={settings!.periodicBoardChecks} disabled={disabled||!!calibration?.active} onChange={event=>patch({periodicBoardChecks:event.currentTarget.checked})}/>
    <NumberInput label="Scheibenerkennung – Mindestkonfidenz" min={0} max={1} step={0.05} value={settings!.boardThreshold} disabled={disabled||!!calibration?.active} onChange={value=>typeof value==='number'&&patch({boardThreshold:value})}/>
    <NumberInput label="Spitzenerkennung – Mindestkonfidenz" min={0} max={1} step={0.05} value={settings!.tipThreshold} disabled={disabled||!!calibration?.active} onChange={value=>typeof value==='number'&&patch({tipThreshold:value})}/>
    </>}
   </>}
   </Stack></SimpleGrid>
  </Stack>
 </Modal>;
}
