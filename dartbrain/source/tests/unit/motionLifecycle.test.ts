import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMotionDetector } from '../../src/client/vision/motion';

const mocks = vi.hoisted(() => ({ getWebGpuDevice: vi.fn() }));
vi.mock('@litertjs/core', () => ({ getWebGpuDevice: mocks.getWebGpuDevice }));
vi.mock('../../src/client/lib/cameraDiagnostics', () => ({ cameraDiagnostic: vi.fn(), cameraDiagnosticError: vi.fn() }));

beforeEach(() => {
  vi.useFakeTimers();
  mocks.getWebGpuDevice.mockReturnValue(null);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.clearAllMocks(); });

function detector(preview = { videoWidth: 0, videoHeight: 0 } as HTMLVideoElement) {
  const callbacks = { onReport: vi.fn(), onTiles: vi.fn(), onTrigger: vi.fn(), onArmedChange: vi.fn(), onBoardSample: vi.fn() };
  return { ...callbacks, motion: createMotionDetector({ preview, canArm: () => true,
    canTrigger: () => true, isTriggerBusy: () => false, ...callbacks }) };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

describe('motion detector teardown', () => {
  it('cancels its interval, loop and badge timers permanently while reset still permits rearming', async () => {
    const { motion, ...callbacks } = detector();
    motion.arm();
    await vi.advanceTimersByTimeAsync(0);
    motion.reset();
    motion.arm();
    await vi.advanceTimersByTimeAsync(0);
    expect(motion.isArmed()).toBe(true);
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    const disposing = motion.dispose();
    expect(motion.dispose()).toBe(disposing);
    await disposing;
    expect(motion.isArmed()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    Object.values(callbacks).forEach(callback => callback.mockClear());
    motion.arm();
    motion.reset();
    motion.setForceCpu(true);
    motion.queueTriggerIfArmed();
    motion.flushQueuedTrigger();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(vi.getTimerCount()).toBe(0);
    Object.values(callbacks).forEach(callback => expect(callback).not.toHaveBeenCalled());
    await expect(motion.analyzeOnce()).rejects.toThrow('disposed');
  });

  it('releases the CPU canvas only on final disposal', async () => {
    const canvas = { width: 0, height: 0, getContext: vi.fn() };
    canvas.getContext.mockReturnValue({ drawImage: vi.fn(), getImageData: () => ({ data: new Uint8ClampedArray(240 * 240 * 4) }) });
    vi.stubGlobal('document', { createElement: () => canvas });
    const { motion } = detector({ videoWidth: 240, videoHeight: 240 } as HTMLVideoElement);
    motion.setForceCpu(true);
    await motion.analyzeOnce();
    motion.reset();
    expect(canvas.width).toBe(240);
    await motion.dispose();
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
  });

  it.each(['capture', 'readback'])('waits for GPU %s, suppresses late reports and releases owned resources once', async stage => {
    const reading = deferred();
    const buffers: Array<{ label: string; destroy: ReturnType<typeof vi.fn> }> = [];
    const mapAsync = vi.fn(() => stage === 'readback' ? reading.promise : Promise.resolve());
    const texture = { createView: () => ({}), destroy: vi.fn() };
    const pass = { setPipeline: vi.fn(), setBindGroup: vi.fn(), dispatchWorkgroups: vi.fn(), end: vi.fn() };
    const device = {
      createComputePipeline: () => ({ getBindGroupLayout: () => ({}) }),
      createShaderModule: vi.fn(), createSampler: vi.fn(), createBindGroup: vi.fn(),
      createTexture: () => texture,
      createBuffer: ({ label, size }: { label: string; size: number }) => {
        const buffer = { label, destroy: vi.fn(), mapAsync, getMappedRange: () => new ArrayBuffer(size), unmap: vi.fn() };
        buffers.push(buffer);
        return buffer;
      },
      createCommandEncoder: () => ({ beginComputePass: () => pass, copyBufferToBuffer: vi.fn(), finish: vi.fn() }),
      queue: { writeBuffer: vi.fn(), copyExternalImageToTexture: vi.fn(), submit: vi.fn() },
      pushErrorScope: vi.fn(), popErrorScope: vi.fn(async () => null), destroy: vi.fn(),
    };
    mocks.getWebGpuDevice.mockReturnValue(device);
    vi.stubGlobal('GPUBufferUsage', { STORAGE: 1, COPY_SRC: 2, COPY_DST: 4, MAP_READ: 8, UNIFORM: 16 });
    vi.stubGlobal('GPUTextureUsage', { COPY_DST: 1, TEXTURE_BINDING: 2, RENDER_ATTACHMENT: 4 });
    vi.stubGlobal('GPUMapMode', { READ: 1 });
    const createBitmap = vi.fn(async () => {
      if (stage === 'capture') await reading.promise;
      return { width: 240, height: 240, close: vi.fn() };
    });
    vi.stubGlobal('createImageBitmap', createBitmap);
    const { motion, ...callbacks } = detector({ videoWidth: 240, videoHeight: 240 } as HTMLVideoElement);
    motion.arm();
    await vi.advanceTimersByTimeAsync(0);
    expect(createBitmap).toHaveBeenCalledOnce();
    expect(mapAsync).toHaveBeenCalledTimes(stage === 'readback' ? 1 : 0);
    Object.values(callbacks).forEach(callback => callback.mockClear());

    let disposed = false;
    const disposing = motion.dispose().then(() => { disposed = true; });
    await Promise.resolve();
    expect(disposed).toBe(false);
    buffers.forEach(buffer => expect(buffer.destroy).not.toHaveBeenCalled());
    expect(texture.destroy).not.toHaveBeenCalled();
    reading.resolve();
    await disposing;
    await vi.advanceTimersByTimeAsync(1000);
    expect(buffers).toHaveLength(7);
    expect(buffers.map(buffer => buffer.label)).not.toContain('ADPA motion current gray');
    const hBlurBindings = device.createBindGroup.mock.calls.find(([group]) => group.label === 'ADPA motion h-blur bind group')![0].entries;
    expect(hBlurBindings.map((entry: GPUBindGroupEntry) => entry.binding)).toEqual([0, 1, 2, 3]);
    expect(hBlurBindings[2].resource.buffer.label).toBe('ADPA motion h-blur');
    expect(hBlurBindings[3].resource.buffer.label).toBe('ADPA motion h-blur params');
    buffers.forEach(buffer => expect(buffer.destroy).toHaveBeenCalledOnce());
    expect(texture.destroy).toHaveBeenCalledOnce();
    expect(device.destroy).not.toHaveBeenCalled();
    Object.values(callbacks).forEach(callback => expect(callback).not.toHaveBeenCalled());
    expect(vi.getTimerCount()).toBe(0);
    await motion.dispose();
    buffers.forEach(buffer => expect(buffer.destroy).toHaveBeenCalledOnce());
  });
});
