import { inflateRaw, crc32 } from 'node:zlib';
import { promisify } from 'node:util';
import { setImmediate } from 'node:timers/promises';
import { InputError } from '../effectAssets';
import { CALLER_MAX_FILE_BYTES, CALLER_MAX_FILES, CALLER_MAX_PACKAGE_BYTES, CALLER_MAX_ZIP_BYTES } from '../../shared/callerLibrary';

const inflate = promisify(inflateRaw);
export interface ZipEntry { name: string; data: Buffer }

function safeName(name: string): boolean {
  return Boolean(name && name.length <= 512 && !name.includes('\\') && !name.includes('\0') && !name.startsWith('/')
    && !/^[a-z]:/i.test(name) && !name.split('/').some(part => part === '..' || part === '.') && !name.includes('//'));
}

/** Central-directory sizes, local metadata, CRC and bounds are verified before using any entry. */
export async function readCallerZip(input: Buffer, maxBytes = CALLER_MAX_PACKAGE_BYTES, maxEntries = CALLER_MAX_FILES + 128): Promise<ZipEntry[]> {
  if (input.length < 22 || input.length > Math.max(CALLER_MAX_ZIP_BYTES, maxBytes)) throw new InputError('ZIP-Datei zu groß oder ungültig.', 413);
  let end = -1;
  for (let at = input.length - 22; at >= Math.max(0, input.length - 65557); at--) {
    if (input.readUInt32LE(at) === 0x06054b50 && at + 22 + input.readUInt16LE(at + 20) === input.length) { end = at; break; }
  }
  if (end < 0 || input.readUInt16LE(end + 4) || input.readUInt16LE(end + 6)) throw new InputError('Ungültiges oder mehrteiliges ZIP-Archiv.');
  const count = input.readUInt16LE(end + 10), centralSize = input.readUInt32LE(end + 12), centralOffset = input.readUInt32LE(end + 16);
  if (!count || count > maxEntries || input.readUInt16LE(end + 8) !== count || centralOffset + centralSize > end)
    throw new InputError('ZIP-Grenzen überschritten oder ZIP64 nicht unterstützt.', 413);
  const result: ZipEntry[] = [], seen = new Set<string>();
  let at = centralOffset, expanded = 0;
  for (let index = 0; index < count; index++) {
    if (at + 46 > centralOffset + centralSize || input.readUInt32LE(at) !== 0x02014b50) throw new InputError('Ungültiges ZIP-Verzeichnis.');
    const flags = input.readUInt16LE(at + 8), method = input.readUInt16LE(at + 10), crc = input.readUInt32LE(at + 16);
    const compressed = input.readUInt32LE(at + 20), size = input.readUInt32LE(at + 24);
    const nameSize = input.readUInt16LE(at + 28), extraSize = input.readUInt16LE(at + 30), commentSize = input.readUInt16LE(at + 32);
    const local = input.readUInt32LE(at + 42), mode = input.readUInt32LE(at + 38) >>> 16;
    const next = at + 46 + nameSize + extraSize + commentSize;
    if (next > centralOffset + centralSize || input.readUInt16LE(at + 34) || (flags & 1) || ![0,8].includes(method) || (mode & 0xf000) === 0xa000)
      throw new InputError('Verschlüsselte, verlinkte oder nicht unterstützte ZIP-Datei.');
    const name = input.toString('utf8', at + 46, at + 46 + nameSize);
    if (!safeName(name) || seen.has(name)) throw new InputError('Unsicherer oder doppelter Dateiname im ZIP.');
    seen.add(name); at = next;
    if (name.endsWith('/')) { if (size) throw new InputError('Ungültiges ZIP-Verzeichnis.'); continue; }
    const limit = /\.zip$/i.test(name) ? CALLER_MAX_ZIP_BYTES : /\.json$/i.test(name) ? 32 * 1024 * 1024 : /\.csv$/i.test(name) ? 8 * 1024 * 1024 : CALLER_MAX_FILE_BYTES;
    if (size > limit || (expanded += size) > maxBytes || (compressed && size / compressed > 300)) throw new InputError('Entpackgrenze für Stimmenpakete überschritten.', 413);
    if (local + 30 > centralOffset || input.readUInt32LE(local) !== 0x04034b50) throw new InputError('Ungültiger ZIP-Dateikopf.');
    const localNameSize = input.readUInt16LE(local + 26), localExtraSize = input.readUInt16LE(local + 28);
    const dataStart = local + 30 + localNameSize + localExtraSize;
    if (input.readUInt16LE(local + 8) !== method || input.readUInt16LE(local + 6) !== flags
      || input.toString('utf8', local + 30, local + 30 + localNameSize) !== name || dataStart + compressed > centralOffset)
      throw new InputError('Widersprüchliche ZIP-Metadaten.');
    let data: Buffer;
    try { data = method === 0 ? Buffer.from(input.subarray(dataStart, dataStart + compressed))
      : await inflate(input.subarray(dataStart, dataStart + compressed), { maxOutputLength: size + 1 }); }
    catch { throw new InputError('ZIP-Datei konnte nicht sicher entpackt werden.'); }
    if (data.length !== size || crc32(data) !== crc) throw new InputError('ZIP-Prüfsumme oder Dateigröße stimmt nicht.');
    result.push({ name, data });
    if (index % 16 === 0) await setImmediate();
  }
  if (at !== centralOffset + centralSize) throw new InputError('Ungültige ZIP-Verzeichnislänge.');
  return result;
}

/** Classic stored ZIP, streamed one bounded file at a time; no temporary archive remains. */
export async function* writeCallerZip(entries: AsyncIterable<ZipEntry>): AsyncGenerator<Buffer> {
  const central: Buffer[] = []; let offset = 0, count = 0;
  for await (const { name, data } of entries) {
    if (!safeName(name) || ++count > 65534 || offset + data.length > 0xfffffff0) throw new InputError('Export ist zu groß.', 413);
    const filename = Buffer.from(name), crc = crc32(data), start = offset;
    const header = Buffer.alloc(30 + filename.length); header.writeUInt32LE(0x04034b50); header.writeUInt16LE(20,4);
    header.writeUInt16LE(0x800,6); header.writeUInt32LE(crc,14); header.writeUInt32LE(data.length,18); header.writeUInt32LE(data.length,22);
    header.writeUInt16LE(filename.length,26); filename.copy(header,30); yield header; yield data; offset += header.length + data.length;
    const directory = Buffer.alloc(46 + filename.length); directory.writeUInt32LE(0x02014b50); directory.writeUInt16LE(20,4); directory.writeUInt16LE(20,6);
    directory.writeUInt16LE(0x800,8); directory.writeUInt32LE(crc,16); directory.writeUInt32LE(data.length,20); directory.writeUInt32LE(data.length,24);
    directory.writeUInt16LE(filename.length,28); directory.writeUInt32LE(start,42); filename.copy(directory,46); central.push(directory);
  }
  const centralSize = central.reduce((sum, item) => sum + item.length, 0);
  for (const record of central) yield record;
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(count,8); end.writeUInt16LE(count,10);
  end.writeUInt32LE(centralSize,12); end.writeUInt32LE(offset,16); yield end;
}
