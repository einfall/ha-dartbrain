// Parse GIF block boundaries, never the compressed raster. A control extension describes
// the delay of the next image. Both our timer and browser playback need the same convention
// for zero and one centisecond frames (browsers display these for about 100ms).
export function inspectGif(bytes: Uint8Array): { durationMs: number; loopBlocks: Array<[number, number]> } {
  const text = (start: number, count: number) => String.fromCharCode(...bytes.subarray(start, start + count));
  const invalid = (): never => { throw new Error('Ungültige oder unvollständige GIF-Datei.'); };
  if (bytes.length < 14 || !['GIF87a', 'GIF89a'].includes(text(0, 6))) invalid();
  const u16 = (i: number) => bytes[i] + bytes[i + 1] * 256;
  const width = u16(6), height = u16(8);
  if (!width || !height || width * height > 16_777_216) invalid();
  let pos = 13;
  const colorTable = (flags: number) => flags & 128 ? 3 * (2 << (flags & 7)) : 0;
  pos += colorTable(bytes[10]);
  const blocks = () => {
    while (pos < bytes.length) {
      const length = bytes[pos++];
      if (length === 0) return;
      pos += length;
    }
    invalid();
  };
  let delayMs = 100, durationMs = 0;
  const loopBlocks: Array<[number, number]> = [];
  while (pos < bytes.length) {
    const start = pos;
    const code = bytes[pos++];
    if (code === 0x3b && durationMs > 0) return { durationMs, loopBlocks };
    if (code === 0x21) {
      const type = bytes[pos++];
      if (type === 0xf9) {
        if (bytes[pos] !== 4 || bytes[pos + 5] !== 0) invalid();
        const delay = u16(pos + 2);
        delayMs = delay < 2 ? 100 : delay * 10;
      }
      const isLoop = type === 0xff && bytes[pos] === 11 &&
        ['NETSCAPE2.0', 'ANIMEXTS1.0'].includes(text(pos + 1, 11));
      blocks();
      if (isLoop) loopBlocks.push([start, pos]);
    } else if (code === 0x2c) {
      if (pos + 10 > bytes.length) invalid();
      pos += 9 + colorTable(bytes[pos + 8]);
      if (bytes[pos] < 2 || bytes[pos] > 8) invalid();
      pos++;
      blocks();
      durationMs += delayMs;
      delayMs = 100;
    } else invalid();
  }
  return invalid();
}

/** Browser GIF playback stops on the final frame when the repeat extension is absent. */
export function singlePlayGif(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const {loopBlocks}=inspectGif(bytes);
  const result=new Uint8Array(bytes.length-loopBlocks.reduce((sum,[start,end])=>sum+end-start,0));
  let input=0,output=0;
  for(const [start,end] of loopBlocks){result.set(bytes.subarray(input,start),output);output+=start-input;input=end;}
  result.set(bytes.subarray(input),output);return result;
}
