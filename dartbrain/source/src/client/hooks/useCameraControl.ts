import {useCallback,useEffect,useRef,useState} from 'react';
import type {CameraControlAction,CameraControlSnapshot,CameraControlStateMessage} from '../../shared/cameraControl';
import {createVideoFeedId} from '../../shared/media';

export function useCameraControl(send:(message:object)=>void,connected:boolean,target:string|null){
  const [values,setValues]=useState<Record<string,{state?:CameraControlSnapshot;error?:string;busy:boolean}>>({});
  const queued=useRef(new Map<string,CameraControlAction[]>());
  const requestRef=useRef<(id:string,action:CameraControlAction)=>void>(()=>{});
  const pending=useRef(new Map<string,{deviceId:string;action:CameraControlAction;timer:ReturnType<typeof setTimeout>}>());
  const request=useCallback((deviceId:string,action:CameraControlAction)=>{
    if(!connected)return;
    if([...pending.current.values()].some(p=>p.deviceId===deviceId)){
      if(action.kind!=='read'){const items=action.kind==='calibration_cancel'?[]:queued.current.get(deviceId)??[];if(items.length<8){items.push(action);queued.current.set(deviceId,items);setValues(all=>({...all,[deviceId]:{...all[deviceId],busy:true}}));}}
      return;
    }
    const requestId=createVideoFeedId();
    const timer=setTimeout(()=>{
      pending.current.delete(requestId);queued.current.delete(deviceId);
      setValues(all=>({...all,[deviceId]:{...all[deviceId],busy:false,error:'Die Kamera antwortet nicht. Verbindung und geöffnetes Kamerafenster prüfen.'}}));
    },12000);
    pending.current.set(requestId,{deviceId,action,timer});
    setValues(all=>({...all,[deviceId]:{...all[deviceId],error:action.kind==='read'?all[deviceId]?.error:undefined,busy:action.kind!=='read'}}));
    send({type:'camera_control',deviceId,requestId,action});
  },[send,connected]);
  requestRef.current=request;
  const handleMessage=useCallback((message:CameraControlStateMessage)=>{
    if(message.type!=='camera_control_state')return;
    const waiting=pending.current.get(message.requestId);
    if(!waiting||waiting.deviceId!==message.deviceId)return;
    clearTimeout(waiting.timer);pending.current.delete(message.requestId);
    setValues(all=>({...all,[message.deviceId]:{state:message.state??all[message.deviceId]?.state,error:message.error,busy:false}}));
    const next=queued.current.get(message.deviceId)?.shift();
    if(next)requestRef.current(message.deviceId,next);
  },[]);
  useEffect(()=>{
    if(!target||!connected)return;
    request(target,{kind:'read'});
    const timer=setInterval(()=>request(target,{kind:'read'}),2000);
    return()=>clearInterval(timer);
  },[target,connected,request]);
  useEffect(()=>{
    if(connected)return;
    for(const entry of pending.current.values())clearTimeout(entry.timer);
    pending.current.clear();queued.current.clear();setValues({});
  },[connected]);
  useEffect(()=>()=>{for(const entry of pending.current.values())clearTimeout(entry.timer);pending.current.clear();},[]);
  return {values,request,handleMessage};
}
