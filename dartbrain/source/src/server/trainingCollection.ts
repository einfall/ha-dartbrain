import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync } from 'node:fs';
import { stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { CaptureGeometry, CaptureGoal, CaptureLabel, CollectionImage, CollectionSession, CollectionStatus, DatasetVersion } from '../shared/collection';
import { parseLabel, scoreFromBoardCoords } from '../shared/scoring';
import { trainingImageToBoard } from '../shared/trainingFrame';
import { dartbrainDataDir } from './dartbrainPaths';
import { InputError } from './effectAssets';
import { archivePng, collectUnusedOriginals, readArchive } from './trainingArchive';

interface ImageRow { id: string; boardKey: string; sessionId: string; hash: string | null; legacyId: string | null; json: string }
interface SessionRow { id: string; boardKey: string; name: string; state: CollectionSession['state']; createdAt: number;
  goalBase: number | null; goalAdditional: number | null; reason: string | null }
let state: { directory: string; db: DatabaseSync; legacy?: DatabaseSync } | undefined;
let mutation = Promise.resolve();
const listeners = new Set<() => void>();
const exportPins=new Map<string,Set<string>>();
// Only derived status aggregates are cached. Live recording/permission checks still read SQLite.
const statusCache = new Map<string, CollectionStatus>();
const invalidateStatus = () => statusCache.clear();
export const collectionChanged = () => { invalidateStatus(); for (const listener of listeners) listener(); };
export const onCollectionChanged = (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); };
export function collectionLock<T>(action: () => Promise<T>): Promise<T> {
  const task = mutation.then(action);
  mutation = task.then(() => {}, () => {});
  return task;
}
export const settleCollection = () => mutation;
export function closeCollection(): void { invalidateStatus(); state?.legacy?.close(); state?.db.close(); state = undefined; }
const nameOf = (value: unknown) => {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 100 || /[\x00-\x1f]/.test(value))
    throw new InputError('Bitte einen Sessionnamen mit 1–100 Zeichen eingeben.');
  return value.trim();
};
const absent = () => new InputError('Die Sammlung oder das Bild wurde nicht gefunden.', 404);

function db(): DatabaseSync {
  const directory = dartbrainDataDir();
  if (state?.directory === directory) return state.db;
  closeCollection();
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const path=join(directory,'training-collections.sqlite');
  closeSync(openSync(path,'a',0o600));
  const handle = new DatabaseSync(path);
  handle.exec(`PRAGMA auto_vacuum=INCREMENTAL; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=1000;
    CREATE TABLE IF NOT EXISTS collection_meta (key TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS capture_sessions (
      id TEXT PRIMARY KEY,boardKey TEXT NOT NULL,name TEXT NOT NULL,state TEXT NOT NULL,createdAt INTEGER NOT NULL,
      goalBase INTEGER,goalAdditional INTEGER,reason TEXT);
    CREATE TABLE IF NOT EXISTS capture_boards (boardKey TEXT PRIMARY KEY,sessionId TEXT);
    CREATE TABLE IF NOT EXISTS capture_throws (
      id TEXT PRIMARY KEY,sessionId TEXT NOT NULL,boardKey TEXT NOT NULL,matchId TEXT,visitId TEXT,
      kind TEXT NOT NULL,createdAt INTEGER NOT NULL,correction TEXT);
    CREATE TABLE IF NOT EXISTS capture_images (
      id TEXT PRIMARY KEY,sessionId TEXT NOT NULL,boardKey TEXT NOT NULL,cameraId TEXT NOT NULL,
      frameId TEXT NOT NULL,role TEXT NOT NULL,hash TEXT,legacyId TEXT,json TEXT NOT NULL,
      UNIQUE(sessionId,cameraId,frameId,role));
    CREATE TABLE IF NOT EXISTS capture_links (imageId TEXT NOT NULL,throwId TEXT NOT NULL,dartId TEXT,selected INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(imageId,throwId));
    CREATE TABLE IF NOT EXISTS capture_before_links (afterId TEXT PRIMARY KEY,beforeId TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS capture_revisions (imageId TEXT NOT NULL,eventId TEXT NOT NULL,at INTEGER NOT NULL,
      revision INTEGER NOT NULL,json TEXT NOT NULL,PRIMARY KEY(imageId,eventId));
    CREATE TABLE IF NOT EXISTS capture_datasets (id TEXT PRIMARY KEY,boardKey TEXT NOT NULL,json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS capture_dataset_images (datasetId TEXT NOT NULL,imageId TEXT NOT NULL,
      hash TEXT NOT NULL,beforeHash TEXT,json TEXT NOT NULL,PRIMARY KEY(datasetId,imageId));
    CREATE INDEX IF NOT EXISTS captures_session ON capture_images(sessionId,role);
    CREATE INDEX IF NOT EXISTS captures_board ON capture_images(boardKey,sessionId,role);
    CREATE INDEX IF NOT EXISTS throws_session ON capture_throws(sessionId);
    CREATE INDEX IF NOT EXISTS links_dart ON capture_links(dartId);
    CREATE INDEX IF NOT EXISTS links_throw ON capture_links(throwId,imageId);
    CREATE INDEX IF NOT EXISTS sessions_board ON capture_sessions(boardKey);`);
  if(!handle.prepare('PRAGMA table_info(capture_links)').all().some(row=>row.name==='selected'))handle.exec('ALTER TABLE capture_links ADD COLUMN selected INTEGER NOT NULL DEFAULT 0');
  state = { directory, db: handle };
  migrateMetadata(handle, directory);
  // Upload permissions are short-lived. After a process restart there is no pending upload
  // that could complete a reached goal, so never leave its finishing indicator stuck forever.
  handle.prepare("UPDATE capture_sessions SET state='paused',reason='Bildziel erreicht. Nach dem Neustart ist die Aufnahme pausiert; nicht abgeschlossene Übertragungen können fehlen.' WHERE state='finishing'").run();
  return handle;
}

