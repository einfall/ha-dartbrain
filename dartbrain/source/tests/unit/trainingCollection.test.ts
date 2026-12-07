import { mkdtempSync,existsSync,readFileSync,readdirSync,rmSync,writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { trainingZip } from '../../src/server/trainingExport';
import { DatabaseSync } from 'node:sqlite';
import { crc32,deflateSync } from 'node:zlib';
import { afterEach,beforeEach,expect,it,vi } from 'vitest';
import { beginCollectionCapture,beginDiagnosticCapture,closeTrainingDatabase,diagnosticCaptureStatus,dropTrainingUpload,finishTrainingUpload,readTrainingSample,recordTrainingCorrection,reserveTrainingUpload,saveTrainingSettings } from '../../src/server/trainingStore';
import { collectionDeletionPreview,clearCollectionSession,collectionExport,collectionImage,collectionImages,collectionSession,collectionStatus,createCollectionDataset,createCollectionSession,datasetImages,deleteCollectionSession,imageBytes,migrateOriginalArchive,pauseCollectionSession,recordCollectionCorrection,registerCapture,resumeCollectionSession,reviseCollectionImage,saveCapture,selectCollectionSession,settleCollection,type SaveCapture } from '../../src/server/trainingCollection';
import { scoreFromBoardCoords } from '../../src/shared/scoring';

const disk=vi.hoisted(()=>({available:undefined as number|undefined}));
vi.mock('node:fs/promises',async importOriginal=>{
 const original=await importOriginal<typeof import('node:fs/promises')>();
 return {...original,statfs:async(...args:Parameters<typeof original.statfs>)=>{
  const actual=await original.statfs(...args);
  return disk.available===undefined?actual:{...actual,bsize:1,bavail:disk.available};
 }};
});

let directory:string;
const board='test-display';
function chunk(type:string,data:Buffer) {
  const out=Buffer.alloc(data.length+12);out.writeUInt32BE(data.length);out.write(type,4);data.copy(out,8);
  out.writeUInt32BE(crc32(out.subarray(4,-4)),out.length-4);return out;
}
function png(value=0):Buffer {
  const pixels=Buffer.alloc(961*960);pixels[1]=value;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',Buffer.from('000003c0000003c00800000000','hex')),
    chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);
}
function frame(id:string,x=0.5) {
  return {homography:[1e6,0,0,0,1e6,0,0,0,1],lensCalibration:0,modelKey:'s_960',modelSize:960,frameId:id,capturedAt:Date.now(),
    predictions:[{id:'tip-0',image:[x,0.5],board:[x*1e6,500000],label:'ignored-client-score',points:999,confidence:0.9}]};
}
function reserve(id:string,camera='camera-a') {
  const result=beginCollectionCapture(board,{throwId:id,dartId:id,matchId:'match-a',visitId:'visit-a',kind:'detected',
    cameraId:camera,cameraName:camera,frameId:id+'-'+camera,tipIndex:0,selectedForScore:camera==='camera-a'});
  if(result)dropTrainingUpload(result.beforeToken);
  return result;
}
async function upload(id:string,value=0,camera='camera-a') {
  const result=reserve(id,camera)!;expect(result).toBeTruthy();expect(reserveTrainingUpload(result.token)).toBe(true);
  await finishTrainingUpload(result.token,frame(id+'-'+camera),png(value));return result;
}
beforeEach(()=>{disk.available=undefined;directory=mkdtempSync(join(tmpdir(),'dart-collections-'));vi.stubEnv('DARTBRAIN_DATA_DIR',directory);});
afterEach(async()=>{await settleCollection();closeTrainingDatabase();vi.unstubAllEnvs();vi.useRealTimers();rmSync(directory,{recursive:true,force:true});});

