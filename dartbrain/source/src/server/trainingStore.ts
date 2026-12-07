import { logSessionEvent } from './sessionLog';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { displayNames } from './displayNames';
import { boardBinding } from '../shared/backup';
import { BOARD_MAX, scoreFromBoardCoords } from '../shared/scoring';
import { trainingImageToBoard, type TrainingFrame } from '../shared/trainingFrame';
import { boardCount, type DartThrow, type MatchState } from '../shared/types';
import type { Point2D } from '../shared/vision/types';
import type { CaptureGeometry, CollectionImage, DiagnosticCaptureStatus } from '../shared/collection';
import { sanitizeRecognitionModels, validTipDetector } from '../shared/vision/detectorSettings';
import { dartbrainDataDir, writePrivateJson } from './dartbrainStorage';
import { InputError } from './effectAssets';
import {
  hasCollectionBoard, captureRowByFrame, closeCollection, collectionChanged, collectionSession, collectionStatus,
  correctionForThrow, createCollectionSession, diagnosticCaptureImages, diagnosticSession, finishCaptureGoal, imageBytes, imageForDart,
  pauseCollectionSession, recordCollectionCorrection, registerCapture, resumeCollectionSession,
  saveCapture, selectedSession, sessionExists, sessionIsRecording, viewsForDart, withdrawCollectionDart,
  type SaveCapture,
} from './trainingCollection';

