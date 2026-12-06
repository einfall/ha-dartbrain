import type { Keypoint } from '../../shared/vision/types';
import { createOnnxImageInput, loadOnnxRuntime, type ImageTipDetector, type Letterbox } from './onnxRuntime';

const size = 1280;
const anchorCount = 33_600;
const modelUrl = '/models/dartscribe.onnx';
const maxTips = 32;

interface TipBox { x: number; y: number; width: number; height: number; confidence: number }

function duplicate(a: TipBox, b: TipBox) {
  const overlapWidth = Math.max(0, Math.min(a.x + a.width / 2, b.x + b.width / 2) - Math.max(a.x - a.width / 2, b.x - b.width / 2));
  const overlapHeight = Math.max(0, Math.min(a.y + a.height / 2, b.y + b.height / 2) - Math.max(a.y - a.height / 2, b.y - b.height / 2));
  const intersection = overlapWidth * overlapHeight;
  const union = a.width * a.height + b.width * b.height - intersection;
  // The box is only a prediction envelope for the tip. Substantial overlap plus close centers
  // suppress repeated anchors while overlapping boxes around two distinct tips can both survive.
  return intersection / union >= 0.45 && Math.hypot(a.x - b.x, a.y - b.y) <= 0.3 * Math.min(a.width, a.height, b.width, b.height);
}

/** Pinned export: four pixel-space box rows (cx, cy, width, height), then one tip probability row. */
export function decodeDartscribe(output: ArrayLike<number>, image: Letterbox, threshold: number): Keypoint[] {
  if (output.length !== 5 * anchorCount) throw new Error('Dartscribe hat ein unerwartetes Ausgabeformat.');
  const boxes: TipBox[] = [];
  for (let i = 0; i < anchorCount; i++) {
    const confidence = output[4 * anchorCount + i];
    if (!Number.isFinite(confidence) || confidence < threshold || confidence > 1) continue;
    const [x, y, width, height] = [output[i], output[anchorCount + i], output[2 * anchorCount + i], output[3 * anchorCount + i]];
    if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) continue;
    if (x < image.left || y < image.top || x >= image.left + image.width || y >= image.top + image.height) continue;
    boxes.push({ x, y, width, height, confidence });
  }
  boxes.sort((a, b) => b.confidence - a.confidence);
  const selected: TipBox[] = [];
  for (const box of boxes) {
    if (selected.some(prior => duplicate(box, prior))) continue;
    selected.push(box);
    if (selected.length === maxTips) break;
  }
  return selected.map(({ x, y, confidence }) => [(x - image.left) / image.width, (y - image.top) / image.height, confidence, 8]);
}

export async function loadDartscribe(): Promise<ImageTipDetector> {
  const ort = await loadOnnxRuntime();
  const session = await ort.InferenceSession.create(modelUrl, { executionProviders: ['wasm'] });
  try {
    const [input] = session.inputMetadata;
    const [output] = session.outputMetadata;
    if (session.inputMetadata.length !== 1 || session.outputMetadata.length !== 1
      || !input?.isTensor || input.name !== 'images' || input.type !== 'float32' || input.shape.join(',') !== '1,3,1280,1280'
      || !output?.isTensor || output.name !== 'output0' || output.type !== 'float32' || output.shape.join(',') !== '1,5,33600') {
      throw new Error('Die Dartscribe-Datei entspricht nicht dem unterstützten Modell.');
    }
    const prepareInput = createOnnxImageInput(size);
    return {
      async detect(source, threshold = 0.1) {
        const { rgb, box } = prepareInput(source);
        const tensor = new ort.Tensor('float32', rgb, [1, 3, size, size]);
        let outputs: Awaited<ReturnType<typeof session.run>> | undefined;
        try {
          outputs = await session.run({ images: tensor });
          const result = outputs.output0;
          if (!result || result.type !== 'float32' || result.dims.join(',') !== '1,5,33600') {
            throw new Error('Dartscribe hat kein gültiges Ergebnis geliefert.');
          }
          return decodeDartscribe(result.data as Float32Array, box, threshold);
        } finally {
          tensor.dispose();
          if (outputs) for (const result of Object.values(outputs)) result.dispose();
        }
      },
      release: () => session.release(),
    };
  } catch (error) {
    await session.release();
    throw error;
  }
}