it('archives one diagnostic frame per camera without switching the selected recording session', async () => {
  const normal = createCollectionSession(board, 'Continuous');
  const throwId = 'diagnostic_test';
  const captures = ['USB', 'Phone'].map(cameraName => ({
    throwId, matchId: 'match-a', visitId: 'visit-a', kind: 'duplicate' as const,
    cameraId: cameraName, cameraName, frameId: 'latest', tipIndex: null,
  }));
  const tokens = beginDiagnosticCapture(board, captures);
  expect(() => beginDiagnosticCapture(board, captures)).toThrow('vorherige Wurfdiagnose');
  expect(() => diagnosticCaptureStatus('another-display', throwId)).toThrow();
  expect(diagnosticCaptureStatus(board, throwId)).toEqual({ saved: [], pending: ['USB', 'Phone'] });
  for (const [i, token] of tokens.entries()) {
    expect(reserveTrainingUpload(token)).toBe(true);
    await finishTrainingUpload(token, frame('diagnostic-frame-' + i), png(i));
  }
  const capture = diagnosticCaptureStatus(board, throwId);
  expect(capture.saved.sort()).toEqual(['Phone', 'USB']);
  expect(capture.pending).toEqual([]);
  const state = collectionStatus(board);
  expect(state.activeSessionId).toBe(normal.id);
  expect(state.sessions.find(session => session.id === normal.id)).toMatchObject({ state: 'recording', images: 0 });
  const session = state.sessions.find(session => session.name === 'Wurfdiagnose')!;
  expect(session).toMatchObject({ state: 'paused', selected: false, images: 2, beforeImages: 0 });
  expect(collectionImages(board, session.id).images).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: 'duplicate', cameraName: 'USB', visitId: 'visit-a' }),
    expect.objectContaining({ kind: 'duplicate', cameraName: 'Phone', visitId: 'visit-a' }),
  ]));
});

it('records each camera’s own model confidence on the saved hit image', async () => {
  saveTrainingSettings({ enabled: true }, board);
  const sessionId = collectionStatus(board).activeSessionId!;
  const capture = reserve('model-hit')!;
  expect(reserveTrainingUpload(capture.token)).toBe(true);
  const input = frame('model-hit-camera-a');
  const recognition = { model: 's_960', confidence: 0.9, tipDetector: 'deepdarts_d2', tipDetectorQueried: true, tipConfidence: 0.73 };
  await finishTrainingUpload(capture.token, { ...input, tipDetector: recognition.tipDetector,
    predictions: input.predictions.map(prediction => ({ ...prediction, recognition: { ...recognition, token: 'private' } })) }, png(1));
  const image = collectionImages(board, sessionId).images[0];
  expect(image.geometry.tipDetector).toBe('deepdarts_d2');
  expect(image.predictions[0].recognition).toEqual(recognition);
});

it('retains the same 100-image session through pauses, games and restart, then appends twenty images',async()=>{
  saveTrainingSettings({enabled:true},board);
  const id=collectionStatus(board).activeSessionId!;
  for(let n=0;n<100;n++)await upload('throw-'+n,n);
  pauseCollectionSession(board,id);
  for(let n=0;n<10;n++)expect(reserve('paused-'+n)).toBeNull();
  closeTrainingDatabase();
  expect(collectionSession(id,board)).toMatchObject({images:100,throws:100,state:'paused'});
  resumeCollectionSession(board,id,{mode:'unlimited'});
  for(let n=100;n<120;n++)await upload('throw-'+n,n);
  expect(collectionSession(id,board)).toMatchObject({images:120,throws:120,state:'recording'});
},30_000);

it('counts two after views as one throw, finishes both target views and never double-counts a retry',async()=>{
  saveTrainingSettings({enabled:true},board);const id=collectionStatus(board).activeSessionId!;
  resumeCollectionSession(board,id,{mode:'additional',count:1});
  const a=reserve('physical','camera-a')!,b=reserve('physical','camera-b')!;
  reserveTrainingUpload(a.token);await finishTrainingUpload(a.token,frame('physical-camera-a'),png(1));
  expect(collectionSession(id,board)).toMatchObject({state:'finishing',images:1,throws:1});
  expect(reserve('next')).toBeNull();
  reserveTrainingUpload(b.token);await finishTrainingUpload(b.token,frame('physical-camera-b'),png(2));
  expect(reserveTrainingUpload(a.token)).toBe(false);
  await finishTrainingUpload(a.token,frame('physical-camera-a'),png(1));
  expect(collectionSession(id,board)).toMatchObject({state:'paused',images:2,throws:1,goal:{collected:2,remaining:0,overshoot:1}});
});

