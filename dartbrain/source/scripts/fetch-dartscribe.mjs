import { createHash } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const source = 'https://huggingface.co/geforcefan/dartscribe/resolve/9e1ca72df0c1bfe1ecdc79903ec302b47482a1f2/darts.onnx';
const expectedSha = 'ddc167227e98365192d8864682704216d52fc1b18614c1e5c5980cd41ee93725';
const size = 11_108_915;
const output = fileURLToPath(new URL('../src/client/public/models/dartscribe.onnx', import.meta.url));
const valid = bytes => bytes.length === size && createHash('sha256').update(bytes).digest('hex') === expectedSha;

const existing = await readFile(output).catch(error => {
  if (error.code !== 'ENOENT') throw error;
  return null;
});
if (!existing || !valid(existing)) {
  const response = await fetch(source, { signal: AbortSignal.timeout(90_000) });
  if (!response.ok) throw new Error(`Dartscribe download failed (HTTP ${response.status}).`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!valid(bytes)) throw new Error('Dartscribe model size or SHA-256 does not match the pinned artifact.');
  const temp = output + '.' + process.pid + '.tmp';
  try {
    await writeFile(temp, bytes, { flag: 'wx' });
    await rename(temp, output);
  } finally {
    await rm(temp, { force: true });
  }
}
console.log('Verified dartscribe.onnx ' + expectedSha);