/** Index old photos without copying or deleting their BLOBs on the scoring thread. */
function migrateMetadata(handle: DatabaseSync, directory: string): void {
  if (handle.prepare("SELECT 1 FROM collection_meta WHERE key='legacy-indexed'").get()) return;
  const path = join(directory, 'training.sqlite');
  if (!existsSync(path)) {
    handle.prepare("INSERT INTO collection_meta VALUES ('legacy-indexed','1')").run();
    return;
  }
  const legacy = new DatabaseSync(path, { readOnly: true });
  state!.legacy = legacy;
  if (!legacy.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='samples'").get())
    throw new InputError('Unbekanntes Format der bisherigen Trainingsdatenbank. Originaldatei bleibt erhalten.',500);
  handle.exec('BEGIN IMMEDIATE');
  try {
    const sessions = new Map<string,string>();
    let previous:{enabled?:boolean;boardKey?:string}={};
    try{previous=JSON.parse(readFileSync(join(directory,'training-settings.json'),'utf8'));}catch{}
    for (const row of legacy.prepare('SELECT dartId,boardKey,capturedAt,sample,metadata,length(image) AS bytes FROM samples ORDER BY capturedAt,dartId').all()) {
      const board = String(row.boardKey);
      let session = sessions.get(board);
      if (!session) {
        session = randomUUID(); sessions.set(board,session);
        handle.prepare('INSERT INTO capture_sessions VALUES (?,?,?,?,?,NULL,NULL,NULL)').run(session,board,'Bisherige Sammlung',previous.enabled&&previous.boardKey===board?'recording':'paused',Number(row.capturedAt));
        handle.prepare('INSERT OR IGNORE INTO capture_boards VALUES (?,?)').run(board,session);
      }
      const sample = JSON.parse(String(row.sample));
      const frame = JSON.parse(String(row.metadata));
      const id = 'legacy_' + String(row.dartId);
      const tip = Array.isArray(frame.tip) ? frame.tip : null;
      const predicted = sample.predicted ?? { x: 0, y: 0, label: 'miss' };
      const corrected = sample.corrected ?? null;
      const manualPosition = Array.isArray(sample.annotatedTip) ? sample.annotatedTip : null;
      const geometry: CaptureGeometry = { ...frame, frameId: id, capturedAt: Number(row.capturedAt), predictions: tip ? [{
        id:'tip-0',image:tip,board:[predicted.x,predicted.y],label:predicted.label,
        points:scoreFromBoardCoords(predicted.x,predicted.y).points,confidence:sample.confidence ?? 0,
      }] : [] };
      const labels: CaptureLabel[] = [{ id:'tip-0',image:manualPosition ?? tip,
        label:corrected?.label ?? predicted.label,points:scoreFromBoardCoords(corrected?.x ?? predicted.x,corrected?.y ?? predicted.y).points,
        visibility:tip ? 'visible':'unknown',origin:manualPosition ? 'manual':'legacy',
        scoreOrigin:corrected ? 'manual':'legacy',excluded:false,dartId:String(row.dartId) }];
      const image: CollectionImage = { id,sessionId:session,throwId:String(row.dartId),throwIds:[String(row.dartId)],
        matchId:sample.matchId ?? null,visitId:sample.visitId ?? null,cameraId:'legacy-camera',cameraName:'Bisherige Kamera',
        frameId:id,capturedAt:Number(row.capturedAt),receivedAt:Number(row.capturedAt),kind:'detected',role:'after',afterId:null,
        bytes:Number(row.bytes),geometry,predictions:geometry.predictions,labels,review:manualPosition || corrected ? 'manual':'legacy',
        emptyConfirmed:false,revision:0,scoreCorrections:[],legacySample:sample,annotationCoverage:'legacy-single',independentReview:false };
      handle.prepare('INSERT INTO capture_throws VALUES (?,?,?,?,?,?,?,NULL)').run(String(row.dartId),session,board,image.matchId,image.visitId,'detected',image.capturedAt);
      handle.prepare('INSERT INTO capture_images VALUES (?,?,?,?,?,?,NULL,?,?)').run(id,session,board,image.cameraId,id,'after',String(row.dartId),JSON.stringify(image));
      handle.prepare('INSERT INTO capture_links (imageId,throwId,dartId) VALUES (?,?,?)').run(id,String(row.dartId),String(row.dartId));
    }
    handle.prepare("INSERT INTO collection_meta VALUES ('legacy-indexed','1')").run();
    handle.exec('COMMIT');
  } catch (error) { handle.exec('ROLLBACK'); throw error; }
}

function legacyDb(): DatabaseSync {
  db();
  return state!.legacy ??= new DatabaseSync(join(state!.directory,'training.sqlite'),{readOnly:true});
}
function rowFor(id: string, board: string): ImageRow {
  const row = db().prepare('SELECT * FROM capture_images WHERE id=? AND boardKey=?').get(id,board) as unknown as ImageRow | undefined;
  if (!row) throw absent();
  return row;
}
function sessionRow(id: string, board: string): SessionRow {
  const row = db().prepare('SELECT * FROM capture_sessions WHERE id=? AND boardKey=?').get(id,board) as unknown as SessionRow | undefined;
  if (!row) throw absent();
  return row;
}
export function hasCollectionBoard(board:string):boolean{return !!db().prepare('SELECT 1 FROM capture_boards WHERE boardKey=?').get(board);}
export function selectedSession(board: string): string | null {
  return String(db().prepare('SELECT sessionId FROM capture_boards WHERE boardKey=?').get(board)?.sessionId ?? '') || null;
}
export function sessionIsRecording(board: string): boolean {
  const id = selectedSession(board);
  return !!id && sessionRow(id,board).state === 'recording';
}
export function sessionExists(id: string, board: string): boolean {
  return !!db().prepare('SELECT 1 FROM capture_sessions WHERE id=? AND boardKey=?').get(id,board);
}
function imageCount(id: string): number {
  return Number(db().prepare("SELECT count(*) AS n FROM capture_images WHERE sessionId=? AND role='after'").get(id)!.n);
}
export function collectionSession(id: string, board: string): CollectionSession {
  const session = readCollectionStatus(board).sessions.find(session => session.id === id);
  if (!session) throw absent();
  return structuredClone(session);
}
export function collectionStatus(board: string): CollectionStatus {
  return structuredClone(readCollectionStatus(board));
}
function readCollectionStatus(board: string): CollectionStatus {
  const handle = db(); // Reopening a different data directory also clears the cache.
  const cached = statusCache.get(board);
  if (cached) return cached;
  const selected = selectedSession(board);
  // Two grouped scans replace image/link aggregates and selection lookups for every session.
  const rows = handle.prepare(`WITH image_totals AS (
    SELECT sessionId,count(*) FILTER(WHERE role='after') AS images,
    count(*) FILTER(WHERE role='before') AS beforeImages,coalesce(sum(json_extract(json,'$.bytes')),0) AS bytes,
    max(CASE WHEN role='after' THEN json_extract(json,'$.capturedAt') END) AS last,
    count(*) FILTER(WHERE role='after' AND json_extract(json,'$.review')='automatic') AS automatic,
    count(*) FILTER(WHERE role='after' AND json_extract(json,'$.review')='manual') AS manual,
    count(*) FILTER(WHERE role='after' AND json_extract(json,'$.review')='excluded') AS excluded,
    count(*) FILTER(WHERE role='after' AND json_extract(json,'$.emptyConfirmed')=1) AS empty
    FROM capture_images WHERE boardKey=? GROUP BY sessionId
  ), throw_totals AS (
    SELECT i.sessionId,count(DISTINCT l.throwId) AS throws FROM capture_images i
    JOIN capture_links l ON l.imageId=i.id WHERE i.boardKey=? AND i.role='after' GROUP BY i.sessionId
  ) SELECT s.*,t.images,t.beforeImages,t.bytes,t.last,t.automatic,t.manual,t.excluded,t.empty,u.throws
    FROM capture_sessions s LEFT JOIN image_totals t ON t.sessionId=s.id LEFT JOIN throw_totals u ON u.sessionId=s.id
    WHERE s.boardKey=? ORDER BY s.createdAt DESC,s.id`).all(board,board,board);
  const sessions: CollectionSession[] = rows.map(row => {
    const images = Number(row.images ?? 0), base = Number(row.goalBase ?? 0), additional = Number(row.goalAdditional);
    const collected = Math.max(0, images-base);
    return { id:String(row.id),name:String(row.name),state:row.state as CollectionSession['state'],selected:selected===row.id,createdAt:Number(row.createdAt),
      lastCaptureAt:row.last===null ? null:Number(row.last),throws:Number(row.throws ?? 0),images,
      beforeImages:Number(row.beforeImages ?? 0),bytes:Number(row.bytes ?? 0),automatic:Number(row.automatic ?? 0),manual:Number(row.manual ?? 0),
      excluded:Number(row.excluded ?? 0),empty:Number(row.empty ?? 0),reason:row.reason===null?null:String(row.reason),
      goal:row.goalAdditional===null ? null : {base,additional,collected,remaining:Math.max(0,additional-collected),overshoot:Math.max(0,collected-additional)} };
  });
  const datasets = handle.prepare('SELECT json FROM capture_datasets WHERE boardKey=? ORDER BY rowid DESC').all(board)
    .map(row=>JSON.parse(String(row.json)) as DatasetVersion);
  const status: CollectionStatus = { sessions,activeSessionId:selected,recording:sessions.some(s=>s.selected && s.state==='recording'),pending:0,
    images:sessions.reduce((a,s)=>a+s.images,0),throws:sessions.reduce((a,s)=>a+s.throws,0),bytes:sessions.reduce((a,s)=>a+s.bytes,0),
    automatic:sessions.reduce((a,s)=>a+s.automatic,0),manual:sessions.reduce((a,s)=>a+s.manual,0),datasets,archive:'durable-originals' };
  if(statusCache.size>=128)statusCache.delete(statusCache.keys().next().value!);
  statusCache.set(board,status);
  return status;
}
export function createCollectionSession(board: string, name: unknown, goal: CaptureGoal = {mode:'unlimited'}): CollectionSession {
  if(goal?.mode!=='unlimited' && !(goal?.mode==='additional' && Number.isSafeInteger(goal.count) && goal.count>0 && goal.count<=1_000_000))throw new InputError('Ungültiges Bildziel.');
  const validName=nameOf(name);
  const id = randomUUID();
  db().prepare("INSERT INTO capture_sessions VALUES (?,?,?,'paused',?,NULL,NULL,NULL)").run(id,board,validName,Date.now());
  invalidateStatus();
  selectCollectionSession(board,id);
  resumeCollectionSession(board,id,goal);
  return collectionSession(id,board);
}

function diagnosticSessionId(board: string): string {
  return 'diagnostic_' + createHash('sha256').update(board).digest('hex');
}

/** A deliberate one-shot saves independently of the selected continuous collection. */
export function diagnosticSession(board: string): string {
  const id = diagnosticSessionId(board);
  const result = db().prepare("INSERT OR IGNORE INTO capture_sessions VALUES (?,?,?,'paused',?,NULL,NULL,NULL)")
    .run(id, board, 'Wurfdiagnose', Date.now());
  if (result.changes) collectionChanged();
  return id;
}

export function diagnosticCaptureImages(board: string, throwId: string): string[] {
  if (!db().prepare('SELECT 1 FROM capture_throws WHERE id=? AND boardKey=? AND sessionId=?')
    .get(throwId, board, diagnosticSessionId(board))) throw absent();
  const images = db().prepare(`SELECT i.json FROM capture_links l JOIN capture_images i ON l.imageId=i.id
    WHERE l.throwId=? AND i.boardKey=? AND i.role='after'`).all(throwId, board);
  return images.map(row => (JSON.parse(String(row.json)) as CollectionImage).cameraName);
}
export function selectCollectionSession(board: string,id: string): void {
  sessionRow(id,board);
  db().prepare("UPDATE capture_sessions SET state='paused',reason=NULL WHERE boardKey=? AND state!='paused'").run(board);
  invalidateStatus(); // Selection can fail after the previous recording session was paused.
  db().prepare('INSERT INTO capture_boards VALUES (?,?) ON CONFLICT(boardKey) DO UPDATE SET sessionId=excluded.sessionId').run(board,id);
  collectionChanged();
}
export function pauseCollectionSession(board: string,id: string,reason: string | null = null): void {
  sessionRow(id,board);
  db().prepare("UPDATE capture_sessions SET state='paused',reason=? WHERE id=?").run(reason,id);
  collectionChanged();
}
export function resumeCollectionSession(board: string,id: string,goal: CaptureGoal): void {
  const row=sessionRow(id,board);
  let base=row.goalBase,additional=row.goalAdditional;
  if (goal?.mode==='unlimited') { base=null;additional=null; }
  else if (goal?.mode==='additional' && Number.isSafeInteger(goal.count) && goal.count>0 && goal.count<=1_000_000) {
    base=imageCount(id);additional=goal.count;
  } else if (goal?.mode==='remaining' && additional!==null) {
    if (imageCount(id)-base!>=additional) throw new InputError('Das Ziel ist erreicht. Bitte ein neues Ziel oder „Ohne Limit“ wählen.');
  } else throw new InputError('Ungültiges Bildziel.');
  db().exec('BEGIN IMMEDIATE');
  try {
    db().prepare("UPDATE capture_sessions SET state='paused' WHERE boardKey=?").run(board);
    db().prepare("UPDATE capture_sessions SET state='recording',goalBase=?,goalAdditional=?,reason=NULL WHERE id=?").run(base,additional,id);
    db().prepare('INSERT INTO capture_boards VALUES (?,?) ON CONFLICT(boardKey) DO UPDATE SET sessionId=excluded.sessionId').run(board,id);
    db().exec('COMMIT');
  } catch(error) { db().exec('ROLLBACK');throw error; }
  collectionChanged();
}

export function registerCapture(board: string, sessionId: string, input: { throwId: string; matchId: string|null; visitId:string|null;kind:CollectionImage['kind'] }): void {
  if (!sessionExists(sessionId,board)) throw absent();
  db().prepare('INSERT OR IGNORE INTO capture_throws VALUES (?,?,?,?,?,?,?,NULL)').run(input.throwId,sessionId,board,input.matchId,input.visitId,input.kind,Date.now());
}
export interface SaveCapture {
  board: string;sessionId:string;imageId:string;throwId:string;dartId?:string;
  matchId:string|null;visitId:string|null;cameraId:string;cameraName:string;
  frameId:string;role:'after'|'before';afterId:string|null;kind:CollectionImage['kind'];tipIndex:number|null;
  geometry:CaptureGeometry;
  selectedForScore?:boolean;
}
export function captureRowByFrame(input: Pick<SaveCapture,'sessionId'|'cameraId'|'frameId'|'role'>): ImageRow | undefined {
  return db().prepare('SELECT * FROM capture_images WHERE sessionId=? AND cameraId=? AND frameId=? AND role=?')
    .get(input.sessionId,input.cameraId,input.frameId,input.role) as unknown as ImageRow | undefined;
}
export async function saveCapture(input: SaveCapture,png:Buffer): Promise<CollectionImage> {
  return collectionLock(async()=>{
    if (!sessionExists(input.sessionId,input.board)||!db().prepare('SELECT 1 FROM capture_throws WHERE id=? AND sessionId=? AND boardKey=?').get(input.throwId,input.sessionId,input.board)) throw absent();
    let hash: string;
    try { hash=await archivePng(png); }
    catch(error) {
      pauseCollectionSession(input.board,input.sessionId,'Speicherfehler: '+(error instanceof Error ? error.message:'Originalbild nicht gespeichert.'));
      throw error;
    }
    if (!sessionExists(input.sessionId,input.board)||!db().prepare('SELECT 1 FROM capture_throws WHERE id=? AND sessionId=? AND boardKey=?').get(input.throwId,input.sessionId,input.board)) throw absent();
    const existing=captureRowByFrame(input);
    if (existing) {
      if (existing.hash!==hash) throw new InputError('Eine bereits gespeicherte Ansicht darf nicht ersetzt werden.',409);
      const image=JSON.parse(existing.json) as CollectionImage;
      if (!image.throwIds.includes(input.throwId)) image.throwIds.push(input.throwId);
      if (input.dartId && input.tipIndex!==null && image.labels[input.tipIndex]) image.labels[input.tipIndex].dartId=input.dartId;
      if(input.role==='after'&&input.dartId&&input.tipIndex===null&&!image.emptyConfirmed&&!image.labels.some(l=>l.dartId===input.dartId))
        image.labels.push({id:'unseen-'+input.dartId,image:null,label:null,points:null,visibility:'unknown',origin:'model',scoreOrigin:'model',excluded:false,dartId:input.dartId});
      db().prepare('INSERT OR IGNORE INTO capture_links (imageId,throwId,dartId) VALUES (?,?,?)').run(image.id,input.throwId,input.dartId ?? null);
      invalidateStatus(); // A subsequent metadata/correction write can fail after this link commits.
      if(input.selectedForScore)db().prepare('UPDATE capture_links SET selected=1 WHERE imageId=? AND throwId=?').run(image.id,input.throwId);
      updateImage(image);
      if(input.role==='before'&&input.afterId)db().prepare('INSERT OR REPLACE INTO capture_before_links VALUES (?,?)').run(input.afterId,image.id);
      applySavedCorrection(image.id,input.board,input.throwId);
      collectionChanged();
      return collectionImage(image.id,input.board);
    }
    const labels: CaptureLabel[]=input.geometry.predictions.map((p,index)=>({id:p.id,image:p.image,label:p.label,points:p.points,
      visibility:'visible',origin:'model',scoreOrigin:'model',excluded:false,
      ...(input.dartId && index===input.tipIndex ? {dartId:input.dartId}:{})}));
    if (input.role==='after' && input.dartId && input.tipIndex===null) labels.push({id:'unseen-'+input.dartId,image:null,
      label:null,points:null,visibility:'unknown',origin:'model',scoreOrigin:'model',excluded:false,dartId:input.dartId});
    const image:CollectionImage={id:input.imageId,sessionId:input.sessionId,throwId:input.throwId,throwIds:[input.throwId],
      matchId:input.matchId,visitId:input.visitId,cameraId:input.cameraId,cameraName:input.cameraName,frameId:input.frameId,
      capturedAt:input.geometry.capturedAt,receivedAt:Date.now(),kind:input.kind,role:input.role,afterId:input.afterId,
      bytes:png.length,geometry:input.geometry,predictions:input.geometry.predictions,labels,review:input.kind==='empty'?'manual':'automatic',
      emptyConfirmed:input.kind==='empty',revision:0,scoreCorrections:[],selectedForScore:input.selectedForScore===true,annotationCoverage:input.kind==='empty'?'manual-complete':'all-model-tips',independentReview:input.kind==='empty'};
    if (image.emptyConfirmed) image.labels=[];
    db().exec('BEGIN IMMEDIATE');
    try {
      db().prepare('INSERT INTO capture_images VALUES (?,?,?,?,?,?,?,NULL,?)').run(image.id,input.sessionId,input.board,input.cameraId,input.frameId,input.role,hash,JSON.stringify(image));
      db().prepare('INSERT INTO capture_links (imageId,throwId,dartId) VALUES (?,?,?)').run(image.id,input.throwId,input.dartId ?? null);
      if(input.selectedForScore)db().prepare('UPDATE capture_links SET selected=1 WHERE imageId=? AND throwId=?').run(image.id,input.throwId);
      if(input.role==='before'&&input.afterId)db().prepare('INSERT OR REPLACE INTO capture_before_links VALUES (?,?)').run(input.afterId,image.id);
      db().exec('COMMIT');
    } catch(error) {db().exec('ROLLBACK');throw error;}
    invalidateStatus(); // The image is durable even if applying a previously saved correction fails.
    applySavedCorrection(image.id,input.board,input.throwId);
    const session=sessionRow(input.sessionId,input.board);
    // Recording needs just the indexed image count for this goal, never a scan of all sessions.
    if (image.role==='after' && session.state==='recording' && session.goalAdditional!==null && imageCount(input.sessionId)-(session.goalBase ?? 0)>=session.goalAdditional) {
      db().prepare("UPDATE capture_sessions SET state='finishing',reason='Bildziel erreicht – bereits ausgelöste Perspektiven werden noch zugeordnet.' WHERE id=?").run(input.sessionId);
    }
    collectionChanged();
    return collectionImage(image.id,input.board);
  });
}
export function finishCaptureGoal(board:string,id:string):void {
  if (!sessionExists(id,board)) return;
  if (sessionRow(id,board).state==='finishing') pauseCollectionSession(board,id,'Bildziel erreicht. Bereits ausgelöste Perspektiven können das Ziel überschreiten.');
}
export function collectionImage(id:string,board:string):CollectionImage {
  const image=JSON.parse(rowFor(id,board).json) as CollectionImage;
  const before=db().prepare('SELECT i.json FROM capture_images i JOIN capture_before_links l ON l.beforeId=i.id WHERE l.afterId=?').get(id);
  if(before)image.beforeImage=JSON.parse(String(before.json)) as CollectionImage;
  image.throwIds=db().prepare('SELECT throwId FROM capture_links WHERE imageId=? ORDER BY throwId').all(id).map(row=>String(row.throwId));
  return image;
}
export function collectionImages(board:string,session:string,offset=0,limit=40):{images:CollectionImage[];total:number} {
  sessionRow(session,board);
  if (!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>100) throw new InputError('Ungültiger Galerieabschnitt.');
  const rows=db().prepare("SELECT id FROM capture_images WHERE boardKey=? AND sessionId=? AND role='after' ORDER BY rowid DESC LIMIT ? OFFSET ?").all(board,session,limit,offset);
  return {images:rows.map(row=>collectionImage(String(row.id),board)),total:imageCount(session)};
}
export function imageForDart(dartId:string,board:string):CollectionImage|null {
  const row=db().prepare(`SELECT i.id FROM capture_images i JOIN capture_links l ON i.id=l.imageId
    WHERE l.dartId=? AND i.boardKey=? AND i.role='after' ORDER BY l.selected DESC,coalesce(json_extract(i.json,'$.selectedForScore'),0) DESC,i.rowid LIMIT 1`).get(dartId,board);
  return row ? collectionImage(String(row.id),board):null;
}
export function correctionForThrow(board:string,id:string):Record<string,unknown>|null {
  const row=db().prepare('SELECT correction FROM capture_throws WHERE id=? AND boardKey=?').get(id,board);
  return row?.correction ? JSON.parse(String(row.correction)):null;
}
export function viewsForDart(board:string,id:string):CollectionImage[] {
  return db().prepare("SELECT i.id FROM capture_images i JOIN capture_links l ON l.imageId=i.id WHERE l.dartId=? AND i.boardKey=? AND i.role='after' ORDER BY i.rowid").all(id,board)
    .map(row=>collectionImage(String(row.id),board));
}
export function withdrawCollectionDart(board:string,id:string):void {
  for(const image of viewsForDart(board,id)) {
    if(image.labels.filter(l=>l.dartId===id).every(l=>l.excluded))continue;
    for(const label of image.labels) if(label.dartId===id) {label.excluded=true;}
    image.review='manual';image.revision++;
    db().prepare('INSERT OR IGNORE INTO capture_revisions VALUES (?,?,?,?,?)').run(image.id,'undo-'+image.revision,Date.now(),image.revision,JSON.stringify(image));
    updateImage(image);
  }
  db().prepare('UPDATE capture_throws SET correction=? WHERE id=? AND boardKey=?').run(JSON.stringify({withdrawn:true}),id,board);
  collectionChanged();
}
export async function imageBytes(id:string,board:string):Promise<Buffer> {
  const row=rowFor(id,board);
  if (row.hash) return readArchive(row.hash);
  if (row.legacyId) {
    const old=legacyDb().prepare('SELECT image FROM samples WHERE dartId=?').get(row.legacyId);
    if (old) return Buffer.from(old.image as Uint8Array);
  }
  throw absent();
}
function updateImage(image:CollectionImage):void {
  db().prepare('UPDATE capture_images SET json=? WHERE id=?').run(JSON.stringify(image),image.id);
  // Correction loops may update one image successfully before another image's revision fails.
  // Invalidating here also remains safe if an enclosing transaction subsequently rolls back.
  invalidateStatus();
}

function applySavedCorrection(imageId:string,board:string,throwId:string):void {
  const row=db().prepare('SELECT correction FROM capture_throws WHERE id=? AND boardKey=?').get(throwId,board);
  if (row?.correction) {
    const correction=JSON.parse(String(row.correction));
    if(correction.withdrawn===true) {withdrawCollectionDart(board,throwId);return;}
    applyScoreCorrection(imageId,board,throwId,correction);
  }
}
function applyScoreCorrection(imageId:string,board:string,dartId:string,correction:{x:number;y:number;label:string;points:number;at:number;tip?:[number,number];imageId?:string}):void {
  const image=collectionImage(imageId,board);
  const label=image.labels.find(l=>l.dartId===dartId);
  if (!label) return;
  const mark=correction.tip && (!correction.imageId || correction.imageId===imageId);
  const original=JSON.stringify(image.labels);
  label.label=correction.label;label.points=correction.points;label.scoreOrigin='manual';
  if (mark) {label.image=correction.tip!;label.origin='manual';label.visibility='visible';label.excluded=false;}
  if (JSON.stringify(image.labels)===original) return;
  image.review='manual';image.revision++;image.independentReview=false;
  image.scoreCorrections.push({dartId,label:correction.label,points:correction.points,at:correction.at});
  db().prepare('INSERT OR IGNORE INTO capture_revisions VALUES (?,?,?,?,?)').run(image.id,'score-'+image.revision,correction.at,image.revision,JSON.stringify(image));
  updateImage(image);
}
export function recordCollectionCorrection(board:string,dartId:string,score:{x:number;y:number;label:string;points:number},tip?:[number,number],imageId?:string):boolean {
  const capture=db().prepare('SELECT id,correction FROM capture_throws WHERE id=? AND boardKey=?').get(dartId,board);
  if (!capture) return false;
  const correction={...score,at:Date.now(),...(tip && {tip}),...(imageId && {imageId})};
  db().prepare('UPDATE capture_throws SET correction=? WHERE id=?').run(JSON.stringify(correction),dartId);
  for (const row of db().prepare("SELECT i.id FROM capture_images i JOIN capture_links l ON l.imageId=i.id WHERE l.dartId=? AND i.boardKey=? AND i.role='after'").all(dartId,board))
    applyScoreCorrection(String(row.id),board,dartId,correction);
  collectionChanged();return true;
}

export function reviseCollectionImage(board:string,id:string,raw:unknown):CollectionImage {
  const image=collectionImage(id,board);
  const input=raw as {revision?:unknown;eventId?:unknown;action?:unknown;labels?:unknown;empty?:unknown;independentReview?:unknown};
  if (!input || typeof input.eventId!=='string' || !/^[A-Za-z0-9_-]{1,100}$/.test(input.eventId)) throw new InputError('Eine Änderungs-ID ist erforderlich.');
  if (db().prepare('SELECT 1 FROM capture_revisions WHERE imageId=? AND eventId=?').get(id,input.eventId)) return image;
  if (input.revision!==image.revision) throw new InputError('Das Bild wurde inzwischen bearbeitet. Bitte neu laden.',409);
  if (input.action==='exclude') image.review='excluded';
  else if (input.action==='empty') {image.labels=[];image.emptyConfirmed=true;image.review='manual';}
  else if (input.action==='labels' && Array.isArray(input.labels) && input.labels.length<=64) {
    const seen=new Set<string>();
    image.labels=input.labels.map(rawLabel=>{
      const l=rawLabel as CaptureLabel;
      if (!l || typeof l.id!=='string'||!/^[A-Za-z0-9_-]{1,120}$/.test(l.id)||seen.has(l.id)||
        !['visible','occluded','unknown'].includes(l.visibility)||typeof l.excluded!=='boolean') throw new InputError('Ungültige Spitzenmarkierung.');
      seen.add(l.id);
      const old=image.labels.find(o=>o.id===l.id);
      const point=l.image;
      if (point!==null && (!Array.isArray(point)||point.length!==2||!point.every(v=>Number.isFinite(v)&&v>=0&&v<=1))) throw new InputError('Die Markierung muss im Originalbild liegen.');
      if (l.visibility!=='visible' && point!==null) throw new InputError('Eine verdeckte Spitze hat keine bestätigte Bildposition.');
      let label=l.label,points=l.points;
      if (point && (!old || JSON.stringify(old.image)!==JSON.stringify(point))) {
        const projected=trainingImageToBoard(point,image.geometry);
        if (!projected) throw new InputError('Die Bildposition konnte nicht zugeordnet werden.');
        const score=scoreFromBoardCoords(projected[0],projected[1]);label=score.label;points=score.points;
      } else if (label===null ? points!==null : typeof label!=='string'||
        !/^(?:miss|SB|DB|[SDT](?:[1-9]|1\d|20))$/.test(label)||points!==parseLabel(label).points)
        throw new InputError('Ungültiger Wurfwert.');
      const changed=!old||l.origin==='manual'&&old.origin!=='manual'||JSON.stringify({image:old.image,visibility:old.visibility})!==JSON.stringify({image:point,visibility:l.visibility});
      return {id:l.id,image:point,label,points,visibility:l.visibility,excluded:l.excluded,
        origin:changed?'manual':old!.origin,scoreOrigin:changed||!old||label!==old.label||points!==old.points?'manual':old.scoreOrigin,
        ...(old?.dartId && {dartId:old.dartId})};
    });
    image.emptyConfirmed=input.empty===true && image.labels.length===0;image.review='manual';
  } else throw new InputError('Ungültige Bildänderung.');
  image.revision++;
  image.independentReview=input.action==='empty'||input.independentReview===true;
  if(image.independentReview)image.annotationCoverage='manual-complete';
  db().exec('BEGIN IMMEDIATE');
  try {
    db().prepare('INSERT INTO capture_revisions VALUES (?,?,?,?,?)').run(id,input.eventId,Date.now(),image.revision,JSON.stringify(image));
    updateImage(image);db().exec('COMMIT');
  } catch(error) {db().exec('ROLLBACK');throw error;}
  collectionChanged();return image;
}
export function collectionHistory(board:string,id:string):unknown[] {
  const image=collectionImage(id,board);
  return [{revision:0,predictions:image.predictions,geometry:image.geometry},...db().prepare('SELECT at,revision,json FROM capture_revisions WHERE imageId=? ORDER BY revision').all(id).map(row=>({at:Number(row.at),revision:Number(row.revision),image:JSON.parse(String(row.json))}))];
}

export function collectionDeletionPreview(board:string,id:string) {
  const session=collectionSession(id,board);
  const versions=db().prepare(`SELECT DISTINCT d.json FROM capture_datasets d JOIN capture_dataset_images di ON di.datasetId=d.id
    WHERE d.boardKey=? AND (json_extract(di.json,'$.sessionId')=? OR EXISTS(SELECT 1 FROM json_each(di.json,'$.sources') s WHERE json_extract(s.value,'$.sessionId')=?))`).all(board,id,id).map(row=>JSON.parse(String(row.json)) as DatasetVersion);
  return {session,datasets:versions,revision:deletionRevision(id)};
}
function deletionRevision(id:string):string {
  const rows=db().prepare('SELECT id,json FROM capture_images WHERE sessionId=? ORDER BY id').all(id);
  const datasets=db().prepare(`SELECT DISTINCT datasetId FROM capture_dataset_images di WHERE json_extract(di.json,'$.sessionId')=?
    OR EXISTS(SELECT 1 FROM json_each(di.json,'$.sources') s WHERE json_extract(s.value,'$.sessionId')=?) ORDER BY datasetId`).all(id,id);
  return createHash('sha256').update(JSON.stringify({rows,datasets})).digest('hex');
}
export async function deleteCollectionSession(board:string,id:string,revision:unknown,confirmed:unknown):Promise<{deleted:true;releasedBytes:number}> {
  return removeCollectionImages(board,id,revision,confirmed,false);
}
/** Clearing preserves the named, paused session; deleting also removes its selection and entry. */
export async function clearCollectionSession(board:string,id:string,revision:unknown,confirmed:unknown):Promise<{deleted:true;releasedBytes:number}> {
  return removeCollectionImages(board,id,revision,confirmed,true);
}
async function removeCollectionImages(board:string,id:string,revision:unknown,confirmed:unknown,keepSession:boolean):Promise<{deleted:true;releasedBytes:number}> {
  return collectionLock(async()=>{
    sessionRow(id,board);
    if (confirmed!==true) throw new InputError('Das Löschen muss ausdrücklich bestätigt werden.');
    if (revision!==deletionRevision(id)) throw new InputError('Die Bildanzahl hat sich geändert. Bitte den Löschdialog erneut öffnen.',409);
    const handle=db();handle.exec('BEGIN IMMEDIATE');
    try {
      handle.prepare('DELETE FROM capture_before_links WHERE afterId IN (SELECT id FROM capture_images WHERE sessionId=?) OR beforeId IN (SELECT id FROM capture_images WHERE sessionId=?)').run(id,id);
      for (const table of ['capture_links','capture_revisions']) handle.prepare(`DELETE FROM ${table} WHERE imageId IN (SELECT id FROM capture_images WHERE sessionId=?)`).run(id);
      handle.prepare('DELETE FROM capture_images WHERE sessionId=?').run(id);
      handle.prepare('DELETE FROM capture_throws WHERE sessionId=?').run(id);
      if(keepSession)handle.prepare("UPDATE capture_sessions SET state='paused',goalBase=NULL,goalAdditional=NULL,reason='Sammlung bewusst geleert. Aufnahme pausiert.' WHERE id=?").run(id);
      else {
        handle.prepare('UPDATE capture_boards SET sessionId=NULL WHERE boardKey=? AND sessionId=?').run(board,id);
        handle.prepare('DELETE FROM capture_sessions WHERE id=?').run(id);
      }
      handle.exec('COMMIT');
    } catch(error) {handle.exec('ROLLBACK');throw error;}
    invalidateStatus();
    const releasedBytes=await garbageCollect();collectionChanged();return {deleted:true,releasedBytes};
  });
}
function usedHashes():Set<string> {
  return new Set([...db().prepare('SELECT hash FROM capture_images WHERE hash IS NOT NULL').all(),
    ...db().prepare('SELECT hash FROM capture_dataset_images UNION SELECT beforeHash AS hash FROM capture_dataset_images WHERE beforeHash IS NOT NULL').all()].map(row=>String(row.hash)).concat([...exportPins.values()].flatMap(set=>[...set])));
}
async function garbageCollect():Promise<number> {
  const released=await collectUnusedOriginals(usedHashes())+await removeUnusedLegacyDatabase();
  // Metadata pages are small; image bytes live in the archive and are physically unlinked above.
  db().exec('PRAGMA incremental_vacuum(32)');
  return released;
}
/** Also release the old BLOB file after an explicitly confirmed clear/delete of its last source. */
async function removeUnusedLegacyDatabase():Promise<number> {
  const path=join(dartbrainDataDir(),'training.sqlite');
  if(!existsSync(path)||!db().prepare("SELECT 1 FROM collection_meta WHERE key='legacy-indexed'").get()||
    db().prepare('SELECT 1 FROM capture_images WHERE hash IS NULL LIMIT 1').get())return 0;
  state?.legacy?.close();if(state)state.legacy=undefined;
  let released=0;
  for(const file of [path,path+'-wal',path+'-shm']){
    try {const info=await stat(file);await unlink(file);released+=info.size;}
    catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
  }
  return released;
}
async function ensureArchived(row:ImageRow):Promise<string> {
  if (row.hash) return row.hash;
  const hash=await archivePng(await imageBytes(row.id,row.boardKey));
  db().prepare('UPDATE capture_images SET hash=?,legacyId=NULL WHERE id=?').run(hash,row.id);
  return hash;
}
/** Resume after interruption. The old database is removed only after every remaining image has a durable archive copy. */
export async function migrateOriginalArchive():Promise<void> {
  return collectionLock(async()=>{
    const handle=db();
    for (const row of handle.prepare('SELECT * FROM capture_images WHERE hash IS NULL').all() as unknown as ImageRow[]) {
      try { await ensureArchived(row); }
      catch(error) {pauseCollectionSession(row.boardKey,row.sessionId,'Archivierung pausiert: '+(error instanceof Error?error.message:'Speicherfehler'));return;}
    }
    await garbageCollect();
  });
}

const METADATA_BATCH_SIZE = 256;
/** Read metadata and before-image associations together, in bounded SQLite result batches.
 * All batches finish synchronously before archive I/O yields, freezing this version's labels.
 * Recording remains free to append while legacy originals are being archived afterwards. */
function frozenSessionImages(board:string,ids:string[]) {
  const frozen:Array<{row:ImageRow;image:CollectionImage;before?:ImageRow;beforeImage?:CollectionImage}>=[];
  const query=db().prepare(`SELECT i.*,i.rowid AS cursor,b.id AS beforeId,b.boardKey AS beforeBoard,
    b.sessionId AS beforeSession,b.hash AS beforeHash,b.legacyId AS beforeLegacy,b.json AS beforeJson
    FROM capture_images i LEFT JOIN capture_before_links l ON l.afterId=i.id LEFT JOIN capture_images b ON b.id=l.beforeId
    WHERE i.sessionId=? AND i.boardKey=? AND i.role='after' AND i.rowid>? ORDER BY i.rowid LIMIT ?`);
  for(const id of ids) {
    sessionRow(id,board);
    let cursor=0;
    for(;;) {
      const rows=query.all(id,board,cursor,METADATA_BATCH_SIZE);
      for(const row of rows) {
        const before=row.beforeId===null?undefined:{id:String(row.beforeId),boardKey:String(row.beforeBoard),sessionId:String(row.beforeSession),
          hash:row.beforeHash===null?null:String(row.beforeHash),legacyId:row.beforeLegacy===null?null:String(row.beforeLegacy),json:String(row.beforeJson)};
        frozen.push({row:row as unknown as ImageRow,image:JSON.parse(String(row.json)) as CollectionImage,before,
          ...(before&&{beforeImage:JSON.parse(before.json) as CollectionImage})});
      }
      if(rows.length<METADATA_BATCH_SIZE)break;
      cursor=Number(rows.at(-1)!.cursor);
    }
  }
  return frozen;
}
async function datasetCandidates(board:string,ids:string[]):Promise<CollectionExportImage[]> {
  const frozen=frozenSessionImages(board,ids)
    .filter(({image})=>image.review!=='excluded'&&(image.emptyConfirmed||image.labels.some(l=>!l.excluded&&l.visibility==='visible'&&l.image)))
    .sort((a,b)=>Number(b.image.independentReview===true)-Number(a.image.independentReview===true)||
      Number(b.image.review==='manual')-Number(a.image.review==='manual')||b.image.receivedAt-a.image.receivedAt);
  const unique=new Map<string,CollectionExportImage>();
  for(const item of frozen) {
    const hash=await ensureArchived(item.row);
    const source={imageId:item.image.id,sessionId:item.image.sessionId,throwId:item.image.throwId,matchId:item.image.matchId,cameraId:item.image.cameraId,geometry:item.image.geometry};
    const previous=unique.get(hash);
    if(previous){previous.image.sources!.push(source);continue;}
    item.image.sources=[source];
    const beforeImage=item.beforeImage;
    if(beforeImage)item.image.beforeImage=beforeImage;
    unique.set(hash,{image:item.image,hash,beforeHash:item.before?await ensureArchived(item.before):null,...(beforeImage&&{beforeImage})});
  }
  return [...unique.values()];
}
function datasetSelection(board:string,raw:unknown):{name:string;ids:string[]} {
  const input=raw as {name?:unknown;sessionIds?:unknown};
  if(!input||!Array.isArray(input.sessionIds)||!input.sessionIds.length||input.sessionIds.length>100||new Set(input.sessionIds).size!==input.sessionIds.length)
    throw new InputError('Bitte eine oder mehrere Sammelsessions auswählen.');
  const ids=input.sessionIds.map(id=>{if(typeof id!=='string')throw absent();sessionRow(id,board);return id;});
  return {name:nameOf(input.name),ids};
}
export async function createCollectionDataset(board:string,raw:unknown):Promise<DatasetVersion> {
  const {name,ids}=datasetSelection(board,raw);
  return collectionLock(async()=>{
    const selected=ids.map(id=>collectionSession(id,board));
    const copies=await datasetCandidates(board,ids);
    if(!copies.length)throw new InputError('Keine nutzbaren Bilder ausgewählt. Sichtbare Spitzen oder bestätigte Leerbilder sind erforderlich.');
    const dataset:DatasetVersion={id:randomUUID(),name,createdAt:Date.now(),sessions:selected.map(s=>({id:s.id,name:s.name})),
      images:copies.length,automatic:copies.filter(c=>c.image.review==='automatic').length,manual:copies.filter(c=>c.image.review==='manual').length,
      bytes:copies.reduce((n,c)=>n+c.image.bytes,0),independentlyReviewed:copies.filter(c=>c.image.independentReview===true).length};
    db().exec('BEGIN IMMEDIATE');
    try {
      db().prepare('INSERT INTO capture_datasets VALUES (?,?,?)').run(dataset.id,board,JSON.stringify(dataset));
      const insert=db().prepare('INSERT INTO capture_dataset_images VALUES (?,?,?,?,?)');
      for(const copy of copies)insert.run(dataset.id,copy.image.id,copy.hash,copy.beforeHash,JSON.stringify(copy.image));
      db().exec('COMMIT');
    }catch(error){db().exec('ROLLBACK');throw error;}
    collectionChanged();return dataset;
  });
}

export function datasetImages(board:string,id:string):Array<{image:CollectionImage;hash:string;beforeHash:string|null}> {
  if(!db().prepare('SELECT 1 FROM capture_datasets WHERE id=? AND boardKey=?').get(id,board))throw absent();
  const images:CollectionExportImage[]=[];
  for(const row of db().prepare('SELECT * FROM capture_dataset_images WHERE datasetId=? ORDER BY imageId').iterate(id)) {
    const image=JSON.parse(String(row.json)) as CollectionImage;
    images.push({image,hash:String(row.hash),beforeHash:row.beforeHash===null?null:String(row.beforeHash),...(image.beforeImage&&{beforeImage:image.beforeImage})});
  }
  return images;
}

export interface CollectionExportImage {image:CollectionImage;hash:string;beforeHash:string|null;beforeImage?:CollectionImage}
/** Export pins protect image files if a session is deleted while its ZIP is downloading. */
export async function collectionExport(board:string,kind:'session'|'dataset',id:string):Promise<{images:CollectionExportImage[];release:()=>Promise<void>}> {
  return collectionLock(async()=>{
    let images:CollectionExportImage[];
    if(kind==='dataset')images=datasetImages(board,id);
    else {
      images=[];
      const frozen=frozenSessionImages(board,[id]);
      for(const {row,image,before:prior,beforeImage} of frozen) {
        images.push({image,hash:await ensureArchived(row),beforeHash:prior?await ensureArchived(prior):null,
          ...(beforeImage&&{beforeImage})});
      }
    }
    const pin=randomUUID();
    exportPins.set(pin,new Set(images.flatMap(i=>[i.hash,...(i.beforeHash?[i.beforeHash]:[])])));
    return {images,release:()=>collectionLock(async()=>{exportPins.delete(pin);await garbageCollect();})};
  });
}
export async function collectionDatasetPreview(board:string,ids:string[]) {
  if(!Array.isArray(ids)||!ids.length||ids.some(id=>typeof id!=='string'))throw new InputError('Bitte Sammelsessions auswählen.');
  return collectionLock(async()=>{
    const sessions=ids.map(id=>collectionSession(id,board));
    const entries=await datasetCandidates(board,ids);
    return {sessions,images:entries.length,automatic:entries.filter(e=>e.image.review==='automatic').length,manual:entries.filter(e=>e.image.review==='manual').length,
      notice:'Die Vorschau zählt unterschiedliche Originalbilder. Beim Sichern wird der aktuelle Stand festgeschrieben; neue Würfe können währenddessen weiter gesammelt werden.'};
  });
}
