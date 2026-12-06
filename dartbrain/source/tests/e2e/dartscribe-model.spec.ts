import { existsSync } from 'node:fs';
import { expect } from '@playwright/test';
import { test } from './dartbrain-fixtures';
import { scoreFromBoardCoords } from '../../src/shared/scoring';

test('loads the pinned Dartscribe model locally and decodes real reference images', async ({ page }) => {
  test.skip(!existsSync(new URL('../../src/client/public/models/dartscribe.onnx', import.meta.url)), 'Run npm run models:dartscribe for the model integration test.');
  test.setTimeout(60_000);
  const modelRequests: string[] = [];
  page.on('request', request => {
    if (/dartscribe\.onnx|ort-wasm.*\.(?:mjs|wasm)/.test(request.url())) modelRequests.push(request.url());
  });
  await page.goto('/');
  expect(modelRequests).toEqual([]);
  const { results, boardTips, referenceTips } = await page.evaluate(async paths => {
    const { loadDartscribe } = await import(paths.dartscribe) as typeof import('../../src/client/vision/dartscribe');
    const { loadModel, unloadModel } = await import(paths.model) as typeof import('../../src/client/vision/model');
    const { postprocess } = await import(paths.postprocess) as typeof import('../../src/client/vision/postprocess');
    const { processPredictions, projectTipKeypoints } = await import(paths.pipeline) as typeof import('../../src/client/vision/predictionPipeline');
    const detector = await loadDartscribe();
    try {
      const boardRunner = await loadModel('/models/s_1280.tflite', 'wasm');
      let boardTips: { x: number; y: number; confidence: number }[] = [];
      let referenceTips: typeof boardTips = [];
      const references = ['empty', 'three-darts'];
      const results: number[][][] = [];
      for (const reference of references) {
        const image = new Image();
        image.src = '/reference/board-' + reference + '.jpg';
        await image.decode();
        const tips = await detector.detect(image);
        results.push(tips);
        if (reference === 'three-darts') {
          const source = await createImageBitmap(image);
          try {
            const { outputs } = await boardRunner.run(source, 1280, { framing: 'whole-square', forceCpuPreprocessing: true });
            const [points] = postprocess(outputs[0], outputs[1], 1280);
            const board = processPredictions(points, 0.85, 0.8);
            if (!board) throw new Error('DartBrain reference calibration failed.');
            referenceTips = board.tips;
            boardTips = projectTipKeypoints(tips, 0.1, 0, board.homography).tips;
          } finally { source.close(); }
        }
      }
      return { results, boardTips, referenceTips };
    } finally { await unloadModel(); await detector.release(); }
  }, { dartscribe: '/vision/dartscribe.ts', model: '/vision/model.ts', postprocess: '/vision/postprocess.ts', pipeline: '/vision/predictionPipeline.ts' });
  const fields = (tips: typeof boardTips) => tips.map(({ x, y }) => scoreFromBoardCoords(x, y).label).sort();
  expect(fields(referenceTips)).toEqual(['S20', 'T20', 'T20']);
  // The actual artifact underperforms on this fixture. Preserve this measured result instead
  // of weakening the live threshold to make the comparison appear favorable.
  expect(fields(boardTips)).toEqual(['S20', 'T5', 'miss']);
  expect(results[0]).toHaveLength(0);
  expect(results[1]).toHaveLength(3);
  expect(results[1].every(([x, y, confidence, cls]) => x >= 0 && x <= 1 && y >= 0 && y <= 1 && confidence >= 0.1 && confidence < 0.5 && cls === 8)).toBe(true);
  expect(modelRequests.some(url => url.endsWith('/models/dartscribe.onnx'))).toBe(true);
  expect(modelRequests.some(url => url.endsWith('.wasm'))).toBe(true);
  expect(modelRequests.every(url => new URL(url).origin === new URL(page.url()).origin)).toBe(true);
});
