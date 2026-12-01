import { traceCameraStep } from '../lib/cameraDiagnostics';
import { getModelInputCrop } from './frame';
import type { ModelRunner, RunResult } from './model';

export type ModelWorkerRequest =
  | { kind: 'load'; url: string }
  | { kind: 'run'; rgba: Uint8ClampedArray<ArrayBuffer>; size: number };

export type ModelWorkerResponse =
  | { kind: 'loaded' }
  | { kind: 'result'; result: RunResult }
  | { kind: 'error'; message: string };

/** iPad Safari can block the page while compiling or running the fallback model. */
export function createBackgroundModel(url: string): { ready: Promise<ModelRunner>; readonly failed: boolean; close(): void } {
  // LiteRT loads its WASM glue with importScripts() inside a worker.
  const worker = import.meta.env.DEV
    ? new Worker('/wasm/model-worker.js')
    : new Worker(new URL('./model.worker.ts', import.meta.url));
  let context: CanvasRenderingContext2D | null = null;
  let failure: Error | undefined;
  let pending: {
    timer: number;
    resolve: (value: ModelWorkerResponse) => void;
    reject: (error: Error) => void;
  } | undefined;

  function takePending() {
    const request = pending;
    pending = undefined;
    if (request) window.clearTimeout(request.timer);
    return request;
  }

  function fail(error: Error): void {
    if (failure) return;
    failure = error;
    worker.terminate();
    context = null;
    takePending()?.reject(error);
  }

  worker.onmessage = ({ data }: MessageEvent<ModelWorkerResponse>) => {
    if (data.kind === 'error') fail(new Error(data.message));
    else takePending()?.resolve(data);
  };
  worker.onerror = event => fail(new Error(event.message || 'Die Kameraerkennung konnte im Hintergrund nicht gestartet werden.'));
  worker.onmessageerror = () => fail(new Error('Die Antwort der Kameraerkennung konnte nicht gelesen werden.'));

  function send(message: ModelWorkerRequest, timeoutMs: number, transfer: Transferable[] = []): Promise<ModelWorkerResponse> {
    if (failure) return Promise.reject(failure);
    if (pending) return Promise.reject(new Error('Die Kameraerkennung verarbeitet bereits eine Anfrage.'));
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => fail(new Error(message.kind === 'load'
        ? 'Das Erkennungsmodell hat nicht rechtzeitig geladen.'
        : 'Die Kameraerkennung hat nicht rechtzeitig geantwortet.')), timeoutMs);
      pending = { timer, resolve, reject };
      try { worker.postMessage(message, transfer); }
      catch (error) { fail(error instanceof Error ? error : new Error(String(error))); }
    });
  }

  const close = () => fail(new Error('Kameraerkennung beendet.'));
  const runner: ModelRunner = {
    accelerator: 'wasm',
    async run(source, size, { framing = 'center-square' } = {}) {
      if (failure) throw failure;
      const { cropX, cropY, cropSize } = getModelInputCrop(source, framing);
      context ??= document.createElement('canvas').getContext('2d', { alpha: false, willReadFrequently: true });
      if (!context) throw new Error('Das Kamerabild konnte nicht zur Erkennung vorbereitet werden.');
      if (context.canvas.width !== size || context.canvas.height !== size) {
        context.canvas.width = size;
        context.canvas.height = size;
        context.imageSmoothingQuality = 'high';
      }
      context.drawImage(source, cropX, cropY, cropSize, cropSize, 0, 0, size, size);
      const rgba = context.getImageData(0, 0, size, size).data;
      const response = await send({ kind: 'run', rgba, size }, 15_000, [rgba.buffer]);
      if (response.kind !== 'result') throw new Error('Kameraerkennung hat kein Ergebnis geliefert.');
      return response.result;
    },
    delete: close,
  };

  return {
    ready: traceCameraStep('litert.worker-load', async () => {
      const response = await send({ kind: 'load', url }, 25_000);
      if (response.kind !== 'loaded') throw new Error('Erkennungsmodell wurde nicht geladen.');
      return runner;
    }),
    get failed() { return failure !== undefined; },
    close,
  };
}
