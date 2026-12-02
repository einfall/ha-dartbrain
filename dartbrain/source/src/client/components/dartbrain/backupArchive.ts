import { MAX_BACKUP_BYTES, type BackupManifest, type ZipBackupManifest, type BackupMedia, type DartBrainBackup, type PortableBackup } from '../../../shared/backup';

// ZIP method 0 (stored). Audio, GIF and video are already compressed. Using Blob slices keeps
// working memory bounded by a stream chunk on both sides of the file picker.
const MANIFEST = 'dartbrain.json';
const PREVIOUS_MANIFEST = 'dartcounter.json';
const MAX_MEDIA = 24 * 1024 * 1024;
const MAX_ENTRIES = 257; // 128 rules, up to two assets per rule, plus the manifest.
const ZIP32 = 0xffffffff;
const LOCAL = 0x04034b50, CENTRAL = 0x02014b50, END = 0x06054b50;
const invalid = () => new Error('Ungültige oder beschädigte DartBrain-ZIP-Datei.');
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  let c = i;
  for (let bit = 0; bit < 8; bit++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  return c >>> 0;
});

async function checksum(blob: Blob): Promise<number> {
  const reader = blob.stream().getReader();
  let crc = -1;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      for (let i = 0; i < value.length; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ value[i]) & 255];
    }
  } finally { reader.releaseLock(); }
  return (crc ^ -1) >>> 0;
}

/** Backup files keep canonical URLs even when the UI runs through Home Assistant Ingress. */
export function canonicalBackupAssetUrl(url: string): string {
  const match = /^(?:\/api\/ingress\/[^/]+)?\/api\/(?:dartbrain|dartcounter)\/assets\/([a-f0-9]{64}(?:-[1-9]\d{0,9})?\.(?:gif|mp4|webm|mp3|m4a|ogg|wav))$/.exec(url);
  if (!match) throw invalid();
  return ['', 'api', 'dartbrain', 'assets', match[1]].join('/');
}

export function backupAssetRequestUrl(url: string): string {
  const name = canonicalBackupAssetUrl(url).split('/').at(-1)!;
  return '/api/dartbrain/assets/' + name;
}

function mediaPath({ url }: BackupMedia): string {
  return 'assets/' + canonicalBackupAssetUrl(url).split('/').at(-1)!;
}

export async function makeBackupArchive(manifest: ZipBackupManifest, load: (asset: BackupMedia) => Promise<Blob>): Promise<Blob> {
  const parts: BlobPart[] = [], directory: BlobPart[] = [];
  let offset = 0, directorySize = 0, count = 0;
  async function entry(path: string, blob: Blob) {
    if (blob.size > (path === MANIFEST ? MAX_BACKUP_BYTES : MAX_MEDIA)) throw new Error('Eine Sicherungsdatei überschreitet das Größenlimit.');
    const name = encoder.encode(path);
    const local = new DataView(new ArrayBuffer(30));
    const crc = await checksum(blob);
    local.setUint32(0, LOCAL, true);
    local.setUint16(4, 20, true);
    local.setUint16(12, 33, true); // 1980-01-01, valid DOS date
    local.setUint32(14, crc, true);
    local.setUint32(18, blob.size, true);
    local.setUint32(22, blob.size, true);
    local.setUint16(26, name.length, true);
    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, CENTRAL, true);
    central.setUint16(4, 20, true);
    // Local offsets 4..27 match central offsets 6..29.
    new Uint8Array(central.buffer).set(new Uint8Array(local.buffer, 4, 24), 6);
    central.setUint32(42, offset, true);
    parts.push(local.buffer, name, blob);
    directory.push(central.buffer, name);
    offset += 30 + name.length + blob.size;
    directorySize += 46 + name.length;
    count++;
    if (offset + directorySize + 22 >= ZIP32) throw new Error('Die Medien überschreiten das ZIP-Limit von 4 GiB. Erstelle eine Sicherung ohne Effektmedien.');
  }
  await entry(MANIFEST, new Blob([JSON.stringify(manifest)]));
  if (manifest.includesMedia) for (const asset of manifest.assets) {
    const path = mediaPath(asset);
    await entry(path, await load(asset));
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, END, true);
  end.setUint16(8, count, true);
  end.setUint16(10, count, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...directory, end.buffer], { type: 'application/zip' });
}

