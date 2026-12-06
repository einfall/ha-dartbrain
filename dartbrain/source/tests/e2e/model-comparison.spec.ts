import { expect } from '@playwright/test';
import { existsSync } from 'node:fs';
import { openCollectionTab } from './collectionHelpers';
import { test } from './dartbrain-fixtures';

for (const viewport of [{ width: 1024, height: 768 }, { width: 768, height: 1024 }]) {
  test(`compares actual model files on the same reference images at ${viewport.width}×${viewport.height}`, async ({ page }) => {
    test.skip(!existsSync(new URL('../../src/client/public/models/dartscribe.onnx', import.meta.url)), 'Run npm run models:dartscribe first.');
    test.setTimeout(150_000);
    await page.setViewportSize(viewport);
    const externalRequests: string[] = [];
    page.on('request', request => { if (request.url().endsWith('/models/dartscribe.onnx')) externalRequests.push(request.url()); });
    await page.goto('/');
    const menu = await openCollectionTab(page);
    expect(externalRequests).toHaveLength(0);
    await menu.getByRole('button', { name: 'Erkennungsmodelle vergleichen', exact: true }).click();
    const section = menu.getByRole('region', { name: 'Erkennungsmodelle vergleichen', exact: true });
    await expect(section.getByRole('checkbox', { name: 'DartBrain 1280', exact: true })).toBeChecked();
    await expect(section.getByRole('checkbox', { name: 'dartscribe', exact: true })).toBeChecked();
    expect(externalRequests).toHaveLength(0);
    await section.getByRole('checkbox', { name: 'DartBrain 960', exact: true }).check();
    if (viewport.height > viewport.width) await section.getByLabel('Gemeinsame Spitzenkonfidenz (%)').fill('10');
    await section.getByRole('button', { name: 'Vergleich starten', exact: true }).click();
    const table = section.getByRole('table', { name: 'Messwerte je Modell' });
    await expect(table).toBeVisible({ timeout: 120_000 });
    expect(externalRequests).toHaveLength(1);
    await expect(section.getByRole('alert')).toHaveCount(0);
    for (const model of ['DartBrain 1280', 'dartscribe', 'DartBrain 960']) {
      const cells = table.getByRole('row').filter({ has: page.getByRole('rowheader', { name: model, exact: true }) }).getByRole('cell');
      await expect(cells.first()).toHaveText('2 / 2');
      await expect(cells.nth(1)).toHaveText(/\d \/ 3/);
      await expect(cells.nth(4)).toHaveText('–');
      await expect(cells.last()).toContainText('ms');
    }
    await section.getByLabel('Originalbild mit Spitzenmarkierungen').selectOption('darts');
    await expect(section.getByRole('img', { name: 'Referenzscheibe mit drei Darts', exact: true })).toHaveCount(3);
    await expect(section.locator('figure').filter({ hasText: 'DartBrain 1280' }).locator('.model-comparison__marker')).toHaveCount(3);
    console.log(`Reference benchmark ${viewport.width}×${viewport.height}: ${await table.innerText()}`);
  });
}

test('reports a missing local ONNX artifact and still compares the original model', async ({ page }) => {
  test.setTimeout(150_000);
  await page.route('**/models/dartscribe.onnx', route => route.fulfill({ status: 404 }));
  await page.goto('/');
  const menu = await openCollectionTab(page);
  await menu.getByRole('button', { name: 'Erkennungsmodelle vergleichen', exact: true }).click();
  const section = menu.getByRole('region', { name: 'Erkennungsmodelle vergleichen', exact: true });
  await section.getByRole('button', { name: 'Vergleich starten', exact: true }).click();
  const table = section.getByRole('table', { name: 'Messwerte je Modell' });
  await expect(table).toBeVisible({ timeout: 120_000 });
  await expect(table.getByRole('row', { name: /^DartBrain 1280/ }).getByRole('cell').first()).toHaveText('2 / 2');
  await expect(table.getByRole('row', { name: /^dartscribe/ }).getByRole('cell').first()).toHaveText('0 / 2');
  await expect(section.getByRole('alert')).toContainText('dartscribe');
});