const SETTINGS='training-settings.json';
export const MAX_TRAINING_PNG=8*1024*1024;
const UPLOAD_TTL=45_000;
const MAX_PENDING=128;
interface Settings {enabled:boolean;boardKey:string|null}
interface Pending {
  capture:Omit<SaveCapture,'geometry'>; expires:number; uploading:boolean;
  expected?:{x:number;y:number;label:string};confidence:number;
}
const pending=new Map<string,Pending>();
const completed=new Map<string,number>();
const technicalPauses=new Map<string,string>();
let state:{directory:string;settings:Settings}|undefined;
let expiryTimer:ReturnType<typeof setTimeout>|undefined;
function current() {
  const directory=dartbrainDataDir();
  if(state?.directory===directory)return state;
  if(state)closeTrainingDatabase();
  let settings:Settings={enabled:false,boardKey:null};
  try {
    const parsed=JSON.parse(readFileSync(join(directory,SETTINGS),'utf8'));
    if(typeof parsed.enabled==='boolean'&&typeof parsed.boardKey==='string'&&parsed.boardKey)
      settings={enabled:parsed.enabled,boardKey:parsed.boardKey};
  }catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')console.warn('Training settings unavailable.');}
  state={directory,settings};
  if(settings.enabled&&settings.boardKey&&!hasCollectionBoard(settings.boardKey))
    createCollectionSession(settings.boardKey,'Bisherige Sammlung');
  return state;
}
export function closeTrainingDatabase():void {
  state=undefined;pending.clear();completed.clear();technicalPauses.clear();clearTimeout(expiryTimer);closeCollection();
}
export function trainingRevision():Settings {
  const cfg=current().settings;
  return {boardKey:cfg.boardKey,enabled:!!cfg.boardKey&&sessionIsRecording(cfg.boardKey)};
}
export function trainingStatus(boardKey:string|null) {
  const cfg=current().settings;
  const owner=boardKey??cfg.boardKey;
  const status=owner?collectionStatus(owner):{sessions:[],activeSessionId:null,recording:false,pending:0,images:0,throws:0,bytes:0,automatic:0,manual:0,datasets:[],archive:'durable-originals' as const};
  if(owner&&technicalPauses.has(owner)){status.recording=false;status.sessions=status.sessions.map(session=>session.selected?{...session,state:'paused' as const,reason:technicalPauses.get(owner)!}:session);}
  status.pending=[...pending.values()].filter(item=>item.capture.board===owner).length;
  return {...status,enabled:owner?sessionIsRecording(owner)&&!technicalPauses.has(owner):false,binding:boardBinding(cfg.boardKey,boardKey),names:displayNames(cfg.boardKey,boardKey),
    thisBoard:!!boardKey&&sessionIsRecording(boardKey)&&!technicalPauses.has(boardKey),samples:status.images,annotated:status.manual,maxBytes:null,maxSamples:null};
}
export function bindCollectionBoard(boardKey:string):void {
  current();state!.settings={boardKey:boardKey||null,enabled:!!boardKey&&sessionIsRecording(boardKey)};writePrivateJson(SETTINGS,state!.settings);
}
export function clearTrainingFailure(board:string):void {technicalPauses.delete(board);}
export function saveTrainingSettings(value:unknown,boardKey:string) {
  const enabled=(value as Partial<Settings>|null)?.enabled;
  if(typeof enabled!=='boolean')throw new InputError('Ungültige Einstellung für Trainingsbilder.');
  current();
  if(enabled)clearTrainingFailure(boardKey);
  let session=selectedSession(boardKey);
  if(enabled&&!session)session=createCollectionSession(boardKey,'Neue Sammlung').id;
  else if(session) {
    if(enabled) {
      const status=collectionSession(session,boardKey);
      if(status.goal?.remaining!==0)resumeCollectionSession(boardKey,session,status.goal?{mode:'remaining'}:{mode:'unlimited'});
    } else pauseCollectionSession(boardKey,session);
  }
  bindCollectionBoard(boardKey);collectionChanged();return trainingStatus(boardKey);
}
export function trainingEnabledFor(match:MatchState,boardKey:string|null|undefined):boolean {
  try{current();return !!boardKey&&!technicalPauses.has(boardKey)&&!match.apiManaged&&boardCount(match.players)===1&&sessionIsRecording(boardKey);}catch{return false;}
}
function missing():InputError{return new InputError('Für diesen Wurf ist kein Trainingsbild verfügbar.',404);}
function prunePending():void {
  const now=Date.now();const affected=new Map<string,string>();
  for(const [token,item] of pending)if(item.expires<=now&&!item.uploading){logCapture(item,'image.upload-expired',{reason:'upload-timeout'});pending.delete(token);affected.set(item.capture.sessionId,item.capture.board);}
  for(const [token,until] of completed)if(until<=now)completed.delete(token);
  for(const [id,board] of affected)finishIfSettled(board,id);
  clearTimeout(expiryTimer);
  if(pending.size) {expiryTimer=setTimeout(prunePending,UPLOAD_TTL+100);expiryTimer.unref();}
}
function finishIfSettled(board:string,id:string):void {
  if(![...pending.values()].some(item=>item.capture.sessionId===id))finishCaptureGoal(board,id);
}
export interface CaptureRequest {
  throwId:string;matchId:string|null;visitId:string|null;kind:CollectionImage['kind'];
  cameraId:string;cameraName:string;frameId:string;tipIndex:number|null;
  dartId?:string;expected?:{x:number;y:number;label:string};confidence?:number;selectedForScore?:boolean;
}
function logCapture(item: Pending, type: string, details: Record<string, unknown> = {}): void {
  const capture = item.capture;
  logSessionEvent(capture.matchId, type, 'images', { throwId: capture.throwId, dartId: capture.dartId,
    visitId: capture.visitId, captureId: capture.imageId, collectionSessionId: capture.sessionId,
    cameraId: capture.cameraId, cameraName: capture.cameraName, frameId: capture.frameId, role: capture.role,
    ...details });
}
export function beginCollectionCapture(board:string,input:CaptureRequest):{token:string;beforeToken:string}|null {
  current();prunePending();
  const sessionId=selectedSession(board);
  if(!sessionId||technicalPauses.has(board)||!sessionIsRecording(board))return null;
  if(pending.size+2>MAX_PENDING) {pauseCollectionSession(board,sessionId,'Zu viele ausstehende Kamerabilder. Aufnahme pausiert.');return null;}
  if([...pending.values()].some(item=>item.capture.sessionId===sessionId&&item.capture.cameraId===input.cameraId&&item.capture.throwId===input.throwId))return null;
  const duplicate=captureRowByFrame({sessionId,cameraId:input.cameraId,frameId:input.frameId,role:'after'});
  const inFlight=[...pending.values()].find(item=>item.capture.sessionId===sessionId&&item.capture.cameraId===input.cameraId&&item.capture.frameId===input.frameId&&item.capture.role==='after');
  const imageId=duplicate?.id??inFlight?.capture.imageId??randomUUID();
  const { token, item } = reserveAfterCapture(board, sessionId, input, imageId);
  const beforeToken = randomBytes(32).toString('hex');
  pending.set(beforeToken,{...item,expected:undefined,capture:{...item.capture,imageId:randomUUID(),role:'before',afterId:imageId,tipIndex:null}});
  logCapture(pending.get(beforeToken)!, 'image.capture-requested');
  prunePending();return {token,beforeToken};
}

