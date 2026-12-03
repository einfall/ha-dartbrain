import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import type {WebSocket} from 'ws';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {getClient} from '../../src/server/connections';
import {handleCameraPreview,clearCameraPreviews} from '../../src/server/cameraPreview';
import {InputError} from '../../src/server/effectAssets';
import {registerClient,removeClient,handleMessage} from '../../src/server/wsHandler';
import {resetDeviceRegistry,setDeviceMediaTier} from '../../src/server/devices';
import {resetScoringSessions} from '../../src/server/scoring/store';
import {releaseRateLimit} from '../../src/server/rateLimit';
import {validCameraControlAction,validCameraControlSnapshot,type CameraControlSnapshot} from '../../src/shared/cameraControl';
import {CameraRemoteBridge} from '../../src/client/lib/cameraRemoteBridge';
import type {ServerMessage} from '../../src/shared/protocol';
import '../helpers';

let sequence=0;
const sockets:WebSocket[]=[];
const sample:CameraControlSnapshot={cameraLabel:'Rear lens',cameraDeviceId:'physical-a',cameraActive:true,cameraResolution:'960×960',cameras:[{deviceId:'physical-a',label:'Rear lens'}],settings:{model:'s_960',digitalZoom:1,hardwareZoom:1,lens:0,boardThreshold:.5,tipThreshold:.5,periodicBoardChecks:false,boardMask:true},capabilities:{hardwareZoom:null,digitalZoomMax:4},calibration:null};
function connect(){
 const sessionId='camera-controller-'+(++sequence),received:ServerMessage[]=[];
 const ws={readyState:1,OPEN:1,send:(text:string)=>received.push(JSON.parse(text))} as unknown as WebSocket;
 registerClient(ws,{sessionId,lobbyId:null,matchId:null,isSpectator:false,deviceId:null});sockets.push(ws);
 return {ws,received,send:(message:object)=>{releaseRateLimit(sessionId,null);handleMessage(ws,JSON.stringify(message));},last:<T extends ServerMessage['type']>(type:T)=>received.filter(m=>m.type===type).at(-1) as Extract<ServerMessage,{type:T}>|undefined};
}
function pair(){
 const owner=connect();owner.send({type:'create_pairing_code'});
 const phone=connect();phone.send({type:'scorer_pair',code:owner.last('pairing_code')!.code});
 const credentials=phone.last('scorer_paired')!,claim=owner.last('device_paired')!;
 owner.send({type:'activate_devices',devices:[{deviceId:claim.deviceId,tokenHash:claim.tokenHash,grabbedAt:1}]});
 return {owner,phone,...credentials,tokenHash:claim.tokenHash};
}
beforeEach(()=>{resetDeviceRegistry();resetScoringSessions();});
afterEach(()=>{for(const socket of sockets.splice(0))removeClient(socket);});