it('persists progress toward fifty further images and resumes the remaining thirty after restart',async()=>{
  const session=createCollectionSession(board,'Winter',{mode:'additional',count:50});
  for(let n=0;n<20;n++)await upload('first-'+n,n);
  pauseCollectionSession(board,session.id);closeTrainingDatabase();
  expect(collectionSession(session.id,board).goal).toMatchObject({collected:20,remaining:30});
  resumeCollectionSession(board,session.id,{mode:'remaining'});
  for(let n=20;n<50;n++)await upload('rest-'+n,n);
  expect(collectionSession(session.id,board)).toMatchObject({images:50,state:'paused',goal:{remaining:0}});
},30_000);

it('keeps triggered uploads on the original session after switching, and never resurrects a deleted session',async()=>{
  const a=createCollectionSession(board,'Abend eins');
  const pending=reserve('late')!;reserveTrainingUpload(pending.token);
  const b=createCollectionSession(board,'Abend zwei');
  await finishTrainingUpload(pending.token,frame('late-camera-a'),png(1));
  expect(collectionSession(a.id,board)).toMatchObject({images:1,state:'paused'});
  expect(collectionSession(b.id,board)).toMatchObject({images:0,state:'recording'});
  const late=reserve('deleted')!;reserveTrainingUpload(late.token);
  const plan=collectionDeletionPreview(board,b.id);
  await deleteCollectionSession(board,b.id,plan.revision,true);
  await expect(finishTrainingUpload(late.token,frame('deleted-camera-a'),png(2))).rejects.toThrow();
  expect(collectionStatus(board).sessions.map(s=>s.id)).toEqual([a.id]);
});

it('leaves capture unchanged on No and preserves immutable dataset copies when Yes deletes just one session',async()=>{
  const a=createCollectionSession(board,'Meine Scheibe – Winter');await upload('a',1);
  const b=createCollectionSession(board,'Sommer');await upload('b',2);
  const dataset=await createCollectionDataset(board,{name:'Stand eins',sessionIds:[a.id,b.id]});
  const copied=datasetImages(board,dataset.id);expect(copied).toHaveLength(2);
  const plan=collectionDeletionPreview(board,b.id);expect(plan.datasets.map(d=>d.id)).toEqual([dataset.id]);
  await expect(deleteCollectionSession(board,b.id,plan.revision,false)).rejects.toThrow(/bestätigt/);
  expect(collectionSession(b.id,board).state).toBe('recording');
  await deleteCollectionSession(board,b.id,plan.revision,true);
  expect(collectionSession(a.id,board).images).toBe(1);
  expect(datasetImages(board,dataset.id)).toEqual(copied);
  expect(readdirSync(join(directory,'training-archive')).filter(n=>n.endsWith('.png'))).toHaveLength(2);
});

it('reclaims original files that no other session or saved dataset needs',async()=>{
  const a=createCollectionSession(board,'Entfernen');await upload('a',10);
  const image=collectionImages(board,a.id).images[0];expect(await imageBytes(image.id,board)).toEqual(png(10));
  const plan=collectionDeletionPreview(board,a.id);
  const removed=await deleteCollectionSession(board,a.id,plan.revision,true);
  expect(removed.releasedBytes).toBeGreaterThan(0);
  expect(readdirSync(join(directory,'training-archive')).filter(n=>n.endsWith('.png'))).toHaveLength(0);
});