function reserveAfterCapture(board: string, sessionId: string, input: CaptureRequest, imageId: string = randomUUID()) {
  registerCapture(board, sessionId, input);
  const capture: Omit<SaveCapture, 'geometry'> = { ...input, board, sessionId, imageId, role: 'after', afterId: null };
  const token = randomBytes(32).toString('hex');
  const item: Pending = { capture, expires: Date.now() + UPLOAD_TTL, uploading: false, confidence: input.confidence ?? 0, expected: input.expected };
  pending.set(token, item);
  logCapture(item, 'image.capture-requested', { selectedForScore: input.selectedForScore === true });
  return { token, item };
}

/** Reserve a bounded batch of one-shot uploads without enabling continuous recording. */
export function beginDiagnosticCapture(board: string, captures: CaptureRequest[]): string[] {
  current(); prunePending();
  if ([...pending.values()].some(item => item.capture.board === board && item.capture.throwId.startsWith('diagnostic_'))) {
    throw new InputError('Die vorherige Wurfdiagnose wird noch gespeichert.', 409);
  }
  if (pending.size + captures.length > MAX_PENDING) throw new InputError('Zu viele ausstehende Kamerabilder.', 409);
  const sessionId = diagnosticSession(board);
  const tokens = captures.map(input => reserveAfterCapture(board, sessionId, input).token);
  prunePending();
  return tokens;
}

export function diagnosticCaptureStatus(board: string, throwId: string): DiagnosticCaptureStatus {
  prunePending();
  return { saved: diagnosticCaptureImages(board, throwId), pending: [...pending.values()]
    .filter(({ capture }) => capture.board === board && capture.throwId === throwId).map(({ capture }) => capture.cameraName) };
}
export function beginTrainingSample(match:MatchState,dart:DartThrow,boardKey:string|null|undefined):string|null {
  if(!boardKey||!trainingEnabledFor(match,boardKey)||!dart.id||!dart.detection||!match.currentVisit?.id||!match.currentVisit.darts.some(d=>d.id===dart.id))return null;
  const result=beginCollectionCapture(boardKey,{throwId:dart.id,dartId:dart.id,matchId:match.id,visitId:match.currentVisit.id,kind:'detected',
    cameraId:dart.detection.winningScorerId,cameraName:dart.detection.winningScorer,frameId:'legacy_'+dart.id,tipIndex:0,
    expected:{x:dart.x,y:dart.y,label:dart.score.label},confidence:dart.detection.winningConfidence,selectedForScore:true});
  if(result)dropTrainingUpload(result.beforeToken);
  return result?.token??null;
}
export function reserveTrainingUpload(token:string):boolean {
  prunePending();if(completed.has(token))return false;
  const item=pending.get(token);
  if(!item||item.uploading||!sessionExists(item.capture.sessionId,item.capture.board))throw missing();
  if([...pending.values()].filter(item=>item.uploading).length>=4)throw new InputError('Bildannahme ist ausgelastet. Bitte erneut übertragen.',429);
  item.uploading=true;return true;
}
export function dropTrainingUpload(token:string):void {
  const item=pending.get(token);pending.delete(token);
  if(item&&!completed.has(token))logCapture(item,'image.upload-not-saved');
  if(item)finishIfSettled(item.capture.board,item.capture.sessionId);
}
export function cancelTrainingSession(board:string,sessionId:string):void {
  for(const [token,item] of pending)if(item.capture.board===board&&item.capture.sessionId===sessionId)pending.delete(token);
  prunePending();collectionChanged();
}

function isModelPng(png: Buffer, size: number): boolean {
  if (png.length < 57 || png.length > MAX_TRAINING_PNG || !png.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    || png.readUInt32BE(8) !== 13 || png.toString('ascii', 12, 16) !== 'IHDR'
    || png.readUInt32BE(16) !== size || png.readUInt32BE(20) !== size) return false;
  let imageData = false;
  for (let offset = 8; offset + 12 <= png.length;) {
    const length = png.readUInt32BE(offset);
    const end = offset + 8 + length;
    if (end + 4 > png.length || png.readUInt32BE(end) !== crc32(png.subarray(offset + 4, end))) return false;
    const type = png.toString('ascii', offset + 4, offset + 8);
    if (type === 'IDAT' && length) imageData = true;
    if (type === 'IEND') return imageData && length === 0 && end + 4 === png.length;
    offset = end + 4;
  }
  return false;
}