it('relays camera reads to exactly one currently owned socket and relabels its result on the server',()=>{
 const {owner,phone,deviceId}=pair();
 owner.send({type:'camera_control',deviceId,requestId:'ipad-read',action:{kind:'read'}});
 const request=phone.last('camera_control_request')!;expect(request).toBeTruthy();expect(request.requestId).not.toBe('ipad-read');
 phone.send({type:'camera_control_result',requestId:request.requestId,state:sample});
 expect(owner.last('camera_control_state')).toMatchObject({deviceId,requestId:'ipad-read',state:sample});
});
it('rejects another frontend, fake device replies and privacy-changing settings',()=>{
 const {owner,phone,deviceId}=pair(),stranger=connect();
 stranger.send({type:'camera_control',deviceId,requestId:'stolen',action:{kind:'read'}});
 expect(phone.last('camera_control_request')).toBeUndefined();
 owner.send({type:'camera_control',deviceId,requestId:'mine',action:{kind:'read'}});
 const request=phone.last('camera_control_request')!;
 stranger.send({type:'camera_control_result',requestId:request.requestId,state:sample});
 expect(owner.last('camera_control_state')).toBeUndefined();
 owner.send({type:'camera_control',deviceId,requestId:'privacy',action:{kind:'settings',patch:{boardMask:false}}});
 expect(owner.last('camera_control_state')).toMatchObject({requestId:'privacy',error:expect.any(String)});
 expect(phone.received.filter(m=>m.type==='camera_control_request')).toHaveLength(1);
});
it('drops replies after ownership transfer and after a camera socket is replaced',()=>{
 const {owner,phone,deviceId,tokenHash,token}=pair();
 owner.send({type:'camera_control',deviceId,requestId:'old-owner',action:{kind:'read'}});
 const first=phone.last('camera_control_request')!;
 const next=connect();next.send({type:'activate_devices',devices:[{deviceId,tokenHash,grabbedAt:2}]});
 phone.send({type:'camera_control_result',requestId:first.requestId,state:sample});
 expect(owner.last('camera_control_state')).toBeUndefined();expect(next.last('camera_control_state')).toBeUndefined();
 next.send({type:'camera_control',deviceId,requestId:'old-socket',action:{kind:'read'}});
 const second=phone.last('camera_control_request')!;
 const replacement=connect();replacement.send({type:'scorer_hello',deviceId,token,name:'Replacement'});
 phone.send({type:'camera_control_result',requestId:second.requestId,state:sample});
 expect(next.last('camera_control_state')).toBeUndefined();
});
it('returns an error for malformed device state instead of exposing it to UI array operations',()=>{
 const {owner,phone,deviceId}=pair();owner.send({type:'camera_control',deviceId,requestId:'bad-state',action:{kind:'read'}});
 phone.send({type:'camera_control_result',requestId:phone.last('camera_control_request')!.requestId,state:{...sample,cameras:'invalid'}});
 expect(owner.last('camera_control_state')).toMatchObject({requestId:'bad-state',error:expect.any(String)});
 expect(owner.last('camera_control_state')!.state).toBeUndefined();
});
it('validates controls and bounds camera geometry and numeric capabilities',()=>{
 expect(validCameraControlSnapshot(sample)).toBe(true);
 expect(validCameraControlSnapshot({...sample,settings:{...sample.settings,lens:NaN}})).toBe(false);
 expect(validCameraControlSnapshot({...sample,calibration:{active:true,lens:0,originalLens:0,canCompute:true,rings:[[[NaN,0]]],radials:[],keypoints:[]}})).toBe(false);
 for(const action of [{kind:'settings',patch:{digitalZoom:Infinity}},{kind:'calibration_preview',value:101},{kind:'settings',patch:{media:'video'}}])expect(validCameraControlAction(action)).toBe(false);
 expect(validCameraControlAction({kind:'settings',patch:{digitalZoom:2,tipThreshold:.7}})).toBe(true);
});

