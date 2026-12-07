import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import type { VisitFixtureOptions } from './visitInputFixture';

async function render(page: Page, options: VisitFixtureOptions) {
  await page.evaluate((options) => window.renderVisitFixture(options), options);
  await expect(page.getByTestId('dart-evidence')).toHaveCount(options.count ?? 3);
}

async function geometry(page: Page) {
  return page.locator('.visit-input').evaluate((root) => {
    const rect = (element: Element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    };
    return {
      direction: (root as HTMLElement).dataset.visitDirection,
      root: rect(root),
      footer: root.querySelector('[data-testid="visit-footer"]') ? rect(root.querySelector('[data-testid="visit-footer"]')!) : null,
      pairs: [...root.querySelectorAll('.visit-input__dart')].map((pair) => ({
        slot: rect(pair.querySelector('[data-visit-slot]')!),
        space: rect(pair.querySelector('[data-testid="visit-evidence-space"]')!),
        tile: rect(pair.querySelector('[data-testid="dart-evidence"]')!),
      })),
    };
  });
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async (path) => { await import(/* @vite-ignore */ path); },
    `/@fs/${fileURLToPath(new URL('./visitInputFixture.tsx', import.meta.url))}`);
});

test('selects the larger squares and preserves alignment while resizing', async ({ page }) => {
  for (const [width, height, count, direction] of [
    [600, 300, 3, 'row'], [180, 900, 3, 'column'],
    [300, 900, 3, 'column'], [300, 400, 3, 'row'],
    [180, 900, 1, 'row'], [220, 1500, 6, 'column'], [750, 300, 6, 'row'],
  ] as const) {
    await render(page, { width, height, count });
    await expect(page.locator('.visit-input')).toHaveAttribute('data-visit-direction', direction);
    const layout = await geometry(page);
    const first = layout.pairs[0];
    for (const { slot, space, tile } of layout.pairs) {
      expect(Math.abs(tile.width - tile.height)).toBeLessThanOrEqual(1);
      expect(Math.abs(tile.width - Math.min(slot.width, space.height))).toBeLessThanOrEqual(1);
      expect(Math.abs(tile.x + tile.width / 2 - slot.x - slot.width / 2)).toBeLessThanOrEqual(1);
      expect(Math.abs(tile.y + tile.height / 2 - space.y - space.height / 2)).toBeLessThanOrEqual(1);
      expect(tile.y).toBeGreaterThan(slot.y + slot.height);
      expect(Math.abs((direction === 'row' ? slot.y : slot.x) - (direction === 'row' ? first.slot.y : first.slot.x))).toBeLessThanOrEqual(1);
      expect(Math.abs(tile.width - first.tile.width)).toBeLessThanOrEqual(1);
    }
    expect(Math.abs(first.slot.y - layout.root.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(layout.footer!.y + layout.footer!.height - layout.root.y - layout.root.height)).toBeLessThanOrEqual(1);
  }
});

test('remeasures wrapped labels and footer changes without oscillating', async ({ page }) => {
  const slots = ['A long score label with several words', 'T20', 'BONUS'];
  await render(page, { width: 220, height: 700, slots });
  await expect(page.locator('.visit-input')).toHaveAttribute('data-visit-direction', 'column');
  let layout = await geometry(page);
  expect(layout.pairs[0].slot.height).toBeGreaterThan(40);
  expect(layout.pairs[0].slot.height).toBe(layout.pairs[1].slot.height);

  await render(page, { width: 300, height: 600, footer: true });
  await expect(page.locator('.visit-input')).toHaveAttribute('data-visit-direction', 'row');
  await render(page, { width: 300, height: 600, footer: false });
  await expect(page.locator('.visit-input')).toHaveAttribute('data-visit-direction', 'column');
  layout = await geometry(page);
  expect(layout.footer).toBeNull();
  await page.getByTestId('visit-fixture').evaluate((element) => { element.style.width = '600px'; element.style.height = '300px'; });
  await expect(page.locator('.visit-input')).toHaveAttribute('data-visit-direction', 'row');
  await page.getByTestId('visit-fixture').evaluate((element) => { element.style.width = '180px'; element.style.height = '760px'; });
  await expect(page.locator('.visit-input')).toHaveAttribute('data-visit-direction', 'column');
  const changes = await page.locator('.visit-input').evaluate(async (root) => {
    let changes = 0;
    const observer = new MutationObserver(() => { changes++; });
    observer.observe(root, { attributes: true, attributeFilter: ['data-visit-direction'] });
    for (let i = 0; i < 10; i++) await new Promise(requestAnimationFrame);
    observer.disconnect();
    return changes;
  });
  expect(changes).toBe(0);
});

test('renders unavailable, unthrown, pending and received evidence states', async ({ page }) => {
  await render(page, { evidence: null });
  await expect(page.getByRole('img', { name: /evidence unavailable/ })).toHaveCount(3);
  await expect(page.getByTestId('dart-evidence').getByRole('button')).toHaveCount(0);

  await render(page, { evidence: [], slots: ['·', '·', { text: 'BONUS', tone: 'warning' }] });
  await expect(page.getByRole('img', { name: /evidence unavailable/ })).toHaveCount(0);
  await expect(page.getByTestId('dart-evidence').locator('svg')).toHaveCount(0);

  await render(page, { evidence: [], thrown: 1 });
  await expect(page.getByRole('img', { name: 'Dart 1 evidence unavailable' })).toBeVisible();
  await expect(page.getByRole('img', { name: /evidence unavailable/ })).toHaveCount(1);

  const image = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="green"/></svg>';
  await render(page, { evidence: [image], thrown: 1 });
  await expect(page.getByRole('img', { name: /evidence unavailable/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Dart 1 evidence', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Dart evidence' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.getByRole('button', { name: 'Zurück', exact: true }).click();
  await expect(page.getByTestId('dart-evidence').locator('img')).toHaveCount(0);
  await expect(page.getByRole('img', { name: /evidence unavailable/ })).toHaveCount(0);
});

test('says where each dart came from, on the tile and in the popup', async ({ page }) => {
  const image = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="green"/></svg>';
  await render(page, {
    thrown: 3,
    evidence: [image, image, undefined],
    detections: [
      { expectedScorers: 3, reportingScorers: 2, contributingScorers: 2, winningScorer: 'Left phone', winningScorerId: 'left-phone', winningConfidence: 0.9 },
      undefined,
      { expectedScorers: 1, reportingScorers: 1, contributingScorers: 1, winningScorer: 'Phone (2)', winningScorerId: 'phone-2', winningConfidence: 0.8 },
    ],
  });

  const tiles = page.getByTestId('dart-evidence');
  await expect(tiles.nth(0)).toHaveAttribute('title', 'Detected by Left phone (2/2/3)');
  await expect(tiles.nth(1)).toHaveAttribute('title', 'Manually added');
  // No picture, but the dart is there and so is where it came from.
  await expect(tiles.nth(2)).toHaveAttribute('title', 'Detected by Phone (2) (1/1/1)');

  await page.getByRole('button', { name: 'Dart 1 evidence', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Dart evidence' }).getByTestId('dart-origin'))
    .toHaveText('Detected by Left phone (2/2/3)');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();

  await page.getByRole('button', { name: 'Dart 2 evidence', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Dart evidence' }).getByTestId('dart-origin'))
    .toHaveText('Manually added');
  await page.keyboard.press('Escape');

  await render(page, { thrown: 0, evidence: [] });
  await expect(page.locator('[data-testid="dart-evidence"][title]')).toHaveCount(0);
});

for (const scheme of ['dark', 'light'] as const) {
  test(`uses readable no-evidence placeholders in ${scheme} mode`, async ({ page }) => {
    await render(page, { scheme });
    const placeholders = page.getByRole('img', { name: /evidence unavailable/ });
    await expect(placeholders).toHaveCount(3);
    await expect(page.getByText('Kein Trefferbild', { exact: true })).toHaveCount(3);
    const colors = await page.getByText('Kein Trefferbild', { exact: true }).first().evaluate((tile) => ({
      foreground: getComputedStyle(tile).color,
      background: getComputedStyle(tile.closest('[data-testid="dart-evidence"]')!).backgroundColor,
    }));
    const luminance = (css: string) => {
      const values = css.match(/[\d.]+/g)!.slice(0, 3).map(Number).map(v => {
        const s = v / 255; return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4;
      });
      return values[0] * .2126 + values[1] * .7152 + values[2] * .0722;
    };
    const [a, b] = [luminance(colors.foreground), luminance(colors.background)].sort((a, b) => b - a);
    expect((a + .05) / (b + .05)).toBeGreaterThanOrEqual(4.5);
    await expect(page.getByTestId('top-camera').locator('svg')).toHaveAttribute('width', '20');
    await expect(page.getByTestId('top-camera').locator('path')).toHaveCount(1);
  });
}

const cameraHit = { expectedScorers: 1, reportingScorers: 1, contributingScorers: 1,
  winningScorer: 'Kamera', winningScorerId: 'c1', winningConfidence: 0.91 };
const reviewImage = '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="green"/></svg>';

test('quick review keeps the recorded value and offers correction or deletion for the selected camera dart', async ({ page }) => {
  await page.route('**/training/samples/dart-0', route => route.fulfill({ status: 404 }));
  await render(page, { thrown: 2, detections: [cameraHit], reviewable: true,
    evidence: ['data:image/svg+xml,' + encodeURIComponent(reviewImage)], evidenceTips: [[0.43, 0.32]] });
  const action = page.getByRole('button', { name: 'Wurf 1 prüfen', exact: true });
  await expect(page.getByRole('button', { name: 'Wurf 2 prüfen', exact: true })).toHaveCount(0);
  await action.click();
  const review = page.getByRole('dialog', { name: 'Wurf 1 prüfen', exact: true });
  await expect(review.getByText('Erkannt als T20 · 60 Punkte')).toBeVisible();
  await expect(review.getByText(/Modellname nicht protokolliert · 91\s*%/)).toBeVisible();
  await expect(review.getByText('Nicht protokolliert', { exact: true })).toBeVisible();
  await expect(review.getByRole('img', { name: 'Kameraausschnitt des Treffers' })).toBeVisible();
  await review.getByRole('button', { name: 'Bestätigen', exact: true }).click();
  await expect(review).toBeHidden();
  expect(await page.evaluate(() => window.reviewResult)).toBeUndefined();
  await expect(page.getByText('Treffer prüfen', { exact: true })).toHaveCount(0);

  await action.click();
  await review.getByRole('button', { name: 'Korrigieren', exact: true }).click();
  const correction = page.getByRole('dialog', { name: 'Wurf 1 korrigieren', exact: true });
  await correction.getByRole('button', { name: 'Auf der Scheibe korrigieren' }).click();
  await expect(correction.getByTestId('dartboard')).toBeVisible();
  await correction.getByRole('button', { name: 'Abbrechen' }).click();

  await action.click();
  await review.getByRole('button', { name: 'Doppelzählung löschen', exact: true }).click();
  expect(await page.evaluate(() => window.deletedDart)).toEqual({
    visitId: 'test-visit', dartId: 'dart-0', expected: 'dart-0/500000/736000/T20',
  });
});

test('reviews a wire hit on its cropped original and confirms only an explicitly marked point', async ({ page }) => {
  await page.route('**/training/samples/dart-0', route => route.fulfill({ json: {
    metadata: { homography: [1e6, 0, 0, 0, -1e6, 1e6, 0, 0, 1], lensCalibration: 0,
      tip: [0.5, 0.264], modelKey: 's_960', modelSize: 960 }, annotatedTip: null,
  } }));
  await page.route('**/training/samples/dart-0/image', route => route.fulfill({ contentType: 'image/svg+xml', body: reviewImage }));
  await render(page, { thrown: 2, detections: [cameraHit], reviewable: true });
  await expect(page.getByText('Treffer prüfen', { exact: true })).toHaveCount(1);
  await page.getByRole('button', { name: /Wurf 1 korrigieren/ }).click();
  await expect(page.getByRole('img', { name: 'Erkannte Spitze' })).toBeVisible();
  await page.getByRole('button', { name: 'Ganzes Bild zeigen' }).click();
  const box = (await page.getByTestId('dart-review-exact').boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.getByRole('button', { name: 'Markierung übernehmen' }).click();
  const result = await page.evaluate(() => window.reviewResult);
  expect(result?.label).toBe('DB');
  expect(result?.tip?.[0]).toBeCloseTo(0.5, 2);
  expect(result?.tip?.[1]).toBeCloseTo(0.5, 2);
  // The scoring acknowledgement can retain the original score when the owner confirms it.
  await render(page, { thrown: 1, detections: [cameraHit], reviewable: true, confirmed: true });
  await expect(page.getByText('Treffer prüfen', { exact: true })).toHaveCount(0);
});

test('shows model confidence for the selected camera when opening a hit image', async ({ page }) => {
  const metadata = { homography: [1e6, 0, 0, 0, -1e6, 1e6, 0, 0, 1], lensCalibration: 0,
    tip: [0.5, 0.264], modelKey: 's_960', modelSize: 960 };
  await page.route('**/training/samples/dart-0', route => route.fulfill({ json: {
    metadata, annotatedTip: null, imageId: 'original',
    views: [
      { id: 'original', cameraName: 'Kamera', metadata },
      { id: 'alternate', cameraName: 'Zweite Kamera', metadata,
        labels: [{ id: 'point', dartId: 'dart-0', visibility: 'visible' }],
        predictions: [{ id: 'point', image: [0.5, 0.264], confidence: 0.85,
          recognition: { model: 's_960', confidence: 0.85, tipDetector: 'deepdarts_d2', tipDetectorQueried: true } }],
      },
    ],
  } }));
  await page.route('**/training/**/image', route => route.fulfill({ contentType: 'image/svg+xml', body: reviewImage }));
  await render(page, { thrown: 1, detections: [{ ...cameraHit,
    recognition: { model: 's_1280', confidence: 0.91, tipDetector: 'dart_sense', tipDetectorQueried: true, tipConfidence: 0.72 } }],
    reviewable: true, evidence: ['data:image/svg+xml,' + encodeURIComponent(reviewImage)] });
  await page.getByRole('button', { name: 'Dart 1 evidence', exact: true }).click();
  const photo = page.getByRole('dialog', { name: 'Dart evidence', exact: true });
  await expect(photo.getByText(/DartBrain 1280 · 91\s*%/)).toBeVisible();
  await expect(photo.getByText(/Dart Sense · ONNX · 72\s*%/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(photo).toBeHidden();
  await page.getByRole('button', { name: 'Wurf 1 prüfen', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Wurf 1 prüfen', exact: true });
  await expect(dialog.getByText(/DartBrain 1280 · 91\s*%/)).toBeVisible();
  await expect(dialog.getByText(/Dart Sense · ONNX · 72\s*%/)).toBeVisible();
  await dialog.getByLabel('Kameraperspektive').click();
  await page.getByRole('option', { name: 'Zweite Kamera' }).click();
  await expect(dialog.getByText(/DartBrain 960 · 85\s*%/)).toBeVisible();
  await expect(dialog.getByText('DeepDarts D2 · TFLite · kein passender Treffer')).toBeVisible();
});

test('shows the projected still marker when exact samples are disabled and keeps board correction available', async ({ page }) => {
  await page.route('**/training/samples/dart-0', route => route.fulfill({ status: 404 }));
  await render(page, { thrown: 1, detections: [cameraHit], reviewable: true,
    evidence: ['data:image/svg+xml,' + encodeURIComponent(reviewImage)], evidenceTips: [[0.43, 0.32]] });
  await page.getByRole('button', { name: /Wurf 1 korrigieren/ }).click();
  const marker = page.getByRole('img', { name: 'Projizierte Trefferposition im Kameraausschnitt' });
  await expect(marker).toBeVisible();
  expect(await marker.evaluate(el => (el as HTMLElement).style.left)).toBe('43%');
  await expect(page.getByRole('button', { name: 'Markierung übernehmen' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Auf der Scheibe korrigieren' }).click();
  await expect(page.locator('.visit-input__correction-board')).toBeVisible();
});
