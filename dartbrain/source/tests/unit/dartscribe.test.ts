import { describe, expect, it } from 'vitest';
import { decodeDartscribe } from '../../src/client/vision/dartscribe';
import { letterboxFor } from '../../src/client/vision/onnxRuntime';

const anchors = 33_600;
function outputFor(boxes: number[][]): Float32Array {
  const output = new Float32Array(anchors * 5);
  boxes.forEach((box, column) => box.forEach((value, row) => { output[row * anchors + column] = value; }));
  return output;
}

describe('Dartscribe 1280 ONNX output', () => {
  it('reverses landscape/portrait letterboxes and rejects centers in padding', () => {
    const landscape = letterboxFor(16, 9, 1280);
    expect(landscape).toEqual({ left: 0, top: 280, width: 1280, height: 720 });
    const result = decodeDartscribe(outputFor([[640, 460, 12, 12, 0.875], [800, 200, 12, 12, 0.75]]), landscape, 0.25);
    expect(result).toEqual([[0.5, 0.25, 0.875, 8]]);
    const portrait = letterboxFor(9, 16, 1280);
    expect(portrait).toEqual({ left: 280, top: 0, width: 720, height: 1280 });
    expect(decodeDartscribe(outputFor([[460, 640, 12, 12, 0.875]]), portrait, 0.25)).toEqual([[0.25, 0.5, 0.875, 8]]);
  });

  it('merges repeat anchors while retaining two close but distinct tips', () => {
    const tips = decodeDartscribe(outputFor([
      [640, 300, 20, 20, 0.875],
      [642, 300, 20, 20, 0.75],
      [648, 300, 20, 20, 0.8125],
      [900, 600, 20, 20, 0.125],
      [500, 300, -20, 20, 0.75],
    ]), letterboxFor(1280, 1280, 1280), 0.25);
    expect(tips).toEqual([[0.5, 300 / 1280, 0.875, 8], [648 / 1280, 300 / 1280, 0.8125, 8]]);
  });

  it('refuses mismatched exports and invalid source dimensions', () => {
    expect(() => letterboxFor(0, 1280, 1280)).toThrow('gültiges Bild');
    expect(() => decodeDartscribe(new Float32Array(5), letterboxFor(1, 1, 1280), 0.25)).toThrow('Ausgabeformat');
  });
});
