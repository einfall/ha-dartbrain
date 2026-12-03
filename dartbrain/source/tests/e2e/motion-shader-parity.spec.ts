import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect } from '@playwright/test';

// Opt in on a machine with a WebGPU adapter. A software adapter is useful for shader correctness;
// only a physical adapter can support device-specific parity/performance claims.
test('removing the unused raw-gray output preserves motion pipeline results', async ({ page }) => {
  test.skip(process.env.MOTION_SHADER_PARITY !== '1', 'Requires an explicitly selected WebGPU adapter');
  const source = readFileSync(process.env.MOTION_SHADER_SOURCE ?? resolve('src/client/vision/motion.ts'), 'utf8');
  const extract = (name: string) => {
    const shader = source.match(new RegExp(`const ${name} = \\x60([\\s\\S]*?)\\x60;`))?.[1];
    if (!shader) throw new Error(`Missing shader ${name}`);
    return shader.replaceAll('${WEBGPU_MOTION_WORKGROUP_SIZE}', '16');
  };
  const original = readFileSync(resolve('tests/fixtures/motion-hblur-before-cleanup.wgsl'), 'utf8');
  await page.route('http://127.0.0.1:39147/**', route => route.fulfill({ contentType: 'text/html', body: '<html>Motion shader parity</html>' }));
  await page.goto('http://127.0.0.1:39147/');
  const result = await page.evaluate(async ({ original, optimized, aggregate }) => {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) throw new Error('No WebGPU adapter: parity was not measured');
    const device = await adapter.requestDevice();
    const errors: string[] = [];
    device.addEventListener('uncapturederror', event => { errors.push(event.error.message); });
    const pipeline = async (label: string, code: string) => {
      const module = device.createShaderModule({ label, code });
      const compilation = await module.getCompilationInfo();
      const failures = compilation.messages.filter(message => message.type === 'error');
      if (failures.length) throw new Error(failures.map(message => message.message).join('\n'));
      return device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'main' } });
    };
    const [oldPipeline, newPipeline, aggregatePipeline] = await Promise.all([
      pipeline('original horizontal', original), pipeline('optimized horizontal', optimized), pipeline('vertical/diff/aggregate', aggregate),
    ]);
    let comparedPixels = 0;
    let comparedTiles = 0;
    let frames = 0;
    let oldMs = 0;
    let newMs = 0;
    const cases = [
      { size: 32, sourceSize: 32 }, // Ordinary already-resized bitmap.
      { size: 240, sourceSize: 240 }, // Production analysis size.
      { size: 32, sourceSize: 64 }, // Browser ignoring createImageBitmap resize options.
    ];
    for (const { size, sourceSize } of cases) {
      const resources: Array<GPUBuffer | GPUTexture> = [];
      const buffer = (size: number, usage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST) => {
        const value = device.createBuffer({ size, usage }); resources.push(value); return value;
      };
      const bytes = size * size * 4;
      const texture = device.createTexture({ size: [sourceSize, sourceSize], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
      resources.push(texture);
      const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
      const params = buffer(16, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
      const verticalParams = buffer(32, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
      device.queue.writeBuffer(params, 0, new Uint32Array([size, 0, 0, 0]));
      const makePath = (horizontal: GPUComputePipeline, old: boolean) => {
        const raw = old ? buffer(bytes) : null;
        const hBlur = buffer(bytes);
        const blurred = buffer(bytes);
        const previous = buffer(bytes);
        const counts = buffer(64 * 4);
        const readback = buffer(bytes * 2 + 64 * 4, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
        const hBindings: GPUBindGroupEntry[] = [
          { binding: 0, resource: texture.createView() }, { binding: 1, resource: sampler },
          ...(raw ? [{ binding: 2, resource: { buffer: raw } }] : []),
          { binding: old ? 3 : 2, resource: { buffer: hBlur } },
          { binding: old ? 4 : 3, resource: { buffer: params } },
        ];
        const hGroup = device.createBindGroup({ layout: horizontal.getBindGroupLayout(0), entries: hBindings });
        const vGroup = device.createBindGroup({ layout: aggregatePipeline.getBindGroupLayout(0), entries: [
          { binding: 0, resource: { buffer: hBlur } }, { binding: 1, resource: { buffer: blurred } },
          { binding: 2, resource: { buffer: previous } }, { binding: 3, resource: { buffer: counts } },
          { binding: 4, resource: { buffer: verticalParams } },
        ] });
        return { horizontal, hGroup, vGroup, hBlur, blurred, previous, counts, readback };
      };
      const paths = [makePath(oldPipeline, true), makePath(newPipeline, false)];
      try {
        for (let frame = 0; frame < 8; frame += 1) {
          const rgba = new Uint8Array(sourceSize * sourceSize * 4);
          for (let y = 0; y < sourceSize; y += 1) for (let x = 0; x < sourceSize; x += 1) {
            const index = (y * sourceSize + x) * 4;
            const noise = ((x * 73 + y * 151 + 17) ^ (x * y * 13)) & 255;
            // Flat extremes, primary colours, stationary noise, an interior dart-like patch, and an
            // edge patch exercise first-frame history, no change, blur clamping and downsampling.
            let rgb = frame === 0 ? [0, 0, 0] : frame === 1 ? [255, 255, 255]
              : frame === 2 ? [255, 0, 0] : frame === 3 ? [0, 255, 0] : [noise, noise / 2, 255 - noise];
            if (frame === 6 && x > sourceSize / 3 && x < sourceSize / 2 && y > sourceSize / 3 && y < sourceSize / 2) rgb = [128, 128, 128];
            if (frame === 7 && x < sourceSize / 8 && y < sourceSize / 8) rgb = [255, 0, 255];
            rgba.set([...rgb, 255], index);
          }
          device.queue.writeTexture({ texture }, rgba, { bytesPerRow: sourceSize * 4 }, [sourceSize, sourceSize]);
          device.queue.writeBuffer(verticalParams, 0, new Uint32Array([size, 25, frame > 0 ? 1 : 0,
            new Uint32Array(new Float32Array([0.2]).buffer)[0], 8, 8, 0, 0]));
          const outputs: Uint32Array[] = [];
          for (const [index, path] of paths.entries()) {
            const started = performance.now();
            device.queue.writeBuffer(path.counts, 0, new Uint32Array(64));
            const encoder = device.createCommandEncoder();
            const pass = encoder.beginComputePass();
            pass.setPipeline(path.horizontal); pass.setBindGroup(0, path.hGroup);
            pass.dispatchWorkgroups(Math.ceil(size / 16), Math.ceil(size / 16));
            pass.setPipeline(aggregatePipeline); pass.setBindGroup(0, path.vGroup);
            pass.dispatchWorkgroups(Math.ceil(size / 16), Math.ceil(size / 16));
            pass.end();
            encoder.copyBufferToBuffer(path.hBlur, 0, path.readback, 0, bytes);
            encoder.copyBufferToBuffer(path.blurred, 0, path.readback, bytes, bytes);
            encoder.copyBufferToBuffer(path.counts, 0, path.readback, bytes * 2, 64 * 4);
            encoder.copyBufferToBuffer(path.blurred, 0, path.previous, 0, bytes);
            device.queue.submit([encoder.finish()]);
            await path.readback.mapAsync(GPUMapMode.READ);
            outputs.push(new Uint32Array(path.readback.getMappedRange().slice(0)));
            path.readback.unmap();
            if (index === 0) oldMs += performance.now() - started;
            else newMs += performance.now() - started;
          }
          const mismatch = outputs[0].findIndex((value, index) => value !== outputs[1][index]);
          if (mismatch !== -1) throw new Error(`Mismatch at size ${size}/${sourceSize}, frame ${frame}, output ${mismatch}`);
          comparedPixels += size * size * 2;
          comparedTiles += 64;
          frames += 1;
        }
      } finally { resources.forEach(resource => resource.destroy()); }
    }
    await device.queue.onSubmittedWorkDone();
    device.destroy();
    return { frames, comparedPixels, comparedTiles, errors, oldMs, newMs,
      adapter: { vendor: adapter.info.vendor, architecture: adapter.info.architecture, description: adapter.info.description } };
  }, { original, optimized: extract('WEBGPU_MOTION_HBLUR_SHADER'), aggregate: extract('WEBGPU_MOTION_VBLUR_DIFF_AGGREGATE_SHADER') });
  expect(result.errors).toEqual([]);
  expect(result.frames).toBe(24);
  expect(result.comparedTiles).toBe(1536);
  test.info().annotations.push({ type: 'WebGPU adapter', description: JSON.stringify(result) });
});
