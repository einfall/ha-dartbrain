import type { CameraTransmission } from '../media/cameraTransmission';
import type { CameraControlAction,CameraControlDeviceRequest,CameraControlDeviceResult,CameraControlSnapshot } from '../../shared/cameraControl';

export class CameraRemoteBridge {
 constructor(readonly transmission?:CameraTransmission){}
 private prepared = new WeakMap<CameraControlSnapshot,{bytes:number;width:number;height:number;calibrating:boolean;epoch:number}>();
 /** A legacy WebSocket JPEG counts only after its result is accepted for sending. */
 preparePreview(state:CameraControlSnapshot,bytes:number,width:number,height:number,calibrating:boolean):CameraControlSnapshot {
  this.prepared.set(state,{bytes,width,height,calibrating,epoch:this.transmission?.getEpoch()??0});return state;
 }
 private handler:((action:CameraControlAction,isCurrent:()=>boolean,previewToken?:string)=>Promise<CameraControlSnapshot>)|null=null;
 private previewSetter:((active:boolean)=>void)|null=null;
 private cancel:(()=>void)|null=null;
 private queue=Promise.resolve();
 private generation=0;
 private nativeSourceReader:(()=>{video:HTMLVideoElement;zoom:number;width:number}|null)|null=null;
 registerNativeSource(reader:(()=>{video:HTMLVideoElement;zoom:number;width:number}|null)|null){this.nativeSourceReader=reader;}
 nativeSource(){return this.nativeSourceReader?.()??null;}
 private nativePreview=false;
 setNativePreview(active:boolean){this.nativePreview=active;this.applyPreview();}
 private mediaPreview=false;
 private controlPreview=false;
 preview=false;
 register(handler:((action:CameraControlAction,isCurrent:()=>boolean,previewToken?:string)=>Promise<CameraControlSnapshot>)|null,cancel:(()=>void)|null,previewSetter:((active:boolean)=>void)|null=null){this.handler=handler;this.cancel=cancel;this.previewSetter=previewSetter;previewSetter?.(this.preview);}
 private applyPreview(){const active=this.mediaPreview||this.controlPreview||this.nativePreview;if(active===this.preview)return;this.preview=active;this.previewSetter?.(active);if(!active)this.invalidate();}
 setPreview(active:boolean){this.mediaPreview=active;this.applyPreview();}
 setControlPreview(active:boolean){this.controlPreview=active;this.applyPreview();}
 invalidate(){this.generation++;this.cancel?.();}
 receive(request:CameraControlDeviceRequest,send:(message:CameraControlDeviceResult)=>void|boolean){
  const generation=this.generation;
  this.queue=this.queue.then(async()=>{
   if(generation!==this.generation)return;
   try{
    if(!this.handler)throw new Error('Die Kamera ist noch nicht bereit.');
    const state=await this.handler(request.action,()=>generation===this.generation,request.previewToken);
    if(generation===this.generation){
     const accepted=send({type:'camera_control_result',requestId:request.requestId,state});
     const preview=this.prepared.get(state);
     if(accepted!==false&&preview)this.transmission?.record(preview.calibrating?'calibration':'preview',preview.bytes,preview.width,preview.height,preview.epoch);
    }
   }catch(error){if(generation===this.generation)send({type:'camera_control_result',requestId:request.requestId,error:error instanceof Error?error.message:'Kameraeinstellung fehlgeschlagen.'});}
  });
 }
}
