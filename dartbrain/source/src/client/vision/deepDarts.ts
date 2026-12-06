import type { Keypoint } from '../../shared/vision/types';

const size = 800;

interface Head { shape: ArrayLike<number>; values: ArrayLike<number> }
interface Detection { x: number; y: number; width: number; height: number; confidence: number; classId: number }

function overlap(a: Detection, b: Detection) {
  const width = Math.min(a.x + a.width / 2, b.x + b.width / 2) - Math.max(a.x - a.width / 2, b.x - b.width / 2);
  const height = Math.min(a.y + a.height / 2, b.y + b.height / 2) - Math.max(a.y - a.height / 2, b.y - b.height / 2);
  if (width <= 0 || height <= 0) return 0;
  const intersection = width * height;
  const enclosingWidth = Math.max(a.x + a.width / 2, b.x + b.width / 2) - Math.min(a.x - a.width / 2, b.x - b.width / 2);
  const enclosingHeight = Math.max(a.y + a.height / 2, b.y + b.height / 2) - Math.min(a.y - a.height / 2, b.y - b.height / 2);
  return intersection / (a.width * a.height + b.width * b.height - intersection)
    - ((a.x - b.x) ** 2 + (a.y - b.y) ** 2) / (enclosingWidth ** 2 + enclosingHeight ** 2);
}

export function validateDeepDartsHeads(shapes: readonly ArrayLike<number>[]) {
  const grids = new Set(shapes.map(shape => shape[1]));
  if (shapes.length !== 2 || !grids.has(25) || !grids.has(50)
    || shapes.some(shape => shape.length !== 4 || shape[0] !== 1 || shape[1] !== shape[2] || shape[3] !== 30)) {
    throw new Error('DeepDarts erwartet je einen Float32-Ausgang mit 25 × 25 × 30 und 50 × 50 × 30 Werten.');
  }
}

/** Pinned Dart-Vision exports contain normalized xywh and probabilities, already decoded. */
export function decodeDeepDarts(heads: readonly Head[], threshold = .25): Detection[] {
  validateDeepDartsHeads(heads.map(head => head.shape));
  const candidates: Detection[] = [];
  for (const { shape, values } of heads) {
    const grid = shape[1];
    if (values.length !== grid * grid * 30) throw new Error('Ungültiger DeepDarts-Ausgang.');
    for (let offset = 0; offset < values.length; offset += 10) {
      let classId = 0;
      for (let c = 1; c < 5; c++) {
        if (values[offset + 5 + c] > values[offset + 5 + classId]) classId = c;
      }
      const confidence = values[offset + 4] * values[offset + 5 + classId];
      if (!(confidence > threshold && confidence <= 1)) continue;
      const x = values[offset], y = values[offset + 1], width = values[offset + 2], height = values[offset + 3];
      if (width > 4 / size && height > 4 / size && x >= width / 2 && x <= 1 - width / 2
        && y >= height / 2 && y <= 1 - height / 2) candidates.push({ x, y, width, height, confidence, classId });
    }
  }
  const detections: Detection[] = [];
  const classCounts = [0, 0, 0, 0, 0];
  for (const candidate of candidates.sort((a, b) => b.confidence - a.confidence)) {
    const id = candidate.classId;
    if (classCounts[id] >= (id === 0 ? 3 : 1)) continue;
    if (detections.some(p => p.classId === id && overlap(p, candidate) >= .3)) continue;
    classCounts[id]++;
    detections.push(candidate);
  }
  return detections;
}

export async function loadDeepDartsDetector(bytes: Uint8Array) {
  const [{ ensureLiteRtReady }, { loadAndCompile, Tensor }, { letterboxFor }] = await Promise.all([
    import('./model'), import('@litertjs/core'), import('./onnxRuntime'),
  ]);
  await ensureLiteRtReady();
  const model = await loadAndCompile(bytes, { accelerator: 'wasm', cpuOptions: { numThreads: 2 } });
  try {
    const inputs = model.getInputDetails();
    const heads = model.getOutputDetails();
    if (inputs.length !== 1 || inputs[0].dtype !== 'float32' || [...inputs[0].shape].join(',') !== '1,800,800,3'
      || heads.some(head => head.dtype !== 'float32')) throw new Error('DeepDarts erwartet 800 × 800 RGB im Float32-Format.');
    validateDeepDartsHeads(heads.map(head => head.shape));
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Kein Bildpuffer verfügbar.');
    const input = new Float32Array(size * size * 3);
    async function run(source: CanvasImageSource, threshold?: number) {
      const width = 'videoWidth' in source ? source.videoWidth : 'naturalWidth' in source ? source.naturalWidth
        : 'displayWidth' in source ? source.displayWidth : Number(source.width);
      const height = 'videoHeight' in source ? source.videoHeight : 'naturalHeight' in source ? source.naturalHeight
        : 'displayHeight' in source ? source.displayHeight : Number(source.height);
      const box = letterboxFor(width, height, size);
      // The original DeepDarts pipeline uses a white border around aspect-preserving RGB.
      context!.fillStyle = '#fff';
      context!.fillRect(0, 0, size, size);
      context!.drawImage(source, box.left, box.top, box.width, box.height);
      const rgba = context!.getImageData(0, 0, size, size).data;
      for (let pixel = 0; pixel < size * size; pixel++) {
        for (let channel = 0; channel < 3; channel++) input[3 * pixel + channel] = rgba[4 * pixel + channel] / 255;
      }
      const tensor = new Tensor(input, [1, size, size, 3]);
      let outputs: Awaited<ReturnType<typeof model.run>> | undefined;
      try {
        const tensors = await model.run(tensor);
        outputs = tensors;
        const detections = decodeDeepDarts(await Promise.all(tensors.map(async value => ({ shape: value.type.layout.dimensions, values: await value.data() }))), threshold);
        return detections.map(detection => ({ ...detection, x: (detection.x * size - box.left) / box.width,
          y: (detection.y * size - box.top) / box.height })).filter(({ x, y }) => x >= 0 && x <= 1 && y >= 0 && y <= 1);
      } finally {
        tensor.delete();
        if (outputs && Array.isArray(outputs)) {
          outputs.forEach(value => value.delete());
          (outputs as typeof outputs & { delete?: () => void }).delete?.();
        }
      }
    }
    return {
      run,
      async detect(source: CanvasImageSource, threshold?: number): Promise<Keypoint[]> {
        const detections = await run(source, threshold);
        // A fair tip comparison uses the pre-existing, shared board calibration.
        return detections.filter(detection => detection.classId === 0)
          .map(({ x, y, confidence }) => [x, y, confidence, 8]);
      },
      async release() { model.delete(); },
    };
  } catch (error) {
    model.delete();
    throw error;
  }
}
