import {useEffect,useState} from 'react';
import type {DartThrow} from '../../shared/types';
/** Durable thumbnail fallback, independent of the optional live-media/evidence connection. */
export function useTrainingEvidence(darts: readonly DartThrow[], enabled: boolean): Record<string,string> {
  const [images,setImages]=useState<Record<string,string>>({});
  const ids=darts.filter(d=>d.id&&!d.unfilled).map(d=>d.id!);
  const key=JSON.stringify(ids);
  useEffect(()=>{
    const controller=new AbortController();const timers=new Set<ReturnType<typeof setTimeout>>();
    const deadline=Date.now()+15000;
    setImages(old=>Object.fromEntries(ids.filter(id=>old[id]).map(id=>[id,old[id]])));
    if(enabled)for(const id of ids){
      const url='/api/dartbrain/training/samples/'+encodeURIComponent(id);
      const read=async()=>{try{
        const response=await fetch(url,{credentials:'same-origin',cache:'no-store',signal:controller.signal});
        if(controller.signal.aborted)return;
        if(response.status===202&&Date.now()<deadline){const t=setTimeout(()=>{timers.delete(t);void read();},450);timers.add(t);return;}
        if(response.status===200){const row=await response.json();if(!controller.signal.aborted&&row.imageId)setImages(old=>({...old,[id]:url+'/image'}));}
      }catch{/* Live evidence and manual correction remain available offline. */}};
      if(!images[id])void read();
    }
    return()=>{controller.abort();for(const timer of timers)clearTimeout(timer);};
  },[key,enabled]);
  return !enabled ? {} : Object.fromEntries(ids.filter(id=>images[id]).map(id=>[id,images[id]]));
}
