import {useEffect,useRef,useState} from 'react';
import type { CameraControlAction,CameraControlSnapshot } from '../../shared/cameraControl';
import {MAX_CAMERA_STATE_BYTES,validCameraControlAction} from '../../shared/cameraControl';
import type {Point2D,Keypoint} from '../../shared/vision/types';
import type {useVisionRuntime} from './useVisionRuntime';
import {CameraRemoteBridge} from '../lib/cameraRemoteBridge';
import {computeDistortionCorrectedSpider} from '../vision/lensGeometry';
import {sliderValueToLensK1} from '../../shared/vision/lensDistortion';
import {getCenterSquareCrop,MAX_DIGITAL_ZOOM} from '../vision/frame';
import {loadSettings,settingsForCamera} from '../lib/scorerStorage';
import {waitForFreshCameraFrame} from '../vision/camera';

type Vision=ReturnType<typeof useVisionRuntime>;
const rounded=(n:number)=>Math.round(n*10000)/10000;
const simplify=(points:Point2D[],maximum:number)=>points.filter((_,i)=>i===points.length-1||i%Math.max(1,Math.ceil(points.length/maximum))===0).map(([x,y])=>[rounded(x),rounded(y)] as Point2D);

/** Wait for the previous scan, then require a newly completed calibration frame, never a cache. */
export async function freshCalibrationFrame(runtime:Pick<NonNullable<Vision['runtimeRef']['current']>,'inferenceBusy'|'setKeepInputFrame'|'infer'>,
 readFrame:()=>Vision['frameRef']['current'],stillCurrent:()=>boolean,timeoutMs=8000){
 const deadline=Date.now()+timeoutMs;
 const check=()=>{if(!stillCurrent())throw new Error('Die ausgewählte Kamera hat sich geändert. Kalibriere sie erneut.');};
 while(runtime.inferenceBusy){check();if(Date.now()>=deadline)throw new Error('Die Kamera ist noch ausgelastet. Kalibrierung erneut starten.');await new Promise(resolve=>setTimeout(resolve,20));}
 check();
 // Discard any old calibration square before asking for the current model/zoom input.
 runtime.setKeepInputFrame(false);runtime.setKeepInputFrame(true);
 const previous=readFrame();let timeout:ReturnType<typeof setTimeout>|undefined;
 try{
  await Promise.race([runtime.infer('remote-calibration'),new Promise<never>((_,reject)=>{timeout=setTimeout(()=>reject(new Error('Die Kamera hat kein neues Kalibrierungsbild geliefert.')),Math.max(1,deadline-Date.now()));})]);
 }finally{clearTimeout(timeout);}
 check();const frame=readFrame();
 if(!frame||frame===previous)throw new Error('Die Kamera hat kein neues Kalibrierungsbild geliefert.');
 return frame;
}

