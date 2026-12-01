import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { operatorKey, test } from './dartbrain-fixtures';
import { pairingCode, setSwitch, setupLocalMatch, skipOnboarding, startScorerCamera } from './appHelpers';
import { installFakeCamera } from './fakeCamera';

async function enableTraining(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Erkennung & Trainingsbilder' }).click();
  const dialog = page.getByRole('dialog', { name: 'Erkennung & Trainingsbilder' });
  await dialog.getByLabel(/^Betreiberschlüssel/).fill(operatorKey);
  await dialog.getByRole('button', { name: 'Entsperren' }).click();
  const toggle = dialog.getByRole('switch', { name: /Trainingsbilder lokal speichern/i });
  await expect(toggle).not.toBeChecked();
  await setSwitch(toggle, true);
  const saved = page.waitForResponse(r => r.url().endsWith('/training') && r.request().method() === 'PUT');
  await dialog.getByRole('button', { name: 'Speichern', exact: true }).click();
  expect((await saved).ok()).toBe(true);
  await page.keyboard.press('Escape');
}

test('stores the winning model frame and attaches the tip marked on that original photo', async ({ browser, page, baseURL }) => {
  test.setTimeout(120_000);
  const cameraContext = await browser.newContext({ baseURL, permissions: ['camera'] });
  try {
    await setupLocalMatch(page, ['Ben'], 301);
    await enableTraining(page);
    await skipOnboarding(cameraContext);
    const camera = await cameraContext.newPage();
    const photo = fileURLToPath(new URL('../media/board-three-darts.jpg', import.meta.url));
    await installFakeCamera(camera, { darts: photo });
    await camera.goto('/scorer?e2e=1');
    await page.getByRole('button', { name: 'Cameras' }).first().click();
    await page.getByRole('button', { name: 'Pair scoring device' }).click();
    await camera.getByPlaceholder('CODE').fill((await pairingCode(page).innerText()).trim());
    await camera.getByRole('button', { name: 'Pair', exact: true }).click();
    await expect(camera.getByTestId('scorer-status')).toHaveText('Scoring for a player');
    await page.keyboard.press('Escape');
    await startScorerCamera(camera);
    await expect(page.getByText('Visit: 140')).toBeVisible({ timeout: 45_000 });

    const sampleLoaded = page.waitForResponse(r => /\/training\/samples\/[^/]+$/.test(r.url()) && r.status() === 200);
    await page.getByRole('button', { name: /^Wurf 2 korrigieren:/ }).click();
    const loaded = await sampleLoaded;
    const original = await loaded.json();
    const photoResponse = await page.request.get(loaded.url() + '/image');
    expect(photoResponse.ok()).toBe(true);
    const png = await photoResponse.body();
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(png.readUInt32BE(16)).toBe(original.metadata.modelSize);
    expect(png.readUInt32BE(20)).toBe(original.metadata.modelSize);
    expect(original.annotatedTip).toBeNull();
    expect(original.reviewStatus).toBe('unreviewed');
    expect((await camera.request.get(loaded.url())).status()).toBe(404);

    const review = page.getByRole('dialog', { name: 'Wurf 2 korrigieren' });
    const image = review.getByTestId('dart-review-image');
    await expect(image).toBeVisible();
    const exact = review.getByTestId('dart-review-exact');
    const bounds = await exact.boundingBox();
    if (!bounds) throw new Error('Review photo is not visible');
    await exact.click({ position: { x: bounds.width * .48, y: bounds.height * .52 } });
    await review.getByRole('button', { name: 'Markierung übernehmen' }).click();
    await expect.poll(async () => (await (await page.request.get(loaded.url())).json()).annotatedTip).not.toBeNull();
    const updated = await (await page.request.get(loaded.url())).json();
    expect(updated.reviewStatus).toBe('tip_confirmed');
    expect(updated.predicted).toEqual(original.predicted);
    expect(updated.metadata).toEqual(original.metadata);
    expect(await (await page.request.get(loaded.url() + '/image')).body()).toEqual(png);
    await expect(page.locator('[data-visit-slot]')).toHaveCount(3);
  } finally {
    await cameraContext.close();
  }
});
