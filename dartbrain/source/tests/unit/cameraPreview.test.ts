import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { clearCameraPreviews, handleCameraPreview, registerCameraPreview } from '../../src/server/cameraPreview';
import { InputError } from '../../src/server/effectAssets';

let server: Server, url: string;
const cookie = 'a'.repeat(64), board = createHash('sha256').update(cookie).digest('hex');
const jpeg = Buffer.from([255,216,1,2,255,217]);
const headers = {'Content-Type':'image/jpeg'};
beforeEach(async () => {
  clearCameraPreviews();
  server=createServer((req,res)=>{void handleCameraPreview(req,res,req.url!).catch(error=>{
    res.writeHead(error instanceof InputError?error.status:500).end();
  });});
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  url='http://127.0.0.1:'+(server.address() as {port:number}).port;
});
afterEach(async()=>{vi.restoreAllMocks();clearCameraPreviews();await new Promise<void>(resolve=>server.close(()=>resolve()));});
function grant(valid=()=>true,uploadValid=()=>true,camera='phone') {
  const id=randomUUID();registerCameraPreview(id,board,camera,valid,uploadValid);return '/camera-preview/'+id;
}
const upload=(path:string,body:Buffer=jpeg)=>fetch(url+path,{method:'POST',headers,body:new Uint8Array(body)});
const read=(path:string)=>fetch(url+path,{headers:{Cookie:'dartbrain_board='+cookie}});
it('allows one bounded upload and serves it only to the same still-authorised board',async()=>{
  let valid=true;const path=grant(()=>valid);
  expect((await upload(path)).status).toBe(204);
  expect((await upload(path)).status).toBe(409);
  expect((await fetch(url+path)).status).toBe(403);
  expect((await fetch(url+path,{headers:{Cookie:'dartbrain_board='+'b'.repeat(64)}})).status).toBe(403);
  const response=await read(path);expect(response.status).toBe(200);expect(response.headers.get('cache-control')).toBe('no-store');
  expect(Buffer.from(await response.arrayBuffer())).toEqual(jpeg);
  valid=false;expect((await read(path)).status).toBe(404);
});
it('rejects invalid JPEG, oversized uploads, wrong origin and expired or revoked grants',async()=>{
  expect((await upload(grant(),Buffer.from('bad'))).status).toBe(400);
  expect((await upload(grant(),Buffer.alloc(2*1024*1024+1))).status).toBe(413);
  expect((await upload(grant(()=>true,()=>false))).status).toBe(409);
  const path=grant();
  expect((await fetch(url+path,{method:'POST',headers:{...headers,Origin:'https://other.invalid'},body:jpeg})).status).toBe(403);
  const now=Date.now();vi.spyOn(Date,'now').mockReturnValue(now+21000);
  expect((await read(path)).status).toBe(404);
});
it('retains at most two frames per camera without crossing camera ownership',async()=>{
  const a=grant(),b=grant();expect((await upload(a)).status).toBe(204);expect((await upload(b)).status).toBe(204);
  const c=grant();expect((await upload(c)).status).toBe(204);
  expect((await read(a)).status).toBe(404);expect((await read(b)).status).toBe(200);expect((await read(c)).status).toBe(200);
  const other=grant(()=>true,()=>true,'usb');expect((await upload(other)).status).toBe(204);expect((await read(c)).status).toBe(200);
});