/** Runs on the selected camera, so settings and calibration never leave that device's storage. */
export function useRemoteCameraRuntime(vision:Vision,bridge:CameraRemoteBridge|undefined){
 const current=useRef(vision);current.current=vision;
 const calibration=useRef<{originalLens:number;lens:number;keypoints:Keypoint[];wasArmed:boolean;cameraLabel:string;cameraDeviceId:string|undefined;model:string;zoom:number;hardwareZoom:number;frozen:HTMLCanvasElement|null;runtime:NonNullable<Vision['runtimeRef']['current']>}|null>(null);
 const [calibrating,setCalibrating]=useState(false);
 const [calibrationCanvas,setCalibrationCanvas]=useState<HTMLCanvasElement|null>(null);
 useEffect(()=>{
  const r=vision.runtimeRef.current;
  bridge?.transmission?.setCamera(r?.camera.active?`${r.camera.label}\0${r.camera.settings.deviceId??vision.cameraDeviceId}`:null);
 },[bridge,vision.cameraLabel,vision.cameraDeviceId,vision.cameraActive,vision.runtimeRef]);
 useEffect(()=>{
  if(!bridge)return;
  let lease:ReturnType<typeof setTimeout>|undefined;
  let previewLease:ReturnType<typeof setTimeout>|undefined;
  const matches=(active:NonNullable<typeof calibration.current>)=>active.runtime.camera.active&&active.runtime.camera.label===active.cameraLabel&&active.runtime.camera.settings.deviceId===active.cameraDeviceId&&active.runtime.modelKey===active.model&&active.runtime.digitalZoom===active.zoom&&Number((active.runtime.camera.settings as {zoom?:number}).zoom??active.runtime.camera.storedZoom()??1)===active.hardwareZoom;
  const cancel=()=>{
   clearTimeout(lease);
   const active=calibration.current;if(!active)return;
   calibration.current=null;
   const same=matches(active);
   if(same)active.runtime.setLensCalibration(active.originalLens);active.runtime.setKeepInputFrame(false);
   if(same&&active.wasArmed)active.runtime.motion.arm();
   setCalibrating(false);setCalibrationCanvas(null);
  };
  const renewLease=()=>{clearTimeout(lease);if(calibration.current)lease=setTimeout(cancel,30000);};
  const snapshot=():CameraControlSnapshot=>{
   const v=current.current,r=v.runtimeRef.current,s=settingsForCamera(loadSettings(),r?.camera.label??'');
   if(!r)throw new Error('Die Kamera ist noch nicht bereit.');
   const active=calibration.current;
   const projection=active?computeDistortionCorrectedSpider(active.keypoints,sliderValueToLensK1(active.lens),s.boardThreshold,true):null;
   return {transmission:bridge.transmission?.getSnapshot(),cameraLabel:r.camera.label,cameraDeviceId:r.camera.settings.deviceId??v.cameraDeviceId,cameraActive:r.camera.active,cameraResolution:r.cameraResolution,
    cameras:v.cameras.map(c=>({deviceId:c.deviceId,label:c.label})),settings:{model:r.modelKey==='s_1280'?'s_1280':'s_960',digitalZoom:r.digitalZoom,hardwareZoom:Number((r.camera.settings as {zoom?:number}).zoom??r.camera.storedZoom()??1),
     lens:r.lensCalibration,boardThreshold:s.boardThreshold,tipThreshold:s.tipThreshold,confirmationFrames:s.confirmationFrames,periodicBoardChecks:s.periodicBoardChecks,boardMask:s.boardMask,
     tipDetector:s.tipDetector,detectorState:r.tipDetector,localTipModels:v.localTipModels},
    capabilities:{hardwareZoom:r.camera.zoomRange(),digitalZoomMax:MAX_DIGITAL_ZOOM},
    calibration:active?{active:true,lens:active.lens,originalLens:active.originalLens,canCompute:projection!.canCompute,
     rings:projection!.rings.map(p=>simplify(p,32)),radials:projection!.radials.map(p=>simplify(p,4)),keypoints:active.keypoints.slice(0,32).map(k=>k.map(rounded))}:null};
  };
  const capture=async()=>{
   const active=calibration.current;if(!active)return;
   const frame=await freshCalibrationFrame(active.runtime,()=>current.current.frameRef.current,()=>calibration.current===active&&matches(active));
   if(calibration.current!==active)return;
   if(!matches(active)){cancel();throw new Error('Die ausgewählte Kamera hat sich geändert. Kalibriere sie erneut.');}
   const canvas=document.createElement('canvas');canvas.width=canvas.height=active.runtime.inputSize;
   if(!active.runtime.drawInputFrame(canvas.getContext('2d')!,canvas.width))throw new Error('Die Kamera hat kein Kalibrierungsbild geliefert.');
   active.keypoints=frame.keypoints;active.frozen=canvas;setCalibrationCanvas(canvas);
  };
  const handle=async(action:CameraControlAction,isCurrent:()=>boolean,previewToken?:string):Promise<CameraControlSnapshot>=>{
   const ensureCurrent=()=>{if(!isCurrent())throw new Error('Die Kameraverbindung hat sich geändert.');};
   ensureCurrent();
   if(calibration.current&&!matches(calibration.current))cancel();
   if(!validCameraControlAction(action))throw new Error('Ungültige Kameraeinstellung.');
   const v=current.current,r=v.runtimeRef.current;if(!r)throw new Error('Die Kamera ist noch nicht bereit.');
   if(action.kind==='read'){renewLease();await v.listCameras(false);return snapshot();}
   const preview=async():Promise<CameraControlSnapshot>=>{
    const r=current.current.runtimeRef.current;
    if(!r)throw new Error('Die Kamera ist noch nicht bereit.');
    if(!r.camera.active)return {...snapshot(),previewError:'Die ausgewählte Kamera ist ausgeschaltet.'};
    try{
     const video=current.current.videoElement();if(!video)throw new Error('Das Kamerabild fehlt.');
     const stream=video.srcObject;
     const cameraDeviceId=r.camera.settings.deviceId;
     const zoom=r.digitalZoom,model=r.modelKey;
     const hardwareZoom=Number((r.camera.settings as {zoom?:number}).zoom??r.camera.storedZoom()??1);
     const frozenCalibration=calibration.current,frozen=frozenCalibration?.frozen;
     if(!calibration.current)await waitForFreshCameraFrame(video);
     ensureCurrent();
     const checkSource=()=>{
      ensureCurrent();
      if(current.current.runtimeRef.current!==r||video.srcObject!==stream||!r.camera.active||r.camera.settings.deviceId!==cameraDeviceId||
       r.digitalZoom!==zoom||r.modelKey!==model||Number((r.camera.settings as {zoom?:number}).zoom??r.camera.storedZoom()??1)!==hardwareZoom||calibration.current!==frozenCalibration)throw new Error('Die Kameraverbindung hat sich geändert.');
     };
     checkSource();
     const canvas=document.createElement('canvas');let image:string|undefined;
     const transmissionEpoch=bridge.transmission?.getEpoch();
     const draw=(size:number)=>{
      canvas.width=canvas.height=size;const context=canvas.getContext('2d')!;
      if(calibration.current){if(!frozen)throw new Error('Das Kalibrierungsbild fehlt.');context.drawImage(frozen,0,0,size,size);}
      else{const crop=getCenterSquareCrop(video,r.digitalZoom);context.drawImage(video,crop.cropX,crop.cropY,crop.cropSize,crop.cropSize,0,0,size,size);}
     };
     if(previewToken&&/^[a-f0-9-]{36}$/.test(previewToken)){
      draw(calibration.current?r.inputSize:Math.min(r.inputSize,960));
      const jpeg=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',.92));
      checkSource();if(!jpeg||jpeg.size>2*1024*1024)throw new Error('Das Kamerabild konnte nicht vorbereitet werden.');
      // Uploads use this page's rewritten HTTP root; the wire reference remains canonical so the
      // server can bind it to exactly this request even when this camera is itself inside Ingress.
      const url='/api/dartbrain/camera-preview/'+previewToken;
      const reference='/'+['api','dartbrain','camera-preview',previewToken].join('/');
      const response=await fetch(url,{method:'POST',headers:{'Content-Type':'image/jpeg'},body:jpeg,credentials:'same-origin',signal:AbortSignal.timeout(6000)});
      checkSource();if(!response.ok)throw new Error('Die private Bildübertragung ist fehlgeschlagen.');
      bridge.transmission?.record(calibration.current?'calibration':'preview',jpeg.size,canvas.width,canvas.height,transmissionEpoch);
      bridge.setControlPreview(true);clearTimeout(previewLease);previewLease=setTimeout(()=>bridge.setControlPreview(false),12000);
      return {...snapshot(),previewFrame:{image:reference,capturedAt:Date.now()}};
     }
     // Legacy cameras without the private upload handshake stay inside the socket size limit.
     for(const [size,quality] of [[256,.6],[224,.48],[192,.4],[128,.35],[96,.3]]){
      draw(size);const candidate=canvas.toDataURL('image/jpeg',quality);
      if(candidate.length<=10000&&new TextEncoder().encode(JSON.stringify({...snapshot(),previewFrame:{image:candidate,capturedAt:Date.now()}})).length<=MAX_CAMERA_STATE_BYTES){image=candidate;break;}
     }
     checkSource();if(!image)throw new Error('Die private Vorschau ist zu groß.');
     bridge.setControlPreview(true);clearTimeout(previewLease);previewLease=setTimeout(()=>bridge.setControlPreview(false),12000);
     return bridge.preparePreview({...snapshot(),previewFrame:{image,capturedAt:Date.now()}},new TextEncoder().encode(image).length,canvas.width,canvas.height,Boolean(calibration.current));
    }catch(error){ensureCurrent();return {...snapshot(),previewError:error instanceof Error?error.message:'Die Kamera liefert kein aktuelles Bild.'};}
   };
   if(action.kind==='preview'){renewLease();return preview();}
   if(action.kind==='calibration_cancel'){cancel();return snapshot();}
   // Choosing a concrete input is the explicit bootstrap when the device has several cameras
   // and no remembered choice. It cannot require a live preview that only starting it can supply.
   if(action.kind==='settings'&&Object.keys(action.patch).length===1&&action.patch.cameraDeviceId!==undefined){
    if(calibration.current)throw new Error('Kalibrierung zuerst übernehmen oder abbrechen.');
    const id=action.patch.cameraDeviceId,list=await v.listCameras(false);ensureCurrent();
    if(!list.some(camera=>camera.deviceId===id))throw new Error('Diese Kamera ist auf dem Gerät nicht verfügbar.');
    await v.start(id);ensureCurrent();
    if(!r.camera.active)throw new Error('Die ausgewählte Kamera konnte nicht gestartet werden.');
    return snapshot();
   }
   if(!bridge.preview)throw new Error('Öffne zuerst die private Livevorschau dieser Kamera.');
   if(!r.camera.active)throw new Error('Starte zuerst die ausgewählte Kamera.');
   if(action.kind==='settings'){
    if(calibration.current)throw new Error('Kalibrierung zuerst übernehmen oder abbrechen.');
    const p=action.patch;
    if(p.cameraDeviceId!==undefined){const list=await v.listCameras(false);ensureCurrent();if(!list.some(c=>c.deviceId===p.cameraDeviceId))throw new Error('Diese Kamera ist auf dem Gerät nicht verfügbar.');await v.start(p.cameraDeviceId);ensureCurrent();}
    if(p.digitalZoom!==undefined)v.updateDigitalZoom(p.digitalZoom);
    if(p.hardwareZoom!==undefined){if(!r.camera.zoomRange())throw new Error('Das Gerät unterstützt keinen optischen Zoom.');await v.applyZoom(p.hardwareZoom);ensureCurrent();}
    if(p.boardThreshold!==undefined||p.tipThreshold!==undefined)v.setThresholds({board:p.boardThreshold,tip:p.tipThreshold});
    if(p.confirmationFrames!==undefined)v.setConfirmationFrames(p.confirmationFrames);
    if(p.periodicBoardChecks!==undefined)v.setPeriodicBoardChecks(p.periodicBoardChecks);
    if(p.model!==undefined && !await v.setModel(p.model))throw new Error('Leere die Scheibe und versuche den Modellwechsel erneut.');
    if(p.tipDetector!==undefined)v.setTipDetector(p.tipDetector);
   }else if(action.kind==='calibration_begin'){
    if(!calibration.current){calibration.current={originalLens:r.lensCalibration,lens:r.lensCalibration,keypoints:[],wasArmed:r.motion.isArmed(),cameraLabel:r.camera.label,cameraDeviceId:r.camera.settings.deviceId,model:r.modelKey,zoom:r.digitalZoom,hardwareZoom:Number((r.camera.settings as {zoom?:number}).zoom??r.camera.storedZoom()??1),frozen:null,runtime:r};r.motion.disarm();r.setKeepInputFrame(true);setCalibrating(true);try{await capture();}catch(error){cancel();throw error;}}
   }else if(action.kind==='calibration_capture')await capture();
   else if(action.kind==='calibration_preview'){
    if(!calibration.current)throw new Error('Starte zuerst die Kalibrierung.');
    calibration.current.lens=action.value;
   }else if(action.kind==='calibration_commit'){
    const active=calibration.current;if(!active)throw new Error('Keine Kalibrierung aktiv.');
    const fit=computeDistortionCorrectedSpider(active.keypoints,sliderValueToLensK1(active.lens),settingsForCamera(loadSettings(),r.camera.label).boardThreshold,true);
    if(!fit.canCompute)throw new Error('Die gesamte Scheibe muss für die Kalibrierung erkennbar sein.');
    v.setLens(active.lens);clearTimeout(lease);calibration.current=null;r.setKeepInputFrame(false);setCalibrating(false);setCalibrationCanvas(null);
    if(active.wasArmed)r.motion.arm();void r.scanBoard('after-calibration');
   }
   renewLease();return action.kind==='calibration_begin'||action.kind==='calibration_capture'?preview():snapshot();
  };
  bridge.registerNativeSource?.(()=>{
   const v=current.current,r=v.runtimeRef.current,video=v.videoElement();
   return r?.camera.active&&video?{video,zoom:r.digitalZoom,width:r.inputSize}:null;
  });
  bridge.register(handle,cancel,active=>current.current.runtimeRef.current?.setOwnerPreview(active));
  return ()=>{clearTimeout(previewLease);bridge.setControlPreview(false);bridge.register(null,null);bridge.registerNativeSource?.(null);cancel();};
 },[bridge]);
 return {calibrating,calibrationCanvas};
}
