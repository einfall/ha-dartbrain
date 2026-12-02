import { useEffect,useState } from 'react';
import type { CollectionStatus } from '../../../shared/collection';
import { errorText,jsonOptions,settingsRequest } from './settingsApi';
let cached:CollectionStatus|undefined;
let error='';
let timer:ReturnType<typeof setInterval>|undefined;
let pending:Promise<void>|undefined;
const listeners=new Set<()=>void>();
const announce=()=>{for(const listener of listeners)listener();};
export function refreshCollectionStatus():Promise<void> {
  if(pending)return pending;
  pending=settingsRequest<CollectionStatus>('/training/status').then(reply=>{cached=reply.data;error='';})
    .catch(reason=>{error=errorText(reason);}).finally(()=>{pending=undefined;announce();});
  return pending;
}
export function useCollectionStatus() {
  const [,render]=useState(0);
  useEffect(()=>{
    const listener=()=>render(n=>n+1);listeners.add(listener);
    if(!timer){void refreshCollectionStatus();timer=setInterval(()=>void refreshCollectionStatus(),1500);}
    return ()=>{listeners.delete(listener);if(!listeners.size){clearInterval(timer);timer=undefined;}};
  },[]);
  return {status:cached,error,refresh:refreshCollectionStatus};
}
export async function collectionAction<T=CollectionStatus>(path:string,data:unknown={},method:'POST'|'PUT'|'PATCH'|'DELETE'='POST'):Promise<T> {
  const result=await settingsRequest<T>('/training/'+path,jsonOptions(method,data));
  await refreshCollectionStatus();return result.data;
}
export const collectionImageUrl=(id:string)=>'/api/dartbrain/training/images/'+encodeURIComponent(id)+'/image';
export const collectionExportUrl=(kind:'sessions'|'datasets',id:string)=>'/api/dartbrain/training/'+kind+'/'+encodeURIComponent(id)+'/export';
export const byteLabel=(bytes:number)=>bytes<1024*1024?(bytes/1024).toFixed(1)+' KiB':(bytes/1024/1024).toFixed(1)+' MiB';
