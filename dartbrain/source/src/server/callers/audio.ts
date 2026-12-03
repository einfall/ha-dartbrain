import { InputError } from '../effectAssets';

/** APEv2 metadata may follow MPEG frames (e.g. Russ Bray gameshot), optionally before ID3v1. */
function validMp3Tail(data: Buffer, offset: number): boolean {
  if (offset === data.length || data.subarray(offset).every(value => value === 0)) return true;
  let end = data.length;
  if (end - offset >= 128 && data.toString('ascii', end - 128, end - 125) === 'TAG') end -= 128;
  if (end === offset) return true;
  const footer = end - 32;
  if (footer < offset || data.toString('ascii', footer, footer + 8) !== 'APETAGEX' || data.readUInt32LE(footer + 8) !== 2000) return false;
  const size = data.readUInt32LE(footer + 12), count = data.readUInt32LE(footer + 16);
  if (size < 32 || size > 1024 * 1024 || count > 1024) return false;
  let start = end - size;
  if (start - 32 === offset) {
    if (data.toString('ascii', offset, offset + 8) !== 'APETAGEX'
      || data.readUInt32LE(offset + 8) !== 2000 || data.readUInt32LE(offset + 12) !== size || data.readUInt32LE(offset + 16) !== count) return false;
  } else if (start !== offset) return false;
  for (let index = 0; index < count; index++) {
    if (start + 8 > footer) return false;
    const bytes = data.readUInt32LE(start), keyEnd = data.indexOf(0, start + 8);
    if (keyEnd < start + 9 || keyEnd > start + 263 || keyEnd + 1 + bytes > footer) return false;
    start = keyEnd + 1 + bytes;
  }
  return start === footer;
}

/** Validate complete audio frames, not a filename, MIME header, ID3 tag or a truncated RIFF stub. */
export function inspectCallerAudio(data: Buffer): { extension: 'mp3' | 'wav'; mime: 'audio/mpeg' | 'audio/wav' } {
  if (data.length >= 44 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WAVE') {
    const declared = data.readUInt32LE(4) + 8;
    if (declared > data.length || declared < 44) throw new InputError('Unvollständige WAV-Datei.');
    let format = false, samples = false;
    for (let offset = 12; offset + 8 <= declared;) {
      const size = data.readUInt32LE(offset + 4), end = offset + 8 + size;
      if (end > declared) throw new InputError('Ungültiger WAV-Block.');
      const tag = data.toString('ascii', offset, offset + 4);
      if (tag === 'fmt ') {
        if (size < 16) throw new InputError('Ungültiges WAV-Format.');
        const encoding = data.readUInt16LE(offset + 8), channels = data.readUInt16LE(offset + 10);
        const sampleRate = data.readUInt32LE(offset + 12), block = data.readUInt16LE(offset + 20);
        if (![1, 3, 0xfffe].includes(encoding) || channels < 1 || channels > 8 || sampleRate < 8000 || sampleRate > 192000 || !block)
          throw new InputError('Nicht unterstütztes WAV-Format.');
        format = true;
      }
      if (tag === 'data' && size > 0) samples = true;
      offset = end + (size & 1);
    }
    if (format && samples) return { extension: 'wav', mime: 'audio/wav' };
    throw new InputError('Die WAV-Datei enthält keine Audiodaten.');
  }
  let offset = 0;
  if (data.toString('ascii', 0, 3) === 'ID3') {
    if (data.length < 10 || [...data.subarray(6, 10)].some(n => n & 0x80)) throw new InputError('Ungültiger MP3-Tag.');
    offset = 10 + ((data[6] << 21) | (data[7] << 14) | (data[8] << 7) | data[9]) + (data[5] & 0x10 ? 10 : 0);
  }
  let frames = 0;
  while (offset + 4 <= data.length) {
    if (data.length - offset === 128 && data.toString('ascii', offset, offset + 3) === 'TAG') { offset = data.length; break; }
    const h = data.readUInt32BE(offset);
    if ((h >>> 21) !== 0x7ff) break;
    const version = (h >>> 19) & 3, layer = (h >>> 17) & 3, rateIndex = (h >>> 12) & 15, sampleIndex = (h >>> 10) & 3;
    if (version === 1 || layer !== 1 || rateIndex === 0 || rateIndex === 15 || sampleIndex === 3) break;
    const rates = version === 3 ? [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320] : [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160];
    const sample = [44100,48000,32000][sampleIndex] / (version === 3 ? 1 : version === 2 ? 2 : 4);
    const length = Math.floor((version === 3 ? 144000 : 72000) * rates[rateIndex] / sample) + ((h >>> 9) & 1);
    if (length < 8 || offset + length > data.length) break;
    frames++; offset += length;
  }
  // Encoders may append zero padding or an ID3v1 tag. Arbitrary trailing HTML is never accepted.
  if (frames >= 2 && validMp3Tail(data, offset)) return { extension: 'mp3', mime: 'audio/mpeg' };
  throw new InputError('Keine vollständige MP3- oder WAV-Audiodatei.', 415);
}