it('retains original predictions and distinguishes a score correction from an image-position correction in each camera',async()=>{
  const a=createCollectionSession(board,'Korrekturen');await upload('dart',1,'camera-a');await upload('dart',2,'camera-b');
  const score=scoreFromBoardCoords(540000,500000);
  recordTrainingCorrection({id:'dart',x:540000,y:500000,score},board);
  let views=collectionImages(board,a.id).images;
  expect(views.every(i=>i.labels[0].origin==='model'&&i.labels[0].scoreOrigin==='manual')).toBe(true);
  recordTrainingCorrection({id:'dart',x:540000,y:500000,score},board,[0.54,0.5]);
  views=collectionImages(board,a.id).images;
  expect(views.find(i=>i.cameraId==='camera-a')!.labels[0]).toMatchObject({origin:'manual',image:[0.54,0.5]});
  expect(views.find(i=>i.cameraId==='camera-b')!.labels[0]).toMatchObject({origin:'model',image:[0.5,0.5]});
  expect(views.every(i=>i.predictions[0].image[0]===0.5)).toBe(true);
  closeTrainingDatabase();
  expect(readTrainingSample('dart',board)).toMatchObject({annotatedTip:[0.54,0.5],predicted:{x:500000},corrected:{x:540000}});
});

it('migrates an old single annotation without losing the original PNG or old prediction',async()=>{
  const legacy=new DatabaseSync(join(directory,'training.sqlite'));
  legacy.exec('CREATE TABLE samples (dartId TEXT PRIMARY KEY,boardKey TEXT,capturedAt INTEGER,sample TEXT,metadata TEXT,image BLOB)');
  const metadata={modelKey:'s_960',modelSize:960,lensCalibration:0,homography:[1e6,0,0,0,1e6,0,0,0,1],tip:[0.5,0.5]};
  legacy.prepare('INSERT INTO samples VALUES (?,?,?,?,?,?)').run('old',board,1,JSON.stringify({dartId:'old',matchId:'old-game',predicted:{x:500000,y:500000,label:'DB'},corrected:{x:520000,y:500000,label:'SB'},annotatedTip:[0.52,0.5],confidence:0.9}),JSON.stringify(metadata),png(1));
  legacy.close();writeFileSync(join(directory,'training-settings.json'),JSON.stringify({enabled:true,boardKey:board}));
  const status=collectionStatus(board);expect(status.sessions[0].name).toBe('Bisherige Sammlung');
  const image=collectionImages(board,status.activeSessionId!).images[0];
  expect(image.labels[0]).toMatchObject({origin:'manual',image:[0.52,0.5]});
  expect(image.predictions[0].image).toEqual([0.5,0.5]);expect(await imageBytes(image.id,board)).toEqual(png(1));
  await migrateOriginalArchive();
  expect(await imageBytes(image.id,board)).toEqual(png(1));
  expect(readFileSync(join(directory,'training-collections.sqlite')).length).toBeGreaterThan(0);
});

it('keeps a visible outer-ring Miss as a tip and makes gallery edits idempotent',async()=>{
  const session=createCollectionSession(board,'Außenring');await upload('outer',1);
  const image=collectionImages(board,session.id).images[0];
  const edit={revision:0,eventId:'one-click',action:'labels',labels:[{...image.labels[0],image:[0.93,0.5]}]};
  const revised=reviseCollectionImage(board,image.id,edit);
  expect(revised.labels[0]).toMatchObject({label:'miss',points:0,origin:'manual',visibility:'visible'});
  expect(reviseCollectionImage(board,image.id,edit).revision).toBe(1);
  expect(collectionImage(image.id,board).predictions[0].image).toEqual([0.5,0.5]);
});


