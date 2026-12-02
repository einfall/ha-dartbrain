import type { ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32 } from 'node:zlib';
import type { CollectionExportImage } from './trainingCollection';
import { readArchive } from './trainingArchive';

/** Stored ZIP64: PNG bytes remain untouched, and exports do not buffer an entire collection. */
export async function* trainingZip(images:CollectionExportImage[]):AsyncGenerator<Buffer> {
  let offset=0n;
  const central:Buffer[]=[];
  let entries=0n;
  async function* entry(name:string,source:AsyncIterable<Buffer>):AsyncGenerator<Buffer> {
    const filename=Buffer.from(name);
    const start=offset;
    const header=Buffer.alloc(30+filename.length+20);
    header.writeUInt32LE(0x04034b50);header.writeUInt16LE(45,4);header.writeUInt16LE(0x808,6);
    header.writeUInt32LE(0xffffffff,18);header.writeUInt32LE(0xffffffff,22);
    header.writeUInt16LE(filename.length,26);header.writeUInt16LE(20,28);filename.copy(header,30);
    header.writeUInt16LE(1,30+filename.length);header.writeUInt16LE(16,32+filename.length);
    offset+=BigInt(header.length);yield header;
    let crc=0,size=0n;
    for await(const bytes of source) {crc=crc32(bytes,crc);size+=BigInt(bytes.length);offset+=BigInt(bytes.length);yield bytes;}
    const descriptor=Buffer.alloc(24);descriptor.writeUInt32LE(0x08074b50);descriptor.writeUInt32LE(crc,4);
    descriptor.writeBigUInt64LE(size,8);descriptor.writeBigUInt64LE(size,16);offset+=24n;yield descriptor;
    const directory=Buffer.alloc(46+filename.length+28);
    directory.writeUInt32LE(0x02014b50);directory.writeUInt16LE(45,4);directory.writeUInt16LE(45,6);directory.writeUInt16LE(0x808,8);
    directory.writeUInt32LE(crc,16);directory.writeUInt32LE(0xffffffff,20);directory.writeUInt32LE(0xffffffff,24);
    directory.writeUInt16LE(filename.length,28);directory.writeUInt16LE(28,30);directory.writeUInt32LE(0xffffffff,42);
    filename.copy(directory,46);const extra=46+filename.length;
    directory.writeUInt16LE(1,extra);directory.writeUInt16LE(24,extra+2);
    directory.writeBigUInt64LE(size,extra+4);directory.writeBigUInt64LE(size,extra+12);directory.writeBigUInt64LE(start,extra+20);
    central.push(directory);entries++;
  }
  async function* manifest():AsyncGenerator<Buffer> {
    for(const item of images)yield Buffer.from(JSON.stringify({format:'dartbrain-training',version:2,...item.image,
      image:'images/'+item.image.id+'.png',sha256:item.hash,
      ...(item.beforeHash&&{before:{image:'before/'+item.image.id+'.png',sha256:item.beforeHash,
        metadata:item.beforeImage?.geometry,capturedAt:item.beforeImage?.capturedAt}})})+'\n');
  }
  async function* photo(hash:string):AsyncGenerator<Buffer> {yield await readArchive(hash);}
  yield* entry('manifest.jsonl',manifest());
  for(const image of images) {
    yield* entry('images/'+image.image.id+'.png',photo(image.hash));
    if(image.beforeHash)yield* entry('before/'+image.image.id+'.png',photo(image.beforeHash));
  }
  const directoryOffset=offset;
  for(const record of central){offset+=BigInt(record.length);yield record;}
  const directorySize=offset-directoryOffset;
  const end=Buffer.alloc(56);end.writeUInt32LE(0x06064b50);end.writeBigUInt64LE(44n,4);
  end.writeUInt16LE(45,12);end.writeUInt16LE(45,14);end.writeBigUInt64LE(entries,24);end.writeBigUInt64LE(entries,32);
  end.writeBigUInt64LE(directorySize,40);end.writeBigUInt64LE(directoryOffset,48);yield end;
  const locator=Buffer.alloc(20);locator.writeUInt32LE(0x07064b50);locator.writeBigUInt64LE(offset,8);locator.writeUInt32LE(1,16);yield locator;
  const classic=Buffer.alloc(22);classic.writeUInt32LE(0x06054b50);classic.writeUInt16LE(0xffff,8);classic.writeUInt16LE(0xffff,10);
  classic.writeUInt32LE(0xffffffff,12);classic.writeUInt32LE(0xffffffff,16);yield classic;
}
export async function sendTrainingZip(res:ServerResponse,images:CollectionExportImage[],id:string):Promise<void> {
  res.writeHead(200,{'Content-Type':'application/zip','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
    'Content-Disposition':'attachment; filename="dartbrain-training-'+id+'.zip"'});
  await pipeline(Readable.from(trainingZip(images)),res);
}
