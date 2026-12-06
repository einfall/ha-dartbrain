import { describe, expect, it, vi } from 'vitest';
import { corroboratedTipIndexes, TipDetectorSelection } from '../../src/client/vision/tipDetectorSelection';

it('preserves adjacent true tips and declines extra detections without a separate reference point', () => {
  const first = { x: 500_000, y: 726_000, confidence: 0.94 };
  const second = { x: 505_000, y: 726_000, confidence: 0.93 };
  const falseMiss = { x: 890_000, y: 500_000, confidence: 0.9 };
  expect(corroboratedTipIndexes([first, second], [first, { ...first, x: first.x + 900 }, second, falseMiss])).toEqual([0, 2]);
  expect(corroboratedTipIndexes([first, second, falseMiss], [first, second, falseMiss])).toEqual([0, 1, 2]);
});

describe('camera tip detector selection', () => {
  it('switches only on two distinct, consecutive clear observations', async () => {
    const load = vi.fn(async () => ({ detect: vi.fn(), release: vi.fn() }));
    const selection = new TipDetectorSelection(() => {}, load);
    selection.prepare();
    expect(load).not.toHaveBeenCalled();
    selection.select('dartscribe');
    selection.prepare();
    expect(selection.state).toEqual({ active: 'dartbrain', status: 'loading' });
    await vi.waitFor(() => expect(selection.state.status).toBe('waiting-for-clear'));
    expect(selection.needsValidation).toBe(true);
    await selection.validate({} as CanvasImageSource);
    selection.observe('1', true);
    selection.observe('1', true);
    selection.observe('2', false);
    selection.observe('3', true);
    expect(selection.useExternal).toBe(false);
    selection.observe('4', true);
    expect(selection.useExternal).toBe(true);
    selection.select('dartbrain');
    selection.observe('5', false);
    expect(selection.state).toEqual({ active: 'dartscribe', status: 'waiting-for-clear' });
    selection.observe('6', true);
    selection.observe('7', true);
    expect(selection.state).toEqual({ active: 'dartbrain', status: 'ready' });
  });

  it('keeps the existing model on load error and requires a clear board after an inference error', async () => {
    const load = vi.fn(async () => ({ detect: vi.fn(), release: vi.fn() }))
      .mockRejectedValueOnce(new Error('missing weights'));
    const selection = new TipDetectorSelection(() => {}, load);
    selection.select('dartscribe');
    selection.prepare();
    await vi.waitFor(() => expect(selection.state).toEqual({ active: 'dartbrain', status: 'fallback' }));
    selection.reset();
    selection.select('dartscribe');
    selection.prepare();
    await vi.waitFor(() => expect(selection.state.status).toBe('waiting-for-clear'));
    await selection.validate({} as CanvasImageSource);
    selection.observe('1', true);
    selection.observe('2', true);
    selection.fail();
    selection.observe('3', false);
    expect(selection.recovering).toBe(true);
    selection.observe('4', true);
    selection.observe('5', true);
    expect(selection.state).toEqual({ active: 'dartbrain', status: 'fallback' });
  });
});