it('clears only the confirmed session, rejects its old uploads and retains dataset originals and the paused name',async()=>{
  const session=createCollectionSession(board,'Leeren');await upload('kept-in-dataset',1);
  const dataset=await createCollectionDataset(board,{name:'Unveränderlich',sessionIds:[session.id]});
  const late=reserve('before-clear')!;reserveTrainingUpload(late.token);
  const plan=collectionDeletionPreview(board,session.id);
  await expect(clearCollectionSession(board,session.id,plan.revision,false)).rejects.toThrow();
  expect(collectionSession(session.id,board).state).toBe('recording');
  await clearCollectionSession(board,session.id,plan.revision,true);
  expect(collectionSession(session.id,board)).toMatchObject({name:'Leeren',state:'paused',images:0,throws:0});
  await expect(finishTrainingUpload(late.token,frame('before-clear-camera-a'),png(2))).rejects.toThrow();
  expect(datasetImages(board,dataset.id)).toHaveLength(1);
  closeTrainingDatabase();expect(collectionSession(session.id,board)).toMatchObject({state:'paused',images:0});
});

it('does not silently recreate or resume a deleted last collection after restart',async()=>{
  saveTrainingSettings({enabled:true},board);
  const id=collectionStatus(board).activeSessionId!;
  const plan=collectionDeletionPreview(board,id);await deleteCollectionSession(board,id,plan.revision,true);
  closeTrainingDatabase();expect(reserve('should-not-start')).toBeNull();
  expect(collectionStatus(board)).toMatchObject({sessions:[],activeSessionId:null,recording:false});
});

it('exports an interoperable ZIP64 with byte-identical after/before originals and versioned metadata',async()=>{
  const session=createCollectionSession(board,'ZIP');
  const request=beginCollectionCapture(board,{throwId:'zip-throw',dartId:'zip-throw',matchId:'match-a',visitId:'visit-a',kind:'detected',
    cameraId:'camera-a',cameraName:'Kamera A',frameId:'after',tipIndex:0})!;
  reserveTrainingUpload(request.token);await finishTrainingUpload(request.token,frame('after'),png(1));
  reserveTrainingUpload(request.beforeToken);await finishTrainingUpload(request.beforeToken,frame('before'),png(0));
  const snapshot=await collectionExport(board,'session',session.id);
  try {
    const chunks:Buffer[]=[];for await(const chunk of trainingZip(snapshot.images))chunks.push(chunk);
    const path=join(directory,'test.zip');writeFileSync(path,Buffer.concat(chunks));
    const checked=execFileSync('python3',['-c',`import sys,zipfile,json,hashlib
with zipfile.ZipFile(sys.argv[1]) as z:
 assert z.testzip() is None
 rows=[json.loads(line) for line in z.read('manifest.jsonl').splitlines()]
 assert len(rows)==1 and rows[0]['version']==2
 row=rows[0]
 assert hashlib.sha256(z.read(row['image'])).hexdigest()==row['sha256']
 assert hashlib.sha256(z.read(row['before']['image'])).hexdigest()==row['before']['sha256']
 assert row['before']['metadata']['frameId']=='before'
 assert row['labels'][0]['origin']=='model'
 assert len(z.namelist())==3
 print('ZIP64 verified')`,path],{encoding:'utf8'});
    expect(checked.trim()).toBe('ZIP64 verified');
  }finally{await snapshot.release();}
});

it('deduplicates snapshot pixels across sessions and warns about every retained source on deletion',async()=>{
  const a=createCollectionSession(board,'A');await upload('a',1);
  const b=createCollectionSession(board,'B');await upload('b',1);
  const dataset=await createCollectionDataset(board,{name:'Beide',sessionIds:[a.id,b.id]});
  expect(dataset.images).toBe(1);
  expect(datasetImages(board,dataset.id)[0].image.sources).toHaveLength(2);
  expect(collectionDeletionPreview(board,a.id).datasets.map(d=>d.id)).toEqual([dataset.id]);
  expect(collectionDeletionPreview(board,b.id).datasets.map(d=>d.id)).toEqual([dataset.id]);
});

