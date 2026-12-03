import { expect } from '@playwright/test';
import { clickT20, setupLocalMatch, winLegAt501 } from './appHelpers';
import { test } from './dartbrain-fixtures';

test('opens profiles and statistics against a server still using the previous profiles API', async ({ page }) => {
  const response = await page.request.post('/api/dartbrain/profiles', { data: { name: 'Mara', avatarId: null } });
  expect(response.status()).toBe(201);
  await page.route(/\/api\/dartbrain\/profiles(?:\/|$)/, route => route.fulfill({
    status: 404, json: { error: { code: 'not_found', message: 'API is disabled' } },
  }));
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Systemstatus' }).getByText('Server verbunden')).toBeVisible();
  await page.getByRole('button', { name: 'Spielerprofile', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Mara öffnen' })).toBeVisible();
  await page.getByRole('button', { name: 'Startseite', exact: true }).click();
  await page.getByRole('button', { name: 'Statistiken', exact: true }).click();
  await expect(page).toHaveURL(/\/statistics$/);
  await expect(page.getByRole('tab', { name: 'Mara', exact: false })).toBeVisible();
  await expect(page.getByText('Statistik wird geladen …')).toHaveCount(0);
});

test('shows a finished local duel after a restart and starts a rematch with the same players and rules', async ({ page, dartbrainServer }) => {
  await setupLocalMatch(page, ['Alice', 'Bob'], 501);
  const original = page.url();
  await winLegAt501(page);
  await expect(page.getByText(/Alice wins!/)).toBeVisible();
  await page.getByRole('button', { name: 'Startseite', exact: true }).click();
  const recent = page.getByRole('region', { name: 'Letzte Begegnung' });
  await expect(recent.getByText('1 : 0', { exact: true })).toBeVisible();
  await expect(recent.getByText(/501 · Double Out · Best of 1/)).toBeVisible();
  await dartbrainServer.restart();
  await page.reload();
  await recent.getByRole('button', { name: 'Revanche starten' }).click();
  await expect(page).toHaveURL(/\/match\//);
  expect(page.url()).not.toBe(original);
  for (const name of ['Alice', 'Bob']) {
    await expect(page.locator(`[data-player="${name}"]`).getByText('501', { exact: true })).toBeVisible();
  }
});

test('defaults to five seconds and applies the saved countdown to the next full visit', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Einstellungen', exact: true }).click();
  const delay = page.getByLabel('Wartezeit (Sekunden)');
  await expect(delay).toHaveValue('5');
  await delay.fill('2');
  await delay.press('Tab');
  await expect(delay).toHaveValue('2');
  await page.getByRole('button', { name: 'Einstellungen schließen' }).click();
  await setupLocalMatch(page, ['Mara'], 301);
  await page.clock.install();
  await clickT20(page);
  await clickT20(page);
  await clickT20(page);
  await expect(page.locator('[data-countdown="true"]')).toContainText('2 s');
  await page.clock.fastForward(2100);
  await expect(page.locator('[data-player="Mara"]').getByText('121', { exact: true })).toBeVisible();
});