it('validates and relays the selected confirmation count on the private camera settings channel',()=>{
 const {owner,phone,deviceId}=pair();
 for(const count of [1,2,3]){
  expect(validCameraControlAction({kind:'settings',patch:{confirmationFrames:count}})).toBe(true);
  expect(validCameraControlSnapshot({...sample,settings:{...sample.settings,confirmationFrames:count}})).toBe(true);
 }
 for(const count of [0,4,1.5,'2',null,Infinity]){
  expect(validCameraControlAction({kind:'settings',patch:{confirmationFrames:count}})).toBe(false);
  expect(validCameraControlSnapshot({...sample,settings:{...sample.settings,confirmationFrames:count}})).toBe(false);
 }
 owner.send({type:'camera_control',deviceId,requestId:'confirmations',action:{kind:'settings',patch:{confirmationFrames:3,tipThreshold:.75}}});
 const request=phone.last('camera_control_request')!;
 expect(request.action).toEqual({kind:'settings',patch:{confirmationFrames:3,tipThreshold:.75}});
 phone.send({type:'camera_control_result',requestId:request.requestId,state:{...sample,settings:{...sample.settings,confirmationFrames:3,tipThreshold:.75}}});
 expect(owner.last('camera_control_state')).toMatchObject({requestId:'confirmations',state:{settings:{confirmationFrames:3,tipThreshold:.75}}});
});
it('cancels queued commands and late responses when a preview or connection is revoked',async()=>{
 const bridge=new CameraRemoteBridge(),send=vi.fn();let finish!:(s:CameraControlSnapshot)=>void;
 const handler=vi.fn(()=>new Promise<CameraControlSnapshot>(resolve=>{finish=resolve;}));
 bridge.register(handler,vi.fn());bridge.setPreview(true);
 bridge.receive({type:'camera_control_request',requestId:'first',action:{kind:'read'}},send);
 bridge.receive({type:'camera_control_request',requestId:'second',action:{kind:'settings',patch:{digitalZoom:2}}},send);
 await Promise.resolve();bridge.setPreview(false);finish(sample);
 await new Promise(resolve=>setTimeout(resolve,0));
 expect(handler).toHaveBeenCalledTimes(1);expect(send).not.toHaveBeenCalled();
});

it('relays a bounded private JPEG only to its owning display and rejects oversized or non-JPEG data',()=>{
 const {owner,phone,deviceId}=pair();setDeviceMediaTier(deviceId,'video');
 owner.send({type:'camera_control',deviceId,requestId:'private-frame',action:{kind:'preview'}});
 const request=phone.last('camera_control_request')!;
 expect(request.action).toEqual({kind:'preview'});
 const state={...sample,previewFrame:{image:'data:image/jpeg;base64,YQ==',capturedAt:Date.now()}};
 phone.send({type:'camera_control_result',requestId:request.requestId,state});
 expect(owner.last('camera_control_state')!.state).toEqual(state);
 expect(validCameraControlSnapshot({...state,previewFrame:{...state.previewFrame,image:'data:text/html;base64,YQ=='}})).toBe(false);
 expect(validCameraControlSnapshot({...state,previewFrame:{...state.previewFrame,image:'data:image/jpeg;base64,'+'A'.repeat(16000)}})).toBe(false);
 const setter=vi.fn(),bridge=new CameraRemoteBridge();bridge.register(null,null,setter);
 bridge.setControlPreview(true);bridge.setPreview(false);expect(bridge.preview).toBe(true);
 bridge.setControlPreview(false);expect(bridge.preview).toBe(false);
});


