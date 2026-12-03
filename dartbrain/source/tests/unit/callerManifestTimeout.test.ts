import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../../src/client/components/dartbrain/settingsApi', () => ({ settingsRequest: api.request, errorText: String }));
beforeEach(() => { vi.useFakeTimers(); vi.resetModules(); api.request.mockReset(); });
afterEach(() => vi.useRealTimers());
describe('shared caller manifest deadline', () => {
  it('times out a stalled request, aborts its transport, and permits a fresh retry', async () => {
    const { getCallerManifest } = await import('../../src/client/hooks/useCallerLibrary');
    let signal: AbortSignal | undefined;
    api.request.mockImplementationOnce((_route, options) => {
      signal = options.signal;
      return new Promise(() => {}); // The deadline must settle even if a broken transport ignores abort.
    });
    const first = getCallerManifest('test', 'r1', 'playback').catch(error => error);
    expect(getCallerManifest('test', 'r1', 'playback').catch(() => {})).toBeInstanceOf(Promise);
    expect(api.request).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(9999); expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect((await first).message).toContain('Zeitüberschreitung'); expect(signal?.aborted).toBe(true);
    const manifest = { id: 'test', revision: 'r1' };
    api.request.mockResolvedValueOnce({ data: manifest });
    expect(await getCallerManifest('test', 'r1', 'playback')).toEqual(manifest);
    expect(api.request).toHaveBeenCalledTimes(2);
    expect(await getCallerManifest('test', 'r1', 'playback')).toEqual(manifest);
    expect(api.request).toHaveBeenCalledTimes(2);
  });
});
