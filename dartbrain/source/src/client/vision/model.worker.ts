import { Tensor, loadAndCompile, loadLiteRt } from '@litertjs/core';
import type { ModelWorkerRequest, ModelWorkerResponse } from './backgroundModel';
import { writeModelRgb } from './frame';
import { readOutputs } from './model';

let model: Awaited<ReturnType<typeof loadAndCompile>> | undefined;
let inputBuffer: Float32Array | undefined;

function reply(response: ModelWorkerResponse): void {
  self.postMessage(response);
}

self.onmessage = async ({ data }: MessageEvent<ModelWorkerRequest>) => {
  try {
    if (data.kind === 'load') {
      await loadLiteRt('/wasm/');
      model = await loadAndCompile(data.url, { accelerator: 'wasm', cpuOptions: { numThreads: 1 } });
      reply({ kind: 'loaded' });
      return;
    }
    if (!model) throw new Error('Erkennungsmodell ist nicht geladen.');
    const { rgba, size } = data;
    const length = size * size * 3;
    if (inputBuffer?.length !== length) inputBuffer = new Float32Array(length);
    writeModelRgb(rgba, inputBuffer);
    const tensor = new Tensor(inputBuffer, [1, 3, size, size]);
    const started = performance.now();
    try {
      const outputs = await readOutputs(await model.run(tensor), () => false);
      reply({ kind: 'result', result: { outputs, modelMs: performance.now() - started, preprocessMode: 'cpu' } });
    } finally {
      tensor.delete();
    }
  } catch (error) {
    reply({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};