it('corrects a chosen secondary camera without transplanting its image coordinates to the primary view',async()=>{
  const session=createCollectionSession(board,'Perspektiven');await upload('dart',1,'camera-a');await upload('dart',2,'camera-b');
  const secondary=collectionImages(board,session.id).images.find(i=>i.cameraId==='camera-b')!;
  const score=scoreFromBoardCoords(540000,500000);
  recordTrainingCorrection({id:'dart',x:540000,y:500000,score},board,[0.54,0.5],secondary.id);
  const images=collectionImages(board,session.id).images;
  expect(images.find(i=>i.cameraId==='camera-b')!.labels[0]).toMatchObject({image:[0.54,0.5],origin:'manual'});
  expect(images.find(i=>i.cameraId==='camera-a')!.labels[0]).toMatchObject({image:[0.5,0.5],origin:'model',scoreOrigin:'manual'});
});


it('pauses on low disk without evicting any original, including after a server restart',async()=>{
 const session=createCollectionSession(board,'Speicher');await upload('original',1);
 const original=collectionImages(board,session.id).images[0];
 disk.available=0;
 const next=reserve('full')!;reserveTrainingUpload(next.token);
 await expect(finishTrainingUpload(next.token,frame('full-camera-a'),png(2))).rejects.toMatchObject({status:507});
 expect(collectionSession(session.id,board)).toMatchObject({state:'paused',images:1});
 expect(await imageBytes(original.id,board)).toEqual(png(1));
 closeTrainingDatabase();expect(collectionSession(session.id,board)).toMatchObject({state:'paused',images:1});
 expect(await imageBytes(original.id,board)).toEqual(png(1));
});

it('retains a separate unknown-position target for every dart sharing a late camera frame',async()=>{
 const session=createCollectionSession(board,'Verspätet');
 for(const id of ['one','two']){
  const request=beginCollectionCapture(board,{throwId:id,dartId:id,matchId:'match',visitId:'visit',kind:'detected',
   cameraId:'camera-b',cameraName:'B',frameId:'shared',tipIndex:null})!;
  dropTrainingUpload(request.beforeToken);reserveTrainingUpload(request.token);
  await finishTrainingUpload(request.token,frame('shared'),png(3));
 }
 const images=collectionImages(board,session.id).images;
 expect(images).toHaveLength(1);expect(images[0].throwIds).toEqual(['one','two']);
 expect(images[0].labels.filter(l=>l.dartId).map(l=>l.dartId)).toEqual(['one','two']);
 recordTrainingCorrection({id:'two',x:930000,y:500000,score:scoreFromBoardCoords(930000,500000)},board);
 expect(collectionImage(images[0].id,board).labels.find(l=>l.dartId==='two')).toMatchObject({label:'miss',points:0,image:null,scoreOrigin:'manual'});
});


it('physically releases the old BLOB database when its last unmigrated source session is explicitly deleted',async()=>{
 const legacy=new DatabaseSync(join(directory,'training.sqlite'));
 legacy.exec('CREATE TABLE samples (dartId TEXT PRIMARY KEY,boardKey TEXT,capturedAt INTEGER,sample TEXT,metadata TEXT,image BLOB)');
 const metadata={modelKey:'s_960',modelSize:960,lensCalibration:0,homography:[1e6,0,0,0,1e6,0,0,0,1],tip:[0.5,0.5]};
 legacy.prepare('INSERT INTO samples VALUES (?,?,?,?,?,?)').run('old',board,1,JSON.stringify({dartId:'old',predicted:{x:500000,y:500000,label:'DB'}}),JSON.stringify(metadata),png(1));legacy.close();
 const session=collectionStatus(board).sessions[0];
 const preview=collectionDeletionPreview(board,session.id);
 await expect(deleteCollectionSession(board,session.id,preview.revision,false)).rejects.toThrow();
 expect(existsSync(join(directory,'training.sqlite'))).toBe(true);
 const result=await deleteCollectionSession(board,session.id,preview.revision,true);
 expect(result.releasedBytes).toBeGreaterThan(0);expect(existsSync(join(directory,'training.sqlite'))).toBe(false);
 expect(collectionStatus(board).sessions).toHaveLength(0);
});


