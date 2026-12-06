import { createOnnxImageInput, loadOnnxRuntime, type ImageTipDetector, type Letterbox } from './onnxRuntime';
import type { Keypoint } from '../../shared/vision/types';

const size = 800;
const classes = ['20', '3', '11', '6', 'dart', '9', '15'];
const channels = 4 + classes.length;
const proposals = 13_125;

// ModelProto metadata_props is a repeated string pair at field 14. Read only the pinned
// exporter marker and the class names; ONNX Runtime independently validates the graph.
function metadata(bytes: Uint8Array): Map<string, string> {
  const decoder = new TextDecoder();
  function fields(from: number, end: number, consume: (tag: number, from: number, to: number) => void) {
    let cursor = from;
    function varint() {
      let value = 0;
      for (let shift = 0; cursor < end && shift < 53; shift += 7) {
        const byte = bytes[cursor++];
        value += (byte & 127) * 2 ** shift;
        if (byte < 128) return value;
      }
      throw new Error('Ungültige ONNX-Metadaten.');
    }
    while (cursor < end) {
      const field = varint();
      const wire = field % 8;
      if (wire === 0) { varint(); continue; }
      const length = wire === 2 ? varint() : wire === 1 ? 8 : wire === 5 ? 4 : -1;
      const next = cursor + length;
      if (length < 0 || !Number.isSafeInteger(next) || next > end) throw new Error('Ungültige ONNX-Metadaten.');
      if (wire === 2) consume(Math.floor(field / 8), cursor, next);
      cursor = next;
    }
  }
  const properties = new Map<string, string>();
  fields(0, bytes.length, (tag, start, end) => {
    if (tag !== 14 || end - start > 4096) return;
    let key = '', value = '';
    fields(start, end, (field, from, to) => {
      if (field === 1) key = decoder.decode(bytes.subarray(from, to));
      else if (field === 2) value = decoder.decode(bytes.subarray(from, to));
    });
    if (key) properties.set(key, value);
  });
  return properties;
}

const pinnedCheckpoint = 'd96cef1b19096f14137188f5b02924b25abd66707e1163a7b1285f6c703d2181';

export function validateDartSenseMetadata(bytes: Uint8Array) {
  const properties = metadata(bytes);
  if (properties.get('dartbrain.checkpoint_sha256') !== pinnedCheckpoint
    || properties.get('dartbrain.classes') !== JSON.stringify(classes)) {
    throw new Error('Bitte verwende den lokalen ONNX-Export der dokumentierten Dart-Sense-Gewichte.');
  }
}

/** Pinned YOLOv8 export: xywh in padded pixels followed by one probability per class. */
export function decodeDartSense(values: ArrayLike<number>, dims: readonly number[], box: Letterbox, threshold = .25): Keypoint[] {
  if (dims.join(',') !== `1,${channels},${proposals}` || values.length !== channels * proposals) {
    throw new Error('Dart Sense liefert ein unbekanntes Ausgabeformat.');
  }
  const candidates: Keypoint[] = [];
  for (let index = 0; index < proposals; index++) {
    let label = 0;
    for (let i = 1; i < classes.length; i++) {
      if (values[(i + 4) * proposals + index] > values[(label + 4) * proposals + index]) label = i;
    }
    const confidence = values[(label + 4) * proposals + index];
    if (classes[label] !== 'dart' || !(confidence >= threshold && confidence <= 1)) continue;
    const x = (values[index] - box.left) / box.width;
    const y = (values[index + proposals] - box.top) / box.height;
    if (x >= 0 && x <= 1 && y >= 0 && y <= 1) candidates.push([x, y, confidence, 8]);
  }
  const points: Keypoint[] = [];
  for (const candidate of candidates.sort((a, b) => b[2] - a[2])) {
    // The boxes model a point, not the shaft. Distinct near neighbours must survive wide boxes.
    if (points.some(point => Math.hypot((point[0] - candidate[0]) * box.width, (point[1] - candidate[1]) * box.height) <= 3)) continue;
    points.push(candidate);
    if (points.length === 32) break;
  }
  return points;
}

export async function loadDartSenseDetector(bytes: Uint8Array): Promise<ImageTipDetector> {
  validateDartSenseMetadata(bytes);
  const ort = await loadOnnxRuntime();
  const session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] });
  try {
    const input = session.inputMetadata[0];
    if (session.inputNames.length !== 1 || session.outputNames.length !== 1 || !input.isTensor
      || input.type !== 'float32' || input.shape.join(',') !== `1,3,${size},${size}`) {
      throw new Error('Dart Sense erwartet einen Float32-Eingang im Format NCHW mit 800 × 800 Pixeln.');
    }
    const prepare = createOnnxImageInput(size);
    return {
      async detect(source, threshold) {
        const { rgb, box } = prepare(source);
        const tensor = new ort.Tensor('float32', rgb, [1, 3, size, size]);
        try {
          const outputs = await session.run({ [session.inputNames[0]]: tensor });
          try {
            const output = outputs[session.outputNames[0]];
            if (!(output.data instanceof Float32Array)) throw new Error('Dart Sense liefert keinen Float32-Ausgang.');
            return decodeDartSense(output.data, output.dims, box, threshold);
          } finally {
            Object.values(outputs).forEach(output => output.dispose());
          }
        } finally { tensor.dispose(); }
      },
      release: () => session.release(),
    };
  } catch (error) {
    await session.release();
    throw error;
  }
}