it('keeps private controls and bounded board-authenticated preview working with all match media disabled', async () => {
 const {owner,phone,deviceId}=pair();setDeviceMediaTier(deviceId,'disabled');
 const cookie='a'.repeat(64);getClient(owner.ws)!.boardKey=createHash('sha256').update(cookie).digest('hex');
 const server=createServer((req,res)=>{void handleCameraPreview(req,res,req.url!).catch(error=>res.writeHead(error instanceof InputError?error.status:500).end());});
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+(server.address() as {port:number}).port;
 try {
  owner.send({type:'camera_control',deviceId,requestId:'private-no-share',action:{kind:'preview'}});
  const request=phone.last('camera_control_request')!;
  expect(request.previewToken).toBe(request.requestId);
  const path='/camera-preview/'+request.previewToken;
  const bytes=new Uint8Array([255,216,1,2,255,217]);
  expect((await fetch(base+path,{method:'POST',headers:{'Content-Type':'image/jpeg'},body:bytes})).status).toBe(204);
  phone.send({type:'camera_control_result',requestId:request.requestId,state:{...sample,previewFrame:{image:'/api/dartbrain'+path,capturedAt:Date.now()}}});
  expect(owner.last('camera_control_state')).toMatchObject({requestId:'private-no-share',state:{cameraLabel:'Rear lens'}});
  const authorised={Cookie:'dartbrain_board='+cookie};
  expect((await fetch(base+path,{headers:authorised})).status).toBe(200);
  expect((await fetch(base+path)).status).toBe(403);
  expect((await fetch(base+path,{headers:{Cookie:'dartbrain_board='+'b'.repeat(64)}})).status).toBe(403);
  for(const [index,action] of [{kind:'settings',patch:{digitalZoom:2}},{kind:'calibration_begin'},{kind:'calibration_preview',value:15},{kind:'calibration_cancel'}].entries()) {
   owner.send({type:'camera_control',deviceId,requestId:'no-share-'+index,action});
   const next=phone.last('camera_control_request')!;expect(next.action).toEqual(action);
   phone.send({type:'camera_control_result',requestId:next.requestId,state:sample});
   expect(owner.last('camera_control_state')).toMatchObject({requestId:'no-share-'+index,state:sample});
  }
  owner.send({type:'deactivate_device',deviceId});
  expect((await fetch(base+path,{headers:authorised})).status).toBe(404);
 } finally {clearCameraPreviews();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});

it('keeps bounded transmission measurements on the existing private owner response',()=>{
 const {owner,phone,deviceId}=pair(),stranger=connect();
 const transmission={connected:true,mode:'live' as const,sampledAt:Date.now(),windowMs:3000,bytesPerSecond:380000,fps:25,width:1280,height:720};
 owner.send({type:'camera_control',deviceId,requestId:'private-transmission',action:{kind:'read'}});
 phone.send({type:'camera_control_result',requestId:phone.last('camera_control_request')!.requestId,state:{...sample,transmission}});
 expect(owner.last('camera_control_state')?.state?.transmission).toEqual(transmission);
 expect(stranger.last('camera_control_state')).toBeUndefined();
 expect(stranger.received.some(message=>'transmission' in message)).toBe(false);
});

it('gives each explicit calibration capture its own private upload reference and rejects a prior frame reference',()=>{
 const {owner,phone,deviceId}=pair();getClient(owner.ws)!.boardKey='b'.repeat(64);
 owner.send({type:'camera_control',deviceId,requestId:'freeze',action:{kind:'calibration_begin'}});
 const first=phone.last('camera_control_request')!;expect(first.previewToken).toBe(first.requestId);
 const image='/api/dartbrain/camera-preview/'+first.previewToken;
 phone.send({type:'camera_control_result',requestId:first.requestId,state:{...sample,previewFrame:{image,capturedAt:Date.now()}}});
 expect(owner.last('camera_control_state')).toMatchObject({requestId:'freeze',state:{previewFrame:{image}}});
 owner.send({type:'camera_control',deviceId,requestId:'refresh-frozen',action:{kind:'calibration_capture'}});
 const second=phone.last('camera_control_request')!;expect(second.previewToken).toBe(second.requestId);expect(second.previewToken).not.toBe(first.previewToken);
 phone.send({type:'camera_control_result',requestId:second.requestId,state:{...sample,previewFrame:{image,capturedAt:Date.now()}}});
 expect(owner.last('camera_control_state')).toMatchObject({requestId:'refresh-frozen',error:'Die Bildreferenz gehört zu einer anderen Kameraanfrage.'});
});

it('keeps the native private source lease independent of public media and JPEG fallback consumers',()=>{
 const bridge=new CameraRemoteBridge(),cancel=vi.fn(),setter=vi.fn();
 const native={video:{} as HTMLVideoElement,zoom:2,width:1280};
 bridge.register(null,cancel,setter);bridge.registerNativeSource(()=>native);
 bridge.setNativePreview(true);expect(bridge.nativeSource()).toBe(native);
 bridge.setControlPreview(true);bridge.setPreview(false);bridge.setControlPreview(false);
 expect(bridge.preview).toBe(true);expect(cancel).not.toHaveBeenCalled();
 bridge.setNativePreview(false);expect(bridge.preview).toBe(false);expect(cancel).toHaveBeenCalledOnce();
 bridge.registerNativeSource(null);expect(bridge.nativeSource()).toBeNull();
});