it('recovers a reached goal as paused when restart interrupts its remaining camera uploads',async()=>{
 const session=createCollectionSession(board,'Neustart am Ziel',{mode:'additional',count:1});
 const first=reserve('last','camera-a')!;reserve('last','camera-b');
 reserveTrainingUpload(first.token);await finishTrainingUpload(first.token,frame('last-camera-a'),png(1));
 expect(collectionSession(session.id,board).state).toBe('finishing');
 closeTrainingDatabase();
 expect(collectionSession(session.id,board)).toMatchObject({state:'paused',images:1,throws:1,goal:{remaining:0}});
 expect(reserve('after-restart')).toBeNull();
});

it('reuses bounded status queries and invalidates counters after score edits, exclusions and clearing',async()=>{
 const session=createCollectionSession(board,'Cached');await upload('cached',1,'camera-a');await upload('cached',2,'camera-b');
 const initial=collectionStatus(board);expect(initial).toMatchObject({images:2,throws:1,automatic:2,manual:0});
 initial.sessions[0].images=-100;
 const prepare=vi.spyOn(DatabaseSync.prototype,'prepare');
 expect(collectionStatus(board).images).toBe(2);expect(collectionSession(session.id,board).images).toBe(2);
 expect(prepare).not.toHaveBeenCalled();
 recordTrainingCorrection({id:'cached',x:540000,y:500000,score:scoreFromBoardCoords(540000,500000)},board);
 prepare.mockClear();expect(collectionStatus(board)).toMatchObject({images:2,automatic:0,manual:2});
 expect(prepare.mock.calls).toHaveLength(3);
 const image=collectionImages(board,session.id).images[0];
 reviseCollectionImage(board,image.id,{revision:image.revision,eventId:'exclude-cached',action:'exclude'});
 expect(collectionSession(session.id,board)).toMatchObject({images:2,manual:1,excluded:1});
 const plan=collectionDeletionPreview(board,session.id);await clearCollectionSession(board,session.id,plan.revision,true);
 expect(collectionStatus(board)).toMatchObject({images:0,throws:0,bytes:0,automatic:0,manual:0});
 prepare.mockRestore();
});

it('freezes all export batches before archive awaits and pins both after/before originals until release',async()=>{
 const session=createCollectionSession(board,'Large snapshot');
 const request=beginCollectionCapture(board,{throwId:'first',dartId:'first',matchId:'match',visitId:'visit',kind:'detected',
  cameraId:'camera-a',cameraName:'A',frameId:'after',tipIndex:0})!;
 reserveTrainingUpload(request.token);await finishTrainingUpload(request.token,frame('after'),png(1));
 reserveTrainingUpload(request.beforeToken);await finishTrainingUpload(request.beforeToken,frame('before'),png(0));
 const original=collectionImages(board,session.id).images[0];
 const database=new DatabaseSync(join(directory,'training-collections.sqlite'));
 const clone=database.prepare(`INSERT INTO capture_images SELECT ?,sessionId,boardKey,cameraId,?,role,hash,legacyId,
   json_set(json,'$.id',?,'$.frameId',?) FROM capture_images WHERE id=?`);
 database.exec('BEGIN');
 for(let index=0;index<520;index++) {
  const id='batch-'+index;clone.run(id,id,id,id,original.id);
  database.prepare('INSERT INTO capture_before_links VALUES (?,?)').run(id,original.beforeImage!.id);
 }
 database.exec('COMMIT');database.close();
 closeTrainingDatabase();
 const pending=collectionExport(board,'session',session.id);
 await Promise.resolve(); // Export has frozen metadata and yielded for its first archive hash.
 reviseCollectionImage(board,'batch-519',{revision:0,eventId:'during-export',action:'empty'});
 const snapshot=await pending;
 expect(snapshot.images).toHaveLength(521);
 expect(snapshot.images.find(entry=>entry.image.id==='batch-519')!.image).toMatchObject({review:'automatic',emptyConfirmed:false});
 expect(snapshot.images.every(entry=>entry.beforeImage?.id===original.beforeImage!.id)).toBe(true);
 const plan=collectionDeletionPreview(board,session.id);await deleteCollectionSession(board,session.id,plan.revision,true);
 expect(readdirSync(join(directory,'training-archive')).filter(name=>name.endsWith('.png'))).toHaveLength(2);
 await snapshot.release();
 expect(readdirSync(join(directory,'training-archive')).filter(name=>name.endsWith('.png'))).toHaveLength(0);
});

