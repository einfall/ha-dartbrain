import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import mjs from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';
import type { Keypoint } from '../../shared/vision/types';

export interface ImageTipDetector {
  detect(input: CanvasImageSource, threshold?: number): Promise<Keypoint[]>;
  release(): Promise<void>;
}

/** This module is loaded only when an ONNX detector is requested. Both runtime assets are local. */
export async function loadOnnxRuntime() {
  const ort = await import('onnxruntime-web/wasm');
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = { wasm: new URL(wasm, location.href), mjs: new URL(mjs, location.href) };
  return ort;
}

export interface Letterbox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function letterboxFor(width: number, height: number, size: number): Letterbox {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error('Das ONNX-Modell benötigt ein gültiges Bild.');
  }
  const scale = size / Math.max(width, height);
  const scaledWidth = Math.max(1, Math.round(width * scale));
  const scaledHeight = Math.max(1, Math.round(height * scale));
  return { left: Math.floor((size - scaledWidth) / 2), top: Math.floor((size - scaledHeight) / 2),
    width: scaledWidth, height: scaledHeight };
}

function imageDimensions(input: CanvasImageSource): [number, number] {
  if ('videoWidth' in input) return [input.videoWidth, input.videoHeight];
  if ('naturalWidth' in input) return [input.naturalWidth, input.naturalHeight];
  if ('displayWidth' in input) return [input.displayWidth, input.displayHeight];
  return [Number(input.width), Number(input.height)];
}

/** YOLO RGB NCHW preprocessing with a 114-gray letterbox, shared by the ONNX tip models. */
export function createOnnxImageInput(size: number) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false });
  if (!ctx) throw new Error('Das ONNX-Modellbild konnte nicht vorbereitet werden.');
  const pixels = size * size;
  return (source: CanvasImageSource) => {
    const box = letterboxFor(...imageDimensions(source), size);
    ctx.fillStyle = '#727272';
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(source, box.left, box.top, box.width, box.height);
    const rgba = ctx.getImageData(0, 0, size, size).data;
    const rgb = new Float32Array(3 * pixels);
    for (let i = 0; i < pixels; i++) {
      rgb[i] = rgba[i * 4] / 255;
      rgb[pixels + i] = rgba[i * 4 + 1] / 255;
      rgb[2 * pixels + i] = rgba[i * 4 + 2] / 255;
    }
    return { rgb, box };
  };
}
