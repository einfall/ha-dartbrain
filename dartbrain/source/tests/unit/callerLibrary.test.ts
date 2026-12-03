import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout } from 'node:timers/promises';
import { importCallerZip, listCallerLibrary, getCallerManifest, readCallerFile, deleteCallerPack,
  exportCallerPacks, restoreCallerPacks, resetCallerLibraryForTests, startCallerDownload } from '../../src/server/callers/library';
import { inspectCallerAudio } from '../../src/server/callers/audio';
import { readCallerZip, writeCallerZip, type ZipEntry } from '../../src/server/callers/zip';
import { callerCsv, triggersForFile } from '../../src/server/callers/triggers';
import type { CallerJob } from '../../src/shared/callerLibrary';

const download = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock('../../src/server/callers/download', () => ({ downloadCallerFile: (...args: unknown[]) => download.run(...args) }));
let temporary: string;
const previous = process.env.DARTBRAIN_DATA_DIR;
function wav(seed = 1): Buffer {
  const data = Buffer.alloc(108); data.write('RIFF'); data.writeUInt32LE(100, 4); data.write('WAVEfmt ',8);
  data.writeUInt32LE(16,16); data.writeUInt16LE(1,20); data.writeUInt16LE(1,22); data.writeUInt32LE(8000,24);
  data.writeUInt32LE(16000,28); data.writeUInt16LE(2,32); data.writeUInt16LE(16,34); data.write('data',36); data.writeUInt32LE(64,40);
  data[44] = seed; return data;
}
async function zip(entries: ZipEntry[]) {
  async function* values() { yield* entries; }
  const chunks: Buffer[] = []; for await (const chunk of writeCallerZip(values())) chunks.push(chunk);
  return Buffer.concat(chunks);
}
async function settled(job: CallerJob) {
  for (let count = 0; count < 2000 && ['running','queued'].includes(job.status); count++) await setTimeout(1);
  return job;
}
async function installed(id = 'test', data = wav()) {
  const job = await settled(await importCallerZip(await zip([{ name: '180.wav', data }]), { id, name: 'Teststimme' }));
  expect(job.status).toBe('completed'); return getCallerManifest(id);
}
beforeEach(async () => {
  temporary = await mkdtemp(join(tmpdir(), 'dartbrain-callers-'));
  process.env.DARTBRAIN_DATA_DIR = temporary; resetCallerLibraryForTests(); download.run.mockReset();
});
afterEach(async () => {
  resetCallerLibraryForTests();
  if (previous === undefined) delete process.env.DARTBRAIN_DATA_DIR; else process.env.DARTBRAIN_DATA_DIR = previous;
  await rm(temporary, { recursive: true, force: true });
});