it('invalidates committed image counts even when applying a saved correction subsequently fails',async()=>{
 const session=createCollectionSession(board,'Partial upload');
 registerCapture(board,session.id,{throwId:'partial',matchId:'match',visitId:'visit',kind:'detected'});
 const score=scoreFromBoardCoords(540000,500000);
 recordCollectionCorrection(board,'partial',{x:540000,y:500000,label:score.label,points:score.points});
 expect(collectionStatus(board).images).toBe(0);
 const database=new DatabaseSync(join(directory,'training-collections.sqlite'));
 database.exec(`CREATE TRIGGER reject_revision BEFORE INSERT ON capture_revisions BEGIN SELECT RAISE(ABORT,'revision failure'); END`);
 await expect(saveCapture({board,sessionId:session.id,imageId:'partial-image',throwId:'partial',dartId:'partial',matchId:'match',visitId:'visit',
  cameraId:'camera',cameraName:'Camera',frameId:'partial',role:'after',afterId:null,kind:'detected',tipIndex:0,
  geometry:frame('partial') as unknown as SaveCapture['geometry']},png(1))).rejects.toThrow(/revision failure/);
 expect(database.prepare("SELECT count(*) AS n FROM capture_images WHERE role='after'").get()!.n).toBe(1);
 expect(collectionStatus(board)).toMatchObject({images:1,throws:1,automatic:1});
 database.close();
});

it('invalidates prior successful revisions when a later camera correction fails',async()=>{
 const session=createCollectionSession(board,'Partial camera correction');await upload('partial',1,'camera-a');await upload('partial',2,'camera-b');
 expect(collectionStatus(board)).toMatchObject({images:2,manual:0,automatic:2});
 const database=new DatabaseSync(join(directory,'training-collections.sqlite'));
 const ordered=database.prepare("SELECT i.id FROM capture_images i JOIN capture_links l ON l.imageId=i.id WHERE l.dartId=? AND i.boardKey=? AND i.role='after'").all('partial',board);
 database.exec(`CREATE TABLE blocked_revision (imageId TEXT);
  CREATE TRIGGER reject_second_revision BEFORE INSERT ON capture_revisions
  WHEN NEW.imageId=(SELECT imageId FROM blocked_revision LIMIT 1) BEGIN SELECT RAISE(ABORT,'second camera failure'); END`);
 database.prepare('INSERT INTO blocked_revision VALUES (?)').run(String(ordered[1].id));
 const score=scoreFromBoardCoords(540000,500000);
 expect(()=>recordCollectionCorrection(board,'partial',{x:540000,y:500000,label:score.label,points:score.points})).toThrow(/second camera failure/);
 expect(collectionSession(session.id,board)).toMatchObject({images:2,manual:1,automatic:1});
 database.close();
});

it('invalidates session state if changing the board selection fails after pausing recording',()=>{
 const first=createCollectionSession(board,'First'),second=createCollectionSession(board,'Second');
 expect(collectionStatus(board).recording).toBe(true);
 const database=new DatabaseSync(join(directory,'training-collections.sqlite'));
 database.exec(`CREATE TRIGGER reject_selection BEFORE INSERT ON capture_boards BEGIN SELECT RAISE(ABORT,'selection failure'); END`);
 expect(()=>selectCollectionSession(board,first.id)).toThrow(/selection failure/);
 expect(collectionStatus(board)).toMatchObject({activeSessionId:second.id,recording:false});
 expect(collectionSession(second.id,board).state).toBe('paused');
 database.close();
});
