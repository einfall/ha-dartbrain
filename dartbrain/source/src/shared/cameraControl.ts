import type { Point2D } from './vision/types';
import { validCameraTransmission, type CameraTransmissionSample } from './cameraTransmission';
import { isLocalAlternativeModel, validTipDetector, type LocalAlternativeModelKey, type TipDetectorKey, type TipDetectorState } from './vision/detectorSettings';

export interface CameraSettingsPatch {
  digitalZoom?: number;
  hardwareZoom?: number;
  boardThreshold?: number;
  tipThreshold?: number;
  confirmationFrames?: number;
  periodicBoardChecks?: boolean;
  model?: 's_960' | 's_1280';
  tipDetector?: TipDetectorKey;
  cameraDeviceId?: string;
}
export type CameraControlAction =
  | { kind: 'read' }
  | { kind: 'preview' }
  | { kind: 'settings'; patch: CameraSettingsPatch }
  | { kind: 'calibration_begin' }
  | { kind: 'calibration_capture' }
  | { kind: 'calibration_preview'; value: number }
  | { kind: 'calibration_commit' }
  | { kind: 'calibration_cancel' };

/** Geometry is normalized in the exact frozen input square sent in the calibration preview. */
export interface CameraCalibrationState {
  active: boolean;
  lens: number;
  originalLens: number;
  canCompute: boolean;
  rings: Point2D[][];
  radials: Point2D[][];
  keypoints: number[][];
}
export const MAX_CAMERA_STATE_BYTES = 14_000;
export interface CameraControlSnapshot {
  /** Private, camera-measured payload rates. Never added to the public scorer roster. */
  transmission?: CameraTransmissionSample;
  /** Bounded private JPEG fallback, independent of WebRTC and VideoEncoder. */
  previewFrame?: { image: string; capturedAt: number };
  previewError?: string;
  cameraLabel: string;
  cameraDeviceId: string;
  cameraActive: boolean;
  cameraResolution: string | null;
  cameras: Array<{deviceId:string;label:string}>;
  settings: {
    model: 's_960'|'s_1280'; digitalZoom:number; hardwareZoom:number;
    lens:number; boardThreshold:number; tipThreshold:number; confirmationFrames?:number; periodicBoardChecks:boolean;boardMask:boolean;
    tipDetector?: TipDetectorKey; detectorState?: TipDetectorState; localTipModels?: LocalAlternativeModelKey[];
  };
  capabilities: { hardwareZoom: {min:number;max:number;step:number}|null; digitalZoomMax:number };
  calibration: CameraCalibrationState|null;
}
export interface CameraControlRequest {type:'camera_control';deviceId:string;requestId:string;action:CameraControlAction}
export interface CameraControlDeviceRequest {type:'camera_control_request';requestId:string;action:CameraControlAction;previewToken?:string}
export interface CameraControlDeviceResult {type:'camera_control_result';requestId:string;state?:CameraControlSnapshot;error?:string}
export interface CameraControlStateMessage {type:'camera_control_state';deviceId:string;label:string;requestId:string;state?:CameraControlSnapshot;error?:string}

const finiteRange=(value:unknown,min:number,max:number)=>typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max;
/** Validate commands before relaying and again at the actual camera. Unknown keys fail closed. */
export function validCameraControlAction(value:unknown):value is CameraControlAction {
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const input=value as Record<string,unknown>;
 if(input.kind==='settings'){
  if(Object.keys(input).some(k=>!['kind','patch'].includes(k))||!input.patch||typeof input.patch!=='object'||Array.isArray(input.patch))return false;
  const patch=input.patch as Record<string,unknown>;
  if(!Object.keys(patch).length||Object.keys(patch).some(k=>!['digitalZoom','hardwareZoom','boardThreshold','tipThreshold','confirmationFrames','periodicBoardChecks','model','tipDetector','cameraDeviceId'].includes(k)))return false;
  return Object.entries(patch).every(([key,v])=>key==='digitalZoom'?finiteRange(v,1,4):key==='hardwareZoom'?finiteRange(v,0,1000):
   key==='boardThreshold'||key==='tipThreshold'?finiteRange(v,0,1):key==='confirmationFrames'?finiteRange(v,1,3)&&Number.isInteger(v):key==='periodicBoardChecks'?typeof v==='boolean':
   key==='model'?v==='s_960'||v==='s_1280':key==='tipDetector'?validTipDetector(v):typeof v==='string'&&v.length>0&&v.length<=256);
 }
 if(input.kind==='calibration_preview')return Object.keys(input).length===2&&finiteRange(input.value,-100,100);
 return Object.keys(input).length===1&&['read','preview','calibration_begin','calibration_capture','calibration_commit','calibration_cancel'].includes(String(input.kind));
}