describe('persistent local caller library', () => {
  it('creates exactly the ten catalog sources and lists only metadata until a manifest is requested', async () => {
    expect((await listCallerLibrary()).callers.map(entry => entry.source.id)).toEqual([
      'russ_bray','shorty','bayrisch','lothar','georgeno','haulpinks','male_english','daniel_de','vicki_de','hannah_at',
    ]);
    const manifest = await installed();
    const summary = (await listCallerLibrary()).callers.find(entry => entry.source.id === 'test')!.manifest!;
    expect(summary).toMatchObject({ fileCount: 1, totalBytes: 108 });
    expect(summary).not.toHaveProperty('files'); expect(summary).not.toHaveProperty('triggers');
    expect(manifest.triggers['180']).toEqual([manifest.files[0].id]);
    const sources = JSON.parse(await readFile(join(temporary,'sounds/callers/caller_sources.json'),'utf8'));
    expect(sources.callers).toHaveLength(11);
  });

  it('persists valid local audio and assignments across process cache reset, and removes upload archives', async () => {
    const before = await installed(); resetCallerLibraryForTests();
    const after = await getCallerManifest('test'); expect(after).toEqual(before);
    expect((await readCallerFile('test', before.files[0].id)).data).toEqual(wav());
    expect((await readdir(join(temporary,'sounds/callers'))).some(name => name.startsWith('.upload-') || name.startsWith('.staging-'))).toBe(false);
    await expect(readCallerFile('test','../../secret')).rejects.toThrow();
    await deleteCallerPack('test');
    await expect(getCallerManifest('test')).rejects.toThrow();
    expect((await listCallerLibrary()).callers.some(entry => entry.source.id === 'test')).toBe(false);
  });

  it('keeps the previous functional package when a replacement is invalid or loses trigger coverage', async () => {
    const before = await installed();
    const invalid = await settled(await importCallerZip(await zip([{ name:'180.mp3',data:Buffer.from('<html>not an audio file</html>') }]),{id:'test'}));
    expect(invalid.status).toBe('error'); expect(await getCallerManifest('test')).toEqual(before);
    const incomplete = await settled(await importCallerZip(await zip([{name:'1.wav',data:wav(2)}]),{id:'test'}));
    expect(incomplete.status).toBe('error'); expect(await getCallerManifest('test')).toEqual(before);
    expect((await readCallerFile('test', before.files[0].id)).data).toEqual(wav());
  });

  it('replaces atomically and keeps an already queued immutable clip playable after replacement and restart', async () => {
    const old = await installed(); const next = await installed('test',wav(2));
    expect(next.revision).not.toBe(old.revision); expect(next.files[0].id).not.toBe(old.files[0].id);
    expect((await readCallerFile('test', old.files[0].id)).data).toEqual(wav());
    resetCallerLibraryForTests();
    expect((await readCallerFile('test', old.files[0].id)).data).toEqual(wav());
    expect((await readCallerFile('test', next.files[0].id)).data).toEqual(wav(2));
  });

  it('imports the real ADC nested ZIP / semicolon CSV naming convention with multiple aliases', async () => {
    const inner = await zip([{name:'voice/AM-00000_0_mono.mp3',data:wav(1)},{name:'voice/AM-00001_1_mono.mp3',data:wav(2)}]);
    const archive = await zip([{name:'voice.zip',data:inner},{name:'template.csv',data:Buffer.from('180;;\n"Du brauchst noch";you_require;checkout\n')}]);
    const job = await settled(await importCallerZip(archive,{id:'adc',name:'ADC-Test'})); expect(job.status).toBe('completed');
    const manifest = await getCallerManifest('adc');
    expect(manifest.triggers['180']).toHaveLength(1); expect(manifest.triggers.you_require).toHaveLength(1);
    expect(manifest.triggers.checkout).toEqual(manifest.triggers.you_require);
    expect(callerCsv('"A; B";gameon;\n')).toEqual([['A; B','gameon','']]);
    expect(triggersForFile('gameshot and the match.mp3')).toEqual(['matchshot']);
    expect(triggersForFile('s20+3.wav')).toEqual(['s20']);
    expect(triggersForFile('miss_3rd_dart.mp3')).toEqual(['miss_3rd_dart','busted']);
  });

  it('continues past missing and soft-404 HTML URL probes but refuses transient failures or lost old sounds', async () => {
    download.run.mockImplementation(async (raw: string) => {
      const name = decodeURIComponent(new URL(raw).pathname.split('/').pop()!);
      if (name === '180.mp3') return wav();
      if (name === 'outside.mp3') return Buffer.from('<html>missing</html>');
      return null;
    });
    const first = await settled(await startCallerDownload('russ_bray'));
    expect(first.status).toBe('completed'); expect(first.missing).toBeGreaterThan(180); expect(first.errors.some(error=>error.includes('outside.mp3'))).toBe(true);
    const old = await getCallerManifest('russ_bray');
    download.run.mockRejectedValue(new Error('temporary provider failure'));
    expect((await settled(await startCallerDownload('russ_bray'))).status).toBe('error');
    expect(await getCallerManifest('russ_bray')).toEqual(old);
    download.run.mockResolvedValue(null);
    expect((await settled(await startCallerDownload('russ_bray'))).status).toBe('error');
    expect(await getCallerManifest('russ_bray')).toEqual(old);
  });

  it('exports a portable local-only ZIP and restores settings metadata and sounds after validation', async () => {
    const before = await installed(); const chunks:Buffer[]=[];
    for await(const chunk of exportCallerPacks(undefined,[{name:'caller-settings.json',data:Buffer.from('{"enabled":true}') }]))chunks.push(chunk);
    const archive=Buffer.concat(chunks);
    await deleteCallerPack('test'); let settings='';
    const result=await restoreCallerPacks(archive,{validateExtra:entries=>{settings=entries.find(entry=>entry.name==='caller-settings.json')!.data.toString();}});
    expect(result).toEqual({imported:1});expect(settings).toBe('{"enabled":true}');
    expect((await getCallerManifest('test')).triggers).toEqual(before.triggers);
    expect((await readCallerFile('test',before.files[0].id)).data).toEqual(wav());
    const existing = await getCallerManifest('test');
    await expect(restoreCallerPacks(archive,{validateExtra:()=>{throw new Error('invalid settings');}})).rejects.toThrow('invalid settings');
    expect(await getCallerManifest('test')).toEqual(existing);
  });

  it('validates replacement coverage for every voice before publishing any voice in a bundle', async () => {
    await installed('first', wav(2));
    const limited = await settled(await importCallerZip(await zip([{ name: '1.wav', data: wav(2) }]), { id: 'second', name: 'Zweite Stimme' }));
    expect(limited.status).toBe('completed');
    const chunks: Buffer[] = [];
    for await (const chunk of exportCallerPacks(['first', 'second'])) chunks.push(chunk);
    const archive = Buffer.concat(chunks);
    await deleteCallerPack('first'); await deleteCallerPack('second');
    const first = await installed('first', wav(1)), second = await installed('second', wav(1));
    await expect(restoreCallerPacks(archive)).rejects.toThrow('weniger Zuordnungen');
    expect(await getCallerManifest('first')).toEqual(first);
    expect(await getCallerManifest('second')).toEqual(second);
    expect((await readCallerFile('first', first.files[0].id)).data).toEqual(wav(1));
    expect((await readCallerFile('second', second.files[0].id)).data).toEqual(wav(1));
  });
});

