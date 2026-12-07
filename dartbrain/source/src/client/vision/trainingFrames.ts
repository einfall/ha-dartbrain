import type { CameraTransmission } from '../media/cameraTransmission';
import { getCenterSquareCrop } from './frame';
import type { CaptureGeometry } from '../../shared/collection';
import type { BoardTip,Point2D } from '../../shared/vision/types';
import { trainingImageToBoard } from '../../shared/trainingFrame';
import { scoreFromBoardCoords } from '../../shared/scoring';

interface FrozenInput {canvas:HTMLCanvasElement;generation:number;capturedAt:number;transmissionEpoch?:number;requested:boolean}
type Geometry=Omit<CaptureGeometry,'frameId'|'capturedAt'|'predictions'|'tip'>;
interface RetainedFrame extends FrozenInput {
  id:string;metadata:Geometry;tips:Point2D[];projections:BoardTip[];png?:Promise<Blob|null>;
}
interface Observation extends RetainedFrame {before?:RetainedFrame}
const MAX_FRAMES=6;
const TTL=45_000;

/** A bounded cache of exact, unmarked model inputs. No compression runs on the scoring path. */
export class TrainingFrames {
  constructor(private readonly transmission?:CameraTransmission){}
  private context:string|null=null;
  private generation=0;
  private frames=new Map<string,Observation>();
  private scratch:HTMLCanvasElement|null=null;
  private uploads=new Set<AbortController>();
  private timer?:ReturnType<typeof setTimeout>;
  private refresh?:()=>Promise<void>;
  private waiters=new Set<()=>void>();
  setRefresh(refresh:(()=>Promise<void>)|undefined):void{this.refresh=refresh;}
  setContext(context:string|null):void {
    if(this.context===context)return;
    this.context=context;this.generation++;this.scratch=null;
    // Already-triggered requests still own their old frame. A pause/new game never revokes it.
  }
  freeze(video:HTMLVideoElement,size:number,zoom=1,requested=false):FrozenInput|null {
    if(!this.context&&!requested)return null;
    const canvas=this.scratch??=document.createElement('canvas');
    if(canvas.width!==size||canvas.height!==size)canvas.width=canvas.height=size;
    try {
      const context=canvas.getContext('2d');if(!context)return null;
      const {cropX,cropY,cropSize}=getCenterSquareCrop(video,zoom);
      context.drawImage(video,cropX,cropY,cropSize,cropSize,0,0,size,size);
      return {canvas,generation:this.generation,capturedAt:Date.now(),transmissionEpoch:this.transmission?.getEpoch(),requested};
    }catch{return null;}
  }
  remember(input:FrozenInput,metadata:Geometry,tips:Point2D[],projections?:BoardTip[]):string|undefined {
    if((!this.context&&!input.requested)||input.generation!==this.generation)return undefined;
    const previous=[...this.frames.values()].at(-1);
    this.scratch=null;
    const points=projections??tips.map(point=>{
      const p=trainingImageToBoard(point,metadata)??[0,0];
      return {x:p[0],y:p[1],confidence:0};
    });
    const same=previous&&previous.tips.length===tips.length&&tips.every(p=>previous.tips.some(q=>Math.hypot(p[0]-q[0],p[1]-q[1])<0.003));
    const id=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
    const item:Observation={...input,id,metadata,tips,projections:points};
    if(previous&&previous.generation===input.generation&&Date.now()-previous.capturedAt<TTL&&previous.metadata.modelKey===metadata.modelKey) {
      if(same)item.before=previous.before;
      else if(tips.length===previous.tips.length+1) {
        const {before:_before,...baseline}=previous;item.before=baseline;
      }
    }
    this.frames.set(id,item);
    while(this.frames.size>MAX_FRAMES)this.frames.delete(this.frames.keys().next().value!);
    clearTimeout(this.timer);this.timer=setTimeout(()=>this.frames.clear(),TTL);
    for(const waiter of this.waiters)waiter();
    return id;
  }
  private async latest():Promise<Observation|undefined> {
    const newestRequested = () => [...this.frames.values()].filter(frame => frame.requested).at(-1);
    const initial=newestRequested()?.id;
    await this.refresh?.();
    if(newestRequested()?.id===initial&&this.refresh) {
      await new Promise<void>(resolve=>{
        const done=()=>{clearTimeout(timer);this.waiters.delete(done);resolve();};
        const timer=setTimeout(done,2500);this.waiters.add(done);
      });
    }
    const newest=newestRequested();
    // Do not mislabel a stale pre-throw view as a fresh after-image.
    return newest&&newest.id!==initial&&Date.now()-newest.capturedAt<TTL?newest:undefined;
  }
  private async unavailable(token:string):Promise<void> {
    try{await fetch('/api/dartbrain/training/upload/'+encodeURIComponent(token),{method:'DELETE',credentials:'same-origin'});}catch{}
  }
  private geometry(frame:RetainedFrame,tipIndex:number):CaptureGeometry {
    return {...frame.metadata,frameId:frame.id,capturedAt:frame.capturedAt,
      ...(frame.tips[tipIndex]&&{tip:frame.tips[tipIndex]}),predictions:frame.tips.map((point,index)=>{
        const p=frame.projections[index];const score=scoreFromBoardCoords(p.x,p.y);
        return {id:'tip-'+index,image:point,board:[p.x,p.y],confidence:p.confidence,label:score.label,points:score.points,...(p.recognition&&{recognition:p.recognition})};
      })};
  }
  private async send(frame:RetainedFrame,tipIndex:number,token:string,controller:AbortController):Promise<void> {
    try {
      frame.png??=new Promise(resolve=>frame.canvas.toBlob(resolve,'image/png'));
      const png=await frame.png;
      if(!png||controller.signal.aborted){await this.unavailable(token);return;}
      let response:Response;
      for(let attempt=0;;attempt++){
      response=await fetch('/api/dartbrain/training/upload/'+encodeURIComponent(token),{
        method:'POST',credentials:'same-origin',signal:controller.signal,
        headers:{'Content-Type':'image/png','X-DartBrain-Frame':JSON.stringify(this.geometry(frame,tipIndex))},body:png,
      });
      if(response.status!==429||attempt>=5||controller.signal.aborted)break;
      await new Promise(resolve=>setTimeout(resolve,500+attempt*200));
      }
      if(response.ok)this.transmission?.record('stills',png.size,frame.canvas.width,frame.canvas.height,frame.transmissionEpoch);
      else await this.unavailable(token);
    }catch{await this.unavailable(token);}
  }
  async upload(frameId:string,tipIndex:number,token:string,beforeToken?:string,permission=true):Promise<void> {
    if(!permission||this.uploads.size>=MAX_FRAMES){await this.unavailable(token);if(beforeToken)await this.unavailable(beforeToken);return;}
    const controller=new AbortController();this.uploads.add(controller);
    const timeout=setTimeout(()=>controller.abort(),35_000);
    try {
      const frame=frameId==='latest'?await this.latest():this.frames.get(frameId);
      if(!frame||Date.now()-frame.capturedAt>=TTL||tipIndex>=0&&!frame.tips[tipIndex]) {
        await this.unavailable(token);if(beforeToken)await this.unavailable(beforeToken);return;
      }
      await this.send(frame,tipIndex,token,controller);
      if(beforeToken) {
        if(frame.before)await this.send(frame.before,-1,beforeToken,controller);
        else await this.unavailable(beforeToken);
      }
    }finally{clearTimeout(timeout);this.uploads.delete(controller);}
  }
}
