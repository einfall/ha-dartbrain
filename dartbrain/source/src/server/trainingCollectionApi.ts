import type { IncomingMessage,ServerResponse } from 'node:http';
import type { CaptureGoal } from '../shared/collection';
import { InputError } from './effectAssets';
import { readLimited } from './effectImport';
import { ensureBoardKey } from './dartbrainBoard';
import { isWebSocketOriginAllowed } from './websocketOrigin';
import { CONFIG } from './config';
import { cancelTrainingSession,clearTrainingFailure,bindCollectionBoard,diagnosticCaptureStatus,trainingStatus } from './trainingStore';
import { requestDiagnosticCapture,requestMissedTrainingCapture,refreshTrainingScorers } from './scoringDevices';
import { collectionDatasetPreview,collectionDeletionPreview,collectionExport,collectionHistory,collectionImage,collectionImages,
  createCollectionDataset,createCollectionSession,clearCollectionSession,deleteCollectionSession,pauseCollectionSession,resumeCollectionSession,
  reviseCollectionImage,selectCollectionSession } from './trainingCollection';
import { sendTrainingZip } from './trainingExport';

async function body(req:IncomingMessage):Promise<Record<string,unknown>> {
  try {const value=JSON.parse((await readLimited(req,128*1024)).toString());if(!value||typeof value!=='object'||Array.isArray(value))throw 0;return value;}
  catch {throw new InputError('Ungültige JSON-Anfrage.');}
}
const json=(res:ServerResponse,value:unknown)=>{res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(value));};

/** Called after operator, trusted-browser or board-bound playing-display authorization. */
export async function handleCollectionApi(req:IncomingMessage,res:ServerResponse,path:string,url:URL):Promise<boolean> {
  if(!/^\/training\/(status|sessions|images|datasets|capture)(?:\/|$)/.test(path))return false;
  if(!isWebSocketOriginAllowed(req,CONFIG.server.allowedOrigins))throw new InputError('Ursprung der Anfrage nicht erlaubt.',403);
  if(req.method!=='GET'&&req.headers['content-type']?.split(';')[0].trim()!=='application/json')throw new InputError('JSON-Anfrage erwartet.',415);
  const board=ensureBoardKey(req,res);
  const parts=path.split('/').filter(Boolean);
  if(parts.slice(2).some(p=>!/^[A-Za-z0-9_-]{1,120}$/.test(p)))throw new InputError('Ungültige Sammlung-ID.');
  const section=parts[1],id=parts[2],action=parts[3];
  if(section==='status'&&req.method==='GET')json(res,trainingStatus(board));
  else if(section==='sessions'&&!id&&req.method==='POST') {
    const input=await body(req);createCollectionSession(board,input.name,input.goal as CaptureGoal|undefined);clearTrainingFailure(board);
    bindCollectionBoard(board);refreshTrainingScorers();json(res,trainingStatus(board));
  } else if(section==='sessions'&&id&&action==='select'&&req.method==='POST') {
    selectCollectionSession(board,id);bindCollectionBoard(board);refreshTrainingScorers();json(res,trainingStatus(board));
  } else if(section==='sessions'&&id&&(action==='pause'||action==='resume')&&req.method==='POST') {
    if(action==='pause')pauseCollectionSession(board,id);
    else {const input=await body(req);resumeCollectionSession(board,id,input.goal as CaptureGoal);clearTrainingFailure(board);}
    bindCollectionBoard(board);refreshTrainingScorers();json(res,trainingStatus(board));
  } else if(section==='sessions'&&id&&action==='images'&&req.method==='GET')
    json(res,collectionImages(board,id,Number(url.searchParams.get('offset')??0),Number(url.searchParams.get('limit')??40)));
  else if(section==='sessions'&&id&&action==='delete-preview'&&req.method==='GET')json(res,collectionDeletionPreview(board,id));
  else if(section==='sessions'&&id&&((!action&&req.method==='DELETE')||(action==='clear'&&req.method==='POST'))) {
    const input=await body(req);const removed=await (action==='clear'?clearCollectionSession:deleteCollectionSession)(board,id,input.revision,input.confirmed);
    cancelTrainingSession(board,id);
    bindCollectionBoard(board);refreshTrainingScorers();json(res,{...removed,status:trainingStatus(board)});
  } else if(section==='images'&&id&&!action&&req.method==='GET')json(res,collectionImage(id,board));
  else if(section==='images'&&id&&action==='history'&&req.method==='GET')json(res,collectionHistory(board,id));
  else if(section==='images'&&id&&!action&&req.method==='PATCH')json(res,reviseCollectionImage(board,id,await body(req)));
  else if(section==='datasets'&&!id&&req.method==='POST')json(res,await createCollectionDataset(board,await body(req)));
  else if(section==='datasets'&&id==='preview'&&req.method==='POST') {
    const input=await body(req);json(res,await collectionDatasetPreview(board,input.sessionIds as string[]));
  } else if((section==='sessions'||section==='datasets')&&id&&action==='export'&&req.method==='GET') {
    const snapshot=await collectionExport(board,section==='sessions'?'session':'dataset',id);
    try {await sendTrainingZip(res,snapshot.images,id);}finally{await snapshot.release();}
  } else if (section === 'capture' && id?.startsWith('diagnostic_') && !action && req.method === 'GET') {
    json(res, diagnosticCaptureStatus(board, id));
  } else if(section==='capture'&&!id&&req.method==='POST') {
    const input=await body(req);
    if (input.turn !== undefined) {
      if (typeof input.turn !== 'string' || input.turn.length > 200 || (input.kind !== 'missed' && input.kind !== 'duplicate'))
        throw new InputError('Ungültige Anfrage für die Wurfdiagnose.');
      try { json(res, requestDiagnosticCapture(board, input.turn, input.kind)); }
      catch(error) { throw new InputError(error instanceof Error ? error.message : 'Keine Kameraaufnahme möglich.', 409); }
      return true;
    }
    if(input.kind!=='missed'&&input.kind!=='empty')throw new InputError('Bitte Wurfbild oder Leerbild wählen.');
    try {json(res,requestMissedTrainingCapture(board,input.kind));}
    catch(error){throw new InputError(error instanceof Error?error.message:'Keine Kameraaufnahme möglich.',409);}
  } else throw new InputError('Unbekannte Sammlungsaktion oder Methode.',405);
  return true;
}
