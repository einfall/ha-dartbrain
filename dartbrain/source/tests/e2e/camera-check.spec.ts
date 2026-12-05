import { expect } from '@playwright/test';
import { test } from './dartbrain-fixtures';

test.use({ viewport: { width: 768, height: 1024 }, isMobile: true, hasTouch: true });

test('starts a local game without a camera check in the setup header', async ({ page }) => {
  const profile = await page.request.post('/api/dartbrain/profiles', { data: { name: 'Ben', avatarId: null } });
  expect(profile.ok()).toBe(true);
  await page.goto('/');
  await page.getByRole('button', { name: 'Spielen', exact: true }).click();
  const header = page.getByTestId('page-header');
  await expect(header.getByRole('heading', { name: 'Spielen', exact: true })).toBeVisible();
  await expect(header.getByRole('button', { name: 'Kamera-Check', exact: true })).toHaveCount(0);
  await page.getByRole('group', { name: 'Spieler auswählen' }).getByRole('button', { name: 'Ben', exact: true }).click();
  await page.getByRole('button', { name: 'Spiel erstellen', exact: true }).click();
  await page.waitForURL('**/match/**');
});