/** Camera snapshots are device input too. Do not let a malformed result reach a UI component. */
export function validCameraControlSnapshot(value:unknown):value is CameraControlSnapshot {
 if(!value||typeof value!=='object'||Array.isArray(value)||new TextEncoder().encode(JSON.stringify(value)).length>MAX_CAMERA_STATE_BYTES)return false;
 const s=value as CameraControlSnapshot;
 const string=(v:unknown,n=256)=>typeof v==='string'&&v.length<=n;
 if(!string(s.cameraLabel)||!string(s.cameraDeviceId)||typeof s.cameraActive!=='boolean'||!(s.cameraResolution===null||string(s.cameraResolution,64))||
  !Array.isArray(s.cameras)||s.cameras.length>32||!s.cameras.every(c=>c&&string(c.deviceId)&&string(c.label)))return false;
 if(s.transmission!==undefined&&!validCameraTransmission(s.transmission))return false;
 if(s.previewError!==undefined&&!string(s.previewError,250))return false;
 const preview=s.previewFrame;
 if(preview!==undefined&&(!preview||!finiteRange(preview.capturedAt,1,Number.MAX_SAFE_INTEGER)||!string(preview.image,10000)||!(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(preview.image)||/^\/api\/dartbrain\/camera-preview\/[a-f0-9-]{36}$/.test(preview.image))))return false;
 const settings=s.settings,caps=s.capabilities;
 if(!settings||!caps||!['s_960','s_1280'].includes(settings.model)||!finiteRange(settings.digitalZoom,1,4)||!finiteRange(settings.hardwareZoom,0,1000)||
  !finiteRange(settings.lens,-100,100)||!finiteRange(settings.boardThreshold,0,1)||!finiteRange(settings.tipThreshold,0,1)||typeof settings.periodicBoardChecks!=='boolean'||typeof settings.boardMask!=='boolean'||!finiteRange(caps.digitalZoomMax,1,4))return false;
 if(settings.confirmationFrames!==undefined&&(!finiteRange(settings.confirmationFrames,1,3)||!Number.isInteger(settings.confirmationFrames)))return false;
 if(settings.localTipModels!==undefined&&(!Array.isArray(settings.localTipModels)||settings.localTipModels.length>3||!settings.localTipModels.every(isLocalAlternativeModel)))return false;
 if(settings.tipDetector!==undefined&&!validTipDetector(settings.tipDetector))return false;
 if(settings.detectorState!==undefined&&(!settings.detectorState||!validTipDetector(settings.detectorState.active)||
  !['ready','loading','waiting-for-clear','recovering','fallback'].includes(settings.detectorState.status)))return false;
 const zoom=caps.hardwareZoom;
 if(zoom!==null&&(!zoom||!finiteRange(zoom.min,0,1000)||!finiteRange(zoom.max,zoom.min,1000)||!finiteRange(zoom.step,0.000001,1000)))return false;
 const c=s.calibration;if(c===null)return true;
 const point=(p:unknown)=>Array.isArray(p)&&p.length===2&&p.every(n=>finiteRange(n,-1000,1000));
 const paths=(v:unknown,max:number,length:number)=>Array.isArray(v)&&v.length<=max&&v.every(path=>Array.isArray(path)&&path.length<=length&&path.every(point));
 return !!c&&typeof c.active==='boolean'&&typeof c.canCompute==='boolean'&&finiteRange(c.lens,-100,100)&&finiteRange(c.originalLens,-100,100)&&
  paths(c.rings,8,128)&&paths(c.radials,40,16)&&Array.isArray(c.keypoints)&&c.keypoints.length<=32&&c.keypoints.every(p=>Array.isArray(p)&&p.length===4&&p.every(n=>finiteRange(n,-1000,1000)));
}
