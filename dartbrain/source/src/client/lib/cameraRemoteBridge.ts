import type { CameraControlAction,CameraControlDeviceRequest,CameraControlDeviceResult,CameraControlSnapshot } from '../../shared/cameraControl';

export class CameraRemoteBridge {
 private handler:((action:CameraControlAction,isCurrent:()=>boolean)=>Promise<CameraControlSnapshot>)|null=null;
 private previewSetter:((active:boolean)=>void)|null=null;
 private cancel:(()=>void)|null=null;
 private queue=Promise.resolve();
 private generation=0;
 preview=false;
 register(handler:((action:CameraControlAction,isCurrent:()=>boolean)=>Promise<CameraControlSnapshot>)|null,cancel:(()=>void)|null,previewSetter:((active:boolean)=>void)|null=null){this.handler=handler;this.cancel=cancel;this.previewSetter=previewSetter;previewSetter?.(this.preview);}
 setPreview(active:boolean){this.preview=active;this.previewSetter?.(active);if(!active)this.invalidate();}
 invalidate(){this.generation++;this.cancel?.();}
 receive(request:CameraControlDeviceRequest,send:(message:CameraControlDeviceResult)=>void){
  const generation=this.generation;
  this.queue=this.queue.then(async()=>{
   if(generation!==this.generation)return;
   try{
    if(!this.handler)throw new Error('Die Kamera ist noch nicht bereit.');
    const state=await this.handler(request.action,()=>generation===this.generation);
    if(generation===this.generation)send({type:'camera_control_result',requestId:request.requestId,state});
   }catch(error){if(generation===this.generation)send({type:'camera_control_result',requestId:request.requestId,error:error instanceof Error?error.message:'Kameraeinstellung fehlgeschlagen.'});}
  });
 }
}
