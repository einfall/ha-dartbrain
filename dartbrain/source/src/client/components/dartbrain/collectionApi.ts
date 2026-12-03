import { useEffect,useState } from 'react';
import type { CollectionStatus } from '../../../shared/collection';
import { errorText,jsonOptions,SettingsError,settingsRequest } from './settingsApi';
import { startVisiblePolling,type VisiblePoll } from '../../lib/visiblePolling';
let cached:CollectionStatus|undefined;
let error='';
let poll:VisiblePoll|undefined;
let pending:Promise<void>|undefined;
const listeners=new Set<()=>void>();
const announce=()=>{for(const listener of listeners)listener();};
export function refreshCollectionStatus():Promise<void> {
  if(poll)return poll.refresh();
  if(pending)return pending;
  pending=readStatus(new AbortController().signal).catch(()=>{}).finally(()=>{pending=undefined;});
  return pending;
}
async function readStatus(signal:AbortSignal):Promise<void> {
  try {
    const reply=await settingsRequest<CollectionStatus>('/training/status',{signal});
    if(!signal.aborted){cached=reply.data;error='';}
  } catch(reason) {
    if(signal.aborted)return;
    if(reason instanceof SettingsError&&(reason.status===401||reason.status===403))cached=undefined;
    error=errorText(reason);throw reason;
  } finally {if(!signal.aborted)announce();}
}
export function useCollectionStatus() {
  const [,render]=useState(0);
  useEffect(()=>{
    const listener=()=>render(n=>n+1);listeners.add(listener);
    if(!poll)poll=startVisiblePolling(readStatus,1500);
    return ()=>{listeners.delete(listener);if(!listeners.size){poll?.stop();poll=undefined;}};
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