function normalizedTip(value:unknown):value is Point2D {
  return Array.isArray(value)&&value.length===2&&value.every(n=>Number.isFinite(n)&&n>=0&&n<=1);
}
function projectedTip(tip:Point2D,metadata:Pick<TrainingFrame,'homography'|'lensCalibration'>):Point2D {
  const projected=trainingImageToBoard(tip,metadata);
  if(!projected||!projected.every(Number.isFinite))throw new InputError('Ungültige Bildkoordinaten.');
  return [Math.round(Math.max(0,Math.min(BOARD_MAX,projected[0]))),Math.round(Math.max(0,Math.min(BOARD_MAX,projected[1])))];
}
function readFrame(raw:unknown,png:Buffer,item:Pending):CaptureGeometry {
  const f=raw as Partial<CaptureGeometry>|null;
  if(!f||!Array.isArray(f.homography)||f.homography.length!==9||!f.homography.every(Number.isFinite)||
    typeof f.lensCalibration!=='number'||!Number.isFinite(f.lensCalibration)||
    (f.modelSize!==960&&f.modelSize!==1280)||f.modelKey!=='s_'+f.modelSize)throw new InputError('Die Bildgeometrie ist ungültig.');
  if(!isModelPng(png,f.modelSize))throw new InputError('Ein PNG in der ursprünglichen Modellauflösung wird benötigt.');
  const geometry:CaptureGeometry={homography:f.homography,lensCalibration:f.lensCalibration,modelKey:f.modelKey,modelSize:f.modelSize,
    frameId:typeof f.frameId==='string'&&/^[A-Za-z0-9_-]{1,120}$/.test(f.frameId)?f.frameId:item.capture.frameId,
    capturedAt:typeof f.capturedAt==='number'&&Number.isSafeInteger(f.capturedAt)&&f.capturedAt>0?f.capturedAt:Date.now(),predictions:[]};
  if(item.capture.role==='after'&&item.capture.frameId!=='latest'&&f.frameId!==undefined&&f.frameId!==item.capture.frameId)
    throw new InputError('Die Aufnahme gehört zu einem anderen Kamerabild.');
  if(typeof f.modelVersion==='string'&&/^[A-Za-z0-9_.:-]{1,180}$/.test(f.modelVersion))geometry.modelVersion=f.modelVersion;
  if(validTipDetector(f.tipDetector))geometry.tipDetector=f.tipDetector;
  if(f.keypoints!==undefined) {
    if(!Array.isArray(f.keypoints)||f.keypoints.length>128||!f.keypoints.every(p=>Array.isArray(p)&&p.length===4&&p.every(Number.isFinite)))
      throw new InputError('Ungültige ursprüngliche Modellvorhersagen.');
    geometry.keypoints=f.keypoints;
  }
  if(Array.isArray(f.predictions)) {
    if(f.predictions.length>32)throw new InputError('Zu viele erkannte Spitzen.');
    geometry.predictions=f.predictions.map((p,index)=>{
      if(!p||!normalizedTip(p.image)||!Number.isFinite(p.confidence)||p.confidence<0||p.confidence>1)throw new InputError('Ungültige erkannte Spitze.');
      const point=projectedTip(p.image,geometry);const score=scoreFromBoardCoords(point[0],point[1]);
      const recognition = sanitizeRecognitionModels(p.recognition);
      return {id:'tip-'+index,image:p.image,board:point,label:score.label,points:score.points,confidence:p.confidence,
        ...(recognition?.model === geometry.modelKey && { recognition })};
    });
  } else if(normalizedTip(f.tip)) {
    const point=projectedTip(f.tip,geometry),score=scoreFromBoardCoords(point[0],point[1]);
    geometry.predictions=[{id:'tip-0',image:f.tip,board:point,label:score.label,points:score.points,confidence:item.confidence}];
  } else throw new InputError('Die ursprünglichen Erkennungen fehlen.');
  const chosen=item.capture.tipIndex===null?undefined:geometry.predictions[item.capture.tipIndex];
  if(item.expected&&(!chosen||Math.abs(item.expected.x-chosen.board[0])>1||Math.abs(item.expected.y-chosen.board[1])>1))
    throw new InputError('Bild und erkannte Spitze gehören nicht zusammen.');
  if(chosen)geometry.tip=chosen.image;
  return geometry;
}
export async function finishTrainingUpload(token:string,raw:unknown,png:Buffer):Promise<void> {
  prunePending();if(completed.has(token))return;
  const item=pending.get(token);
  if(!item?.uploading||!sessionExists(item.capture.sessionId,item.capture.board))throw missing();
  try {
    const geometry=readFrame(raw,png,item);
    await saveCapture({...item.capture,frameId:geometry.frameId,geometry},png);
    completed.set(token,Date.now()+UPLOAD_TTL);
    logCapture(item, 'image.saved', { imageId: item.capture.imageId, bytes: png.length, modelKey: geometry.modelKey, modelSize: geometry.modelSize, modelVersion: geometry.modelVersion, tipDetector: geometry.tipDetector, capturedAt: geometry.capturedAt, homography: geometry.homography, lensCalibration: geometry.lensCalibration, predictions: geometry.predictions.map((prediction, tipIndex) => ({ tipIndex, image: prediction.image, board: prediction.board, label: prediction.label, points: prediction.points, confidence: prediction.confidence, recognition: prediction.recognition })) });
  }catch(error){
    logCapture(item, 'image.failed', { reason: error instanceof InputError ? error.message : 'Originalbild konnte nicht dauerhaft gespeichert werden.' });
    if((error as {status?:number}).status!==400&&(error as {status?:number}).status!==404&&(error as {status?:number}).status!==409){
      technicalPauses.set(item.capture.board,'Bild konnte nicht dauerhaft gespeichert werden. Aufnahme pausiert. Bitte freien Speicher und Archiv prüfen.');
      collectionChanged();
    }
    throw error;
  }finally{dropTrainingUpload(token);}
}
export function readTrainingSample(dartId:string,boardKey:string|null|undefined,imageId?:unknown) {
  current();if(!boardKey)throw missing();
  const image=imageId===undefined?imageForDart(dartId,boardKey):viewsForDart(boardKey,dartId).find(i=>i.id===imageId);
  if(imageId!==undefined&&!image)throw missing();
  if(!image) {
    prunePending();
    if([...pending.values()].some(item=>item.capture.board===boardKey&&item.capture.dartId===dartId))return null;
    throw missing();
  }
  const label=image.labels.find(l=>l.dartId===dartId);
  const prediction=image.predictions.find(p=>p.id===label?.id)??image.predictions[0];
  const original=prediction?.board??[500000,500000];
  const correction=correctionForThrow(boardKey,dartId);
  const tip=prediction?.image??image.geometry.tip??[0.5,0.5] as Point2D;
  const metadata:TrainingFrame={homography:image.geometry.homography,lensCalibration:image.geometry.lensCalibration,
    modelKey:image.geometry.modelKey,modelSize:image.geometry.modelSize,tip};
  return {dartId,matchId:image.matchId,visitId:image.visitId,capturedAt:image.capturedAt,
    predicted:{x:original[0],y:original[1],label:prediction?.label??'miss'},
    corrected:correction&&correction.withdrawn!==true?{x:Number(correction.x),y:Number(correction.y),label:String(correction.label)}:null,
    annotatedTip:label?.origin==='manual'&&label.visibility==='visible'?label.image:null,
    reviewStatus:label?.origin==='manual'&&label.image?'tip_confirmed' as const:label?.scoreOrigin==='manual'?'score_corrected' as const:'unreviewed' as const,
    confidence:prediction?.confidence??0,metadata,imageId:image.id,
    views:viewsForDart(boardKey,dartId).map(i=>({id:i.id,cameraName:i.cameraName,metadata:i.geometry,predictions:i.predictions,labels:i.labels}))};
}
export async function readTrainingPng(dartId:string,boardKey:string|null):Promise<Buffer> {
  current();if(!boardKey)throw missing();const image=imageForDart(dartId,boardKey);if(!image)throw missing();return imageBytes(image.id,boardKey);
}
export function boardPointForAnnotation(dartId:string,boardKey:string|null|undefined,tip:unknown,imageId?:unknown):Point2D {
  if(!normalizedTip(tip))throw new InputError('Die Spitze muss im Originalbild liegen.');
  const sample=readTrainingSample(dartId,boardKey,imageId);if(!sample)throw missing();return projectedTip(tip,sample.metadata);
}
export function recordTrainingCorrection(dart:DartThrow,boardKey:string|null|undefined,imageTip?:Point2D,imageId?:unknown):boolean {
  current();if(!dart.id||!boardKey)return false;
  const image=imageTip?(imageId===undefined?imageForDart(dart.id,boardKey):viewsForDart(boardKey,dart.id).find(i=>i.id===imageId)):null;
  if(imageTip&&!image)throw missing();
  return recordCollectionCorrection(boardKey,dart.id,{x:dart.x,y:dart.y,label:dart.score.label,points:dart.score.points},imageTip,image?.id);
}
/** An undo removes a training target, never the only original photograph. */
export function withdrawTrainingSample(dartId:string|undefined,boardKey:string|null|undefined):void {
  current();if(dartId&&boardKey)withdrawCollectionDart(boardKey,dartId);
}
