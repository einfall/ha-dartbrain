import {useCallback,useEffect,useRef,useState} from 'react';
import type {CameraControlAction,CameraControlSnapshot,CameraControlStateMessage} from '../../shared/cameraControl';
import {createVideoFeedId} from '../../shared/media';

export function useCameraControl(send:(message:object)=>void,connected:boolean,target:string|null|readonly string[],liveTargets:readonly string[]=[]){
  const [values,setValues]=useState<Record<string,{state?:CameraControlSnapshot;error?:string;busy:boolean}>>({});
  const valuesRef=useRef(values);valuesRef.current=values;
  const liveKey=[...new Set(liveTargets)].sort().join(',');
  const liveRef=useRef(new Set(liveTargets));liveRef.current=new Set(liveTargets);
  const pollAction=(deviceId:string):CameraControlAction=>({kind:liveRef.current.has(deviceId)||valuesRef.current[deviceId]?.state?.calibration?.active?'read':'preview'});
  const queued=useRef(new Map<string,CameraControlAction[]>());
  const targets=typeof target==='string'?[target]:target??[];
  const targetKey=[...new Set(targets)].join(',');
  const targetRef=useRef(new Set(targets));targetRef.current=new Set(targets);
  const requestRef=useRef<(id:string,action:CameraControlAction)=>void>(()=>{});
  const pending=useRef(new Map<string,{deviceId:string;action:CameraControlAction;timer:ReturnType<typeof setTimeout>}>());
  const request=useCallback((deviceId:string,action:CameraControlAction)=>{
    if(!connected)return;
    const reading=action.kind==='read'||action.kind==='preview';
    if([...pending.current.values()].some(p=>p.deviceId===deviceId)){
      if(!reading){const items=action.kind==='calibration_cancel'?[]:queued.current.get(deviceId)??[];if(items.length<8){items.push(action);queued.current.set(deviceId,items);setValues(all=>({...all,[deviceId]:{...all[deviceId],busy:true}}));}}
      return;
    }
    const requestId=createVideoFeedId();
    const timer=setTimeout(()=>{
      const cancel=queued.current.get(deviceId)?.find(action=>action.kind==='calibration_cancel');
      pending.current.delete(requestId);queued.current.delete(deviceId);
      setValues(all=>({...all,[deviceId]:{...all[deviceId],busy:false,error:'Die Kamera antwortet nicht. Verbindung und geöffnetes Kamerafenster prüfen.'}}));
      // A late preview must not swallow a tab-close cancellation. The retry has no queued
      // cancellation of its own, so it remains bounded if the camera stays unreachable.
      if(cancel)requestRef.current(deviceId,cancel);
    },12000);
    pending.current.set(requestId,{deviceId,action,timer});
    setValues(all=>({...all,[deviceId]:{...all[deviceId],error:reading?all[deviceId]?.error:undefined,busy:!reading}}));
    send({type:'camera_control',deviceId,requestId,action});
  },[send,connected]);
  requestRef.current=request;
  const handleMessage=useCallback((message:CameraControlStateMessage)=>{
    if(message.type!=='camera_control_state')return;
    const waiting=pending.current.get(message.requestId);
    if(!waiting||waiting.deviceId!==message.deviceId)return;
    clearTimeout(waiting.timer);pending.current.delete(message.requestId);
    const previous=valuesRef.current[message.deviceId]?.state;
    // Freshness belongs to arrival on this display, not a possibly skewed phone clock.
    let state=message.state?{...message.state,...(message.state.previewFrame?{previewFrame:{...message.state.previewFrame,capturedAt:Date.now()}}:{})}:previous;
    if(state?.cameraActive&&previous?.previewFrame&&!state.previewFrame&&!state.previewError&&
      previous.cameraDeviceId===state.cameraDeviceId&&Boolean(previous.calibration?.active)===Boolean(state.calibration?.active)&&waiting.action.kind!=='calibration_capture')state={...state,previewFrame:previous.previewFrame};
    const entry={state,error:message.error,busy:false};
    // React may defer state updaters. Polling immediately after a calibration reply must
    // already know the new mode, otherwise it would upload another unsolicited JPEG.
    valuesRef.current={...valuesRef.current,[message.deviceId]:entry};
    setValues(all=>({...all,[message.deviceId]:entry}));
    const next=queued.current.get(message.deviceId)?.shift();
    if(next)requestRef.current(message.deviceId,next);
    else if(waiting.action.kind!=='read'&&waiting.action.kind!=='preview'&&targetRef.current.has(message.deviceId))requestRef.current(message.deviceId,pollAction(message.deviceId));
  },[]);
  useEffect(()=>{
    if(!targetKey||!connected)return;
    const refresh=()=>{for(const id of targetKey.split(','))request(id,pollAction(id));};
    refresh();
    const timer=setInterval(refresh,1500);
    return()=>clearInterval(timer);
  },[targetKey,liveKey,connected,request]);
  useEffect(()=>{
    if(connected)return;
    for(const entry of pending.current.values())clearTimeout(entry.timer);
    pending.current.clear();queued.current.clear();setValues({});
  },[connected]);
  useEffect(()=>()=>{for(const entry of pending.current.values())clearTimeout(entry.timer);pending.current.clear();},[]);
  return {values,request,handleMessage};
}
