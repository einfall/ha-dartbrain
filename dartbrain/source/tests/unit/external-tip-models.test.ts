import { expect, it } from 'vitest';
import { decodeDeepDarts } from '../../src/client/vision/deepDarts';
import { decodeDartSense, validateDartSenseMetadata } from '../../src/client/vision/dartSense';

it('decodes DeepDarts TFLite heads as normalized boxes with existing probabilities', () => {
  const head = new Float32Array(50 * 50 * 30);
  head.set([.42, .61, .025, .025, .9, .8, .01, .01, .01, .01]);
  head.set([.422, .611, .025, .025, .8, .8, .01, .01, .01, .01], 10);
  head.set([.46, .61, .025, .025, .9, .8, .01, .01, .01, .01], 20);
  head.set([.5, .15, .025, .025, .99, .01, .97, .01, .01, .01], 30);
  const detected = decodeDeepDarts([
    { shape: [1, 25, 25, 30], values: new Float32Array(25 * 25 * 30) },
    { shape: [1, 50, 50, 30], values: head },
  ]);
  expect(detected.map(d => d.classId)).toEqual([1, 0, 0]);
  expect(detected[1].confidence).toBeCloseTo(.72);
  expect(detected[1].x).toBeCloseTo(.42);
  expect(detected[1].y).toBeCloseTo(.61);
  expect(detected[2].x).toBeCloseTo(.46);
});

it('decodes only Dart Sense class 4 with unpadded image coordinates and preserves neighbouring tips', () => {
  const proposals = 13_125;
  const values = new Float32Array(11 * proposals);
  for (const [index, x, y, score, label] of [
    [0, 400, 400, .97, 4], [1, 401, 401, .95, 4], [2, 405, 400, .92, 4], [3, 400, 100, .98, 4], [4, 420, 400, .99, 2],
  ]) {
    values[index] = x;
    values[proposals + index] = y;
    values[(label + 4) * proposals + index] = score;
  }
  const hits = decodeDartSense(values, [1, 11, proposals], { left: 0, top: 200, width: 800, height: 400 });
  expect(hits).toHaveLength(2);
  expect(hits[0].slice(0, 2)).toEqual([.5, .5]);
  expect(hits[1][0]).toBeCloseTo(.50625);
  expect(hits[0][3]).toBe(8);
  expect(() => decodeDartSense(values, [1, proposals, 11], { left: 0, top: 200, width: 800, height: 400 })).toThrow(/Ausgabeformat/);
});

it('rejects a Dart Sense ONNX file that lacks the pinned checkpoint metadata', () => {
  expect(() => validateDartSenseMetadata(new Uint8Array([0x08, 0x07]))).toThrow(/dokumentierten Dart-Sense-Gewichte/);
});