export interface OpenBackup {
  backup: PortableBackup;
  media?: (asset: BackupMedia) => Promise<Blob>;
}

async function parseJson(blob: Blob): Promise<PortableBackup> {
  if (blob.size > MAX_BACKUP_BYTES) throw new Error('Die JSON-Profildaten überschreiten 128 MiB.');
  try { return JSON.parse(await blob.text()); } catch { throw new Error('Die Datei enthält kein gültiges JSON.'); }
}

export async function openBackupArchive(file: Blob): Promise<OpenBackup> {
  const view = async (start: number, length: number) => {
    if (start < 0 || start + length > file.size) throw invalid();
    return new DataView(await file.slice(start, start + length).arrayBuffer());
  };
  if (file.size < 4 || (await view(0, 4)).getUint32(0, true) !== LOCAL) {
    const backup = await parseJson(file);
    if (backup?.version !== 1) throw new Error('Bitte eine DartBrain-ZIP-Sicherung oder eine frühere JSON-Sicherung auswählen.');
    return { backup };
  }
  const footer = await view(file.size - 22, 22);
  if (footer.getUint32(0, true) !== END || footer.getUint32(4, true) !== 0 || footer.getUint16(20, true) !== 0) throw invalid();
  const count = footer.getUint16(10, true);
  const directorySize = footer.getUint32(12, true), start = footer.getUint32(16, true);
  if (!count || count > MAX_ENTRIES || count !== footer.getUint16(8, true) || directorySize > 128 * 1024 ||
      start + directorySize !== file.size - 22) throw invalid();
  const central = await view(start, directorySize);
  const entries = new Map<string, { blob: Blob; crc: number }>();
  let pos = 0, nextLocal = 0;
  for (let i = 0; i < count; i++) {
    if (pos + 46 > directorySize || central.getUint32(pos, true) !== CENTRAL || central.getUint32(pos + 8, true) !== 0) throw invalid();
    const crc = central.getUint32(pos + 16, true), size = central.getUint32(pos + 24, true);
    const len = central.getUint16(pos + 28, true), localPos = central.getUint32(pos + 42, true);
    if (size !== central.getUint32(pos + 20, true) || !len || pos + 46 + len > directorySize || localPos !== nextLocal) throw invalid();
    const name = decoder.decode(new Uint8Array(central.buffer, pos + 46, len));
    const local = await view(localPos, 30 + len);
    if (local.getUint32(0, true) !== LOCAL || local.getUint32(6, true) !== 0 || local.getUint32(14, true) !== crc ||
        local.getUint32(18, true) !== size || local.getUint32(22, true) !== size || local.getUint32(26, true) !== len ||
        decoder.decode(new Uint8Array(local.buffer, 30)) !== name || entries.has(name) ||
        size > (name === MANIFEST || name === PREVIOUS_MANIFEST ? MAX_BACKUP_BYTES : MAX_MEDIA)) throw invalid();
    const content = localPos + 30 + len;
    nextLocal = content + size;
    if (nextLocal > start) throw invalid();
    entries.set(name, { blob: file.slice(content, nextLocal), crc });
    pos += 46 + len + central.getUint16(pos + 30, true) + central.getUint16(pos + 32, true);
  }
  if (pos !== directorySize || nextLocal !== start) throw invalid();
  async function extract(path: string): Promise<Blob> {
    const entry = entries.get(path);
    if (!entry || await checksum(entry.blob) !== entry.crc) throw invalid();
    return entry.blob;
  }
  const backup = await parseJson(await extract(entries.has(MANIFEST) ? MANIFEST : PREVIOUS_MANIFEST));
  if ((backup?.version !== 2 && backup?.version !== 3) || typeof backup.includesMedia !== 'boolean' || !Array.isArray(backup.assets)) throw invalid();
  if (backup.version === 3 && (!backup.sections || typeof backup.sections.effects !== 'boolean' || typeof backup.sections.settings !== 'boolean')) throw invalid();
  const expected = backup.includesMedia ? backup.assets.map(mediaPath) : [];
  if (count !== expected.length + 1 || expected.some(name => !entries.has(name))) throw invalid();
  return { backup, media: backup.includesMedia ? asset => extract(mediaPath(asset)) : undefined };
}
