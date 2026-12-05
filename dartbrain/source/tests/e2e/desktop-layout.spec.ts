import { expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { test } from './dartbrain-fixtures';
import { localSetting } from './appHelpers';

const appVersion = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;

test('uses desktop width for the menu and settings while retaining the compact tablet and phone layout', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/');
  const menu = page.getByRole('navigation', { name: 'Hauptmenü' });
  const play = menu.getByRole('button', { name: 'Spielen', exact: true });
  const profiles = menu.getByRole('button', { name: 'Spielerprofile', exact: true });
  const stats = menu.getByRole('button', { name: 'Statistiken', exact: true });
  const status = page.getByRole('region', { name: 'Systemstatus' });
  const version = page.getByRole('banner').getByText(`Version ${appVersion}`, { exact: true });
  await expect(version).toBeInViewport();
  await expect(play).toBeEnabled();
  const playBox = (await play.boundingBox())!;
  const profilesBox = (await profiles.boundingBox())!;
  const statsBox = (await stats.boundingBox())!;
  expect(playBox.width).toBeGreaterThan(650);
  expect(statsBox.x).toBeGreaterThan(profilesBox.x + profilesBox.width);
  expect(statsBox.y).toBeCloseTo(profilesBox.y, 0);
  expect((await status.boundingBox())!.x).toBeGreaterThan(playBox.x + playBox.width);
  await page.screenshot({ path: testInfo.outputPath('desktop-home.png'), fullPage: true });

  await menu.getByRole('button', { name: 'Einstellungen', exact: true }).click();
  const settings = page.getByTestId('dartbrain-settings-page');
  const tabs = settings.getByRole('tablist', { name: 'Einstellungsbereiche' });
  await expect(page).toHaveURL(/\/settings$/);
  await expect(settings.getByRole('heading', { name: 'Einstellungen', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Einstellungen', exact: true })).toHaveCount(0);
  const desktopBox = (await settings.boundingBox())!;
  expect(desktopBox.width).toBeGreaterThan(1100);
  await tabs.getByRole('tab', { name: 'Home Assistant' }).click();
  await expect(settings.getByLabel('MQTT-Broker-URL')).toBeVisible();
  expect((await settings.boundingBox())!.width).toBe(desktopBox.width);
  expect(await tabs.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('desktop-settings.png'), fullPage: true });

  for (const viewport of [{ width: 1024, height: 768 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    const box = (await settings.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    await expect(settings.getByRole('heading', { name: 'Einstellungen', exact: true })).toBeInViewport({ ratio: 1 });
    expect(await tabs.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await settings.getByRole('button', { name: 'Zurück', exact: true }).click();
    await expect(version).toBeInViewport();
    const tabletPlay = (await play.boundingBox())!;
    const tabletProfiles = (await profiles.boundingBox())!;
    const tabletStats = (await stats.boundingBox())!;
    expect(tabletPlay.height).toBeLessThan(110);
    expect(tabletStats.x).toBeCloseTo(tabletProfiles.x, 0);
    expect(tabletStats.y).toBeGreaterThan(tabletProfiles.y + tabletProfiles.height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await menu.getByRole('button', { name: 'Einstellungen', exact: true }).click();
  }
});

test('makes the home menu and the local game setup readable on large desktop displays', async ({ page }, testInfo) => {
  const response = await page.request.post('/api/dartbrain/profiles', { data: { name: 'Desktop-Spieler', avatarId: null } });
  expect(response.status()).toBe(201);
  const laptop = { width: 1440, height: 900 };
  const wide = { width: 3200, height: 1760 };
  await page.setViewportSize(laptop);
  await page.goto('/');
  const play = page.getByRole('button', { name: 'Spielen', exact: true });
  const playLabel = play.getByText('Spielen', { exact: true });
  await expect(play).toBeEnabled();
  await expect(playLabel).toHaveCSS('font-size', '20px');
  const laptopMenu = (await play.boundingBox())!;
  await page.setViewportSize(wide);
  await expect(playLabel).toHaveCSS('font-size', '28px');
  const wideMenu = (await play.boundingBox())!;
  expect(wideMenu.width).toBeGreaterThan(laptopMenu.width + 350);
  expect(wideMenu.height).toBeGreaterThan(laptopMenu.height + 40);
  await page.screenshot({ path: testInfo.outputPath('wide-home.png') });

  await play.click();
  const player = page.getByRole('button', { name: 'Desktop-Spieler', exact: true });
  const score = localSetting(page, 'Startpunktzahl');
  const start = page.getByRole('button', { name: 'Spiel erstellen', exact: true });
  await expect(player).toBeVisible();
  await expect(score).toHaveCSS('font-size', '20px');
  const summary = page.getByTestId('local-match-settings').getByText(/Wer zuerst/);
  await expect(summary.locator('strong')).toHaveText(['2', '3']);
  await expect(summary).toHaveCSS('font-size', '22px');
  const playerBox = (await player.boundingBox())!;
  expect((await score.boundingBox())!.x).toBeGreaterThan(playerBox.x + playerBox.width);
  await player.click();
  await expect(start).toBeEnabled();
  await expect(start).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: testInfo.outputPath('wide-setup.png') });

  await page.setViewportSize(laptop);
  await expect(score).toHaveCSS('font-size', '16px');
  await expect(start).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
