import { fileURLToPath } from 'node:url';
import { expect } from '@playwright/test';
import { test } from './dartbrain-fixtures';
import { installFakeCamera } from './fakeCamera';

test.use({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true });

test('checks a private local camera before play without requiring the checklist to start', async ({ page }) => {
  test.setTimeout(60_000);
  await installFakeCamera(page, {
    empty: fileURLToPath(new URL('../media/board-empty.jpg', import.meta.url)),
  }, { devices: [{ deviceId: 'check-usb', label: 'USB-Kamera' }] });
  const profile = await page.request.post('/api/dartbrain/profiles', { data: { name: 'Ben', avatarId: null } });
  expect(profile.ok()).toBe(true);
  await page.goto('/');
  await page.getByRole('button', { name: 'Spielen', exact: true }).click();
  await page.getByRole('button', { name: 'Kamera-Check', exact: true }).click();
  const check = page.getByRole('dialog', { name: 'Kamera-Check', exact: true });
  await expect(check.getByText('Die Kamera dieses Geräts ist noch nicht verbunden.', { exact: false })).toBeVisible();
  await expect(check.getByRole('checkbox', { name: 'Die ganze Scheibe ist zu sehen' })).toHaveCount(0);
  await expect(page.getByTestId('ipad-camera-panel')).toHaveCount(0);

  await check.getByRole('button', { name: 'USB-Kamera auf diesem Gerät verwenden', exact: true }).click();
  const camera = check.getByLabel('Kamera auf diesem Gerät', { exact: true });
  await expect(camera).toBeEnabled({ timeout: 25_000 });
  await camera.selectOption('check-usb');
  await expect(check.getByText('Kamera verbunden. Vorschau verfügbar.')).toBeVisible({ timeout: 25_000 });
  const framing = check.getByRole('checkbox', { name: 'Die ganze Scheibe ist zu sehen' });
  await framing.check();
  await expect(framing).toBeChecked();
  await expect(check.getByRole('checkbox', { name: 'Es stecken keine Darts in der Scheibe' })).not.toBeChecked();
  await check.getByRole('button', { name: 'Zur Spielvorbereitung' }).click();
  await expect(check).toHaveCount(0);

  await page.getByRole('group', { name: 'Spieler auswählen' }).getByRole('button', { name: 'Ben', exact: true }).click();
  await page.getByRole('button', { name: 'Spiel erstellen', exact: true }).click();
  await page.waitForURL('**/match/**');
});
