import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ loadLiteRt: vi.fn(), getWebGpuDevice: vi.fn() }));
vi.mock('@litertjs/core', () => ({ ...mocks, isWebGPUSupported: () => false,
  setWebGpuDevice: vi.fn(), loadAndCompile: vi.fn(), Tensor: class {} }));
vi.mock('../../src/client/lib/cameraDiagnostics', () => ({
  traceCameraStep: (_step: string, operation: () => unknown) => operation(),
}));

beforeEach(() => { vi.resetModules(); vi.clearAllMocks(); vi.stubGlobal('crossOriginIsolated', false); });
afterEach(() => { vi.unstubAllGlobals(); });

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

describe('LiteRT initialization retry', () => {
  it('shares each in-flight attempt, then retries once after a failed attempt', async () => {
    const first = deferred();
    const second = deferred();
    mocks.loadLiteRt.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { ensureLiteRtReady } = await import('../../src/client/vision/model');
    const initial = [ensureLiteRtReady(), ensureLiteRtReady(), ensureLiteRtReady()];
    const observed = Promise.allSettled(initial);
    expect(mocks.loadLiteRt).toHaveBeenCalledOnce();
    first.reject(new Error('temporary WASM download failure'));
    expect((await observed).map(result => result.status)).toEqual(['rejected', 'rejected', 'rejected']);
    const retry = [ensureLiteRtReady(), ensureLiteRtReady()];
    expect(mocks.loadLiteRt).toHaveBeenCalledTimes(2);
    second.resolve();
    await Promise.all(retry);
    await ensureLiteRtReady();
    expect(mocks.loadLiteRt).toHaveBeenCalledTimes(2);
    expect(mocks.getWebGpuDevice).toHaveBeenCalledOnce();
  });

  it('allows a new shared attempt after both threaded and single-threaded initialization fail', async () => {
    vi.stubGlobal('crossOriginIsolated', true);
    mocks.loadLiteRt.mockRejectedValueOnce(new Error('threads unavailable'))
      .mockRejectedValueOnce(new Error('single-threaded download failed')).mockResolvedValueOnce(undefined);
    const { ensureLiteRtReady } = await import('../../src/client/vision/model');
    const first = await Promise.allSettled([ensureLiteRtReady(), ensureLiteRtReady()]);
    expect(first.map(result => result.status)).toEqual(['rejected', 'rejected']);
    await Promise.all([ensureLiteRtReady(), ensureLiteRtReady()]);
    expect(mocks.loadLiteRt.mock.calls).toEqual([
      ['/wasm/', { threads: true }], ['/wasm/'], ['/wasm/', { threads: true }],
    ]);
  });
});