describe('bounded ZIP and audio validation', () => {
  it('rejects traversal, symlinks, CRC corruption and nested ZIP bombs without extracting paths', async () => {
    const valid=await zip([{name:'aa/evil.wav',data:wav()}]);
    const traversal=Buffer.from(valid);let at=0;while((at=traversal.indexOf('aa/evil.wav',at))>=0){traversal.write('../evil.wav',at);at+=11;}
    await expect(readCallerZip(traversal)).rejects.toThrow('Dateiname');
    const linked=Buffer.from(valid), central=linked.indexOf(Buffer.from([0x50,0x4b,0x01,0x02]));linked.writeUInt32LE((0xa1ff<<16)>>>0,central+38);
    await expect(readCallerZip(linked)).rejects.toThrow('verlinkte');
    const bad=Buffer.from(valid), payload=30+bad.readUInt16LE(26);bad[payload+5]^=1;
    await expect(readCallerZip(bad)).rejects.toThrow('Prüfsumme');
    const huge=Buffer.from(valid);huge.writeUInt32LE(9*1024*1024,central+24);
    await expect(readCallerZip(huge)).rejects.toThrow('Entpackgrenze');
    const nested=await zip([{name:'one.zip',data:await zip([{name:'two.zip',data:valid}])}]);
    expect((await settled(await importCallerZip(nested,{id:'nested'}))).status).toBe('error');
  });
  it('requires real bounded WAV chunks or complete consecutive MPEG frames',()=>{
    expect(inspectCallerAudio(wav())).toEqual({extension:'wav',mime:'audio/wav'});
    expect(()=>inspectCallerAudio(Buffer.from('ID3\0\0\0\0\0\0\0'))).toThrow();
    const corrupt=wav();corrupt.writeUInt32LE(100000,40);expect(()=>inspectCallerAudio(corrupt)).toThrow();
    const frame=Buffer.alloc(417);frame.set([0xff,0xfb,0x90,0x64]);
    expect(inspectCallerAudio(Buffer.concat([frame,frame])).extension).toBe('mp3');
    const ape = Buffer.alloc(32); ape.write('APETAGEX'); ape.writeUInt32LE(2000,8); ape.writeUInt32LE(32,12);
    expect(inspectCallerAudio(Buffer.concat([frame,frame,ape])).extension).toBe('mp3');
    const brokenTag = Buffer.from(ape); brokenTag.writeUInt32LE(999,12);
    expect(()=>inspectCallerAudio(Buffer.concat([frame,frame,brokenTag]))).toThrow();
    expect(()=>inspectCallerAudio(Buffer.concat([frame,frame.subarray(0,100)]))).toThrow();
    expect(()=>inspectCallerAudio(Buffer.concat([frame,frame,Buffer.from('<html>')]))).toThrow();
  });
});
