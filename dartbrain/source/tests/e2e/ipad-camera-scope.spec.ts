import { expect } from '@playwright/test';
import { test } from './dartbrain-fixtures';

test('a local camera session closes on entry to a one-player online match', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException('Camera permission declined', 'NotAllowedError');
    };
  });
  await page.goto('/');
  const startCamera = 'USB-Kamera auf diesem iPad verwenden';
  const panel = page.getByTestId('ipad-camera-panel');
  await page.getByRole('button', { name: startCamera }).click();
  await expect(panel).toBeVisible();
  await page.getByRole('button', { name: 'Online Match', exact: true }).click();
  await page.waitForURL('**/lobby/**');
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole('button', { name: startCamera })).toHaveCount(0);

  await page.getByRole('textbox', { name: 'New player' }).fill('Ben');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Start Match' }).click();
  await page.waitForURL('**/match/**');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Submit Visit' })).toBeVisible();
  await page.getByRole('button', { name: 'Cameras', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pair scoring device' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: startCamera })).toHaveCount(0);
  await expect(panel).toHaveCount(0);
});
