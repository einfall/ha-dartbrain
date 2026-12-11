import { describe, expect, it, vi } from 'vitest';
import { refineLiveTips, TipDetectorSelection } from '../../src/client/vision/tipDetectorSelection';

it('refines distinct close tips and keeps native positions on disagreement or missing evidence', () => {
  const first = { x: 500_000, y: 726_000, confidence: 0.94 };
  const second = { x: 505_000, y: 726_000, confidence: 0.93 };
  const wire = { x: 500_000, y: 737_000, confidence: 0.93 };
  const unrelated = { x: 890_000, y: 500_000, confidence: 0.9 };
  const native = { tips: [first, second, wire], imageTips: [[.5,.72],[.51,.72],[.5,.737]] as [number, number][] };
  const close = { ...first, x: first.x + 900 };
  const wrongField = { ...wire, y: 738_000 };
  const external = { tips: [close, wrongField, unrelated], imageTips: [[.50,.721],[.5,.738],[.89,.5]] as [number, number][] };
  expect(refineLiveTips(native, external)).toEqual({
    tips: [close, second, wire], imageTips: [external.imageTips[0], native.imageTips[1], native.imageTips[2]],
  });
  expect(refineLiveTips(native, { tips: [], imageTips: [] })).toEqual(native);
});

it('records only a spatially corroborated supplemental confidence without changing the score confidence', () => {
  const recognition = { model: 's_960', confidence: 0.93, tipDetector: 'deepdarts_d2', tipDetectorQueried: true } as const;
  const native = {
    tips: [{ x: 500_000, y: 726_000, confidence: 0.93, recognition }],
    imageTips: [[.5, .72]] as [number, number][],
  };
  const supplemental = {
    tips: [{ x: 500_900, y: 726_000, confidence: 0.61 }],
    imageTips: [[.501, .72]] as [number, number][],
  };
  expect(refineLiveTips(native, supplemental).tips[0]).toMatchObject({
    confidence: 0.93, recognition: { ...recognition, tipConfidence: 0.61 },
  });
  const unrelated = { ...supplemental, tips: [{ ...supplemental.tips[0], x: 505_000 }] };
  expect(refineLiveTips(native, unrelated).tips[0].recognition).toEqual(recognition);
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

  it('times out a live inference and leaves its runner intact until the underlying task settles', async () => {
    let finish!: (value: []) => void;
    const pending = new Promise<[]>((resolve) => { finish = resolve; });
    const detect = vi.fn().mockResolvedValueOnce([]).mockReturnValueOnce(pending);
    const release = vi.fn();
    const selection = new TipDetectorSelection(() => {}, async () => ({ detect, release }));
    const input = {} as CanvasImageSource;
    selection.select('dartscribe');
    selection.prepare();
    await vi.waitFor(() => expect(selection.needsValidation).toBe(true));
    await selection.validate(input);
    selection.observe('clear-1', true);
    selection.observe('clear-2', true);
    vi.useFakeTimers();
    try {
      const result = selection.detect(input, 0.6);
      const rejected = expect(result).rejects.toThrow('nicht rechtzeitig');
      await vi.advanceTimersByTimeAsync(2_500);
      await rejected;
      expect(() => selection.detect(input, 0.6)).toThrow('noch nicht bereit');
      selection.reset();
      expect(release).not.toHaveBeenCalled();
      finish([]);
      await vi.advanceTimersByTimeAsync(0);
      expect(release).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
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

it('releases the prior detector before loading an alternative and recovers after file replacement', async () => {
  const firstRelease = vi.fn();
  const load = vi.fn(async () => ({ detect: vi.fn(), release: vi.fn() }))
    .mockResolvedValueOnce({ detect: vi.fn(), release: firstRelease });
  const selection = new TipDetectorSelection(() => {}, load);
  const input = {} as CanvasImageSource;
  selection.select('dart_sense');
  selection.prepare();
  await vi.waitFor(() => expect(selection.needsValidation).toBe(true));
  await selection.validate(input);
  selection.observe('1', true);
  selection.observe('2', true);
  selection.select('deepdarts_d2');
  selection.prepare();
  expect(load).toHaveBeenCalledTimes(1);
  selection.observe('3', false);
  selection.observe('4', true);
  expect(selection.state.active).toBe('dart_sense');
  selection.observe('5', true);
  expect(firstRelease).toHaveBeenCalledOnce();
  selection.prepare();
  expect(load.mock.calls).toEqual([['dart_sense'], ['deepdarts_d2']]);
  await vi.waitFor(() => expect(selection.needsValidation).toBe(true));
  await selection.validate(input);
  selection.observe('6', true);
  selection.observe('7', true);
  expect(selection.state).toEqual({ active: 'deepdarts_d2', status: 'ready' });
  selection.fileChanged('deepdarts_d2', false);
  selection.fileChanged('deepdarts_d2', true);
  expect(selection.state.status).toBe('recovering');
  selection.observe('8', true);
  selection.observe('9', true);
  selection.prepare();
  expect(load).toHaveBeenLastCalledWith('deepdarts_d2');
});
