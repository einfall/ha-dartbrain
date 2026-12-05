import {openCameraMenu} from './cameraMenuHelpers';
import { expect, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { test } from './dartbrain-fixtures';
import { clickD12, clickD20, clickS20, clickT19, clickT20, closeScorerSettings, pairingCode, renameScorerDevice, skipOnboarding, startScorerCamera, submitVisit, selectLocalSetting, fillLocalSetting } from './appHelpers';
import { installFakeCamera } from './fakeCamera';

// Opt-in documentation capture: a private temporary server, demo profiles and test photographs.
// No live game, camera, Home Assistant service or household data is accessed.
// DARTBRAIN_CAPTURE_GUIDE=1 npx playwright test -c playwright.guide.config.ts
test.skip(process.env.DARTBRAIN_CAPTURE_GUIDE !== '1', 'Documentation images are regenerated explicitly.');
test.use({ viewport: { width: 1180, height: 820 }, hasTouch: true, mediaEnabled: true });
const images = process.env.DARTBRAIN_GUIDE_IMAGES ? process.env.DARTBRAIN_GUIDE_IMAGES.replace(/\/?$/, '/') : fileURLToPath(new URL('../../src/client/public/spielanleitung/bilder/', import.meta.url));
const scenes = { empty: fileURLToPath(new URL('../media/board-empty.jpg', import.meta.url)) };

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('dartbrain_frontend_color_scheme_v1', 'light');
    localStorage.setItem('dartbrain_frontend_color_scheme_v1_theme', 'studio');
  });
});

async function capture(page: Page, filename: string) {
  await mkdir(images, { recursive: true });
  await page.screenshot({ path: images + filename, animations: 'disabled', type: 'jpeg', quality: 88 });
}
async function selectView(page: Page, label: string) {
  await page.getByRole('button', { name: 'Ansicht wählen', exact: true }).click();
  await page.getByRole('menuitem', { name: label, exact: true }).click();
}

test('captures Home, persistent setup, the match, corrections and a round overview', async ({ page }) => {
  test.setTimeout(120_000);
  const overviewZoom = 75;
  await page.addInitScript(zoom => {
    localStorage.setItem('dartbrain.play.advance', 'off');
    localStorage.setItem('dartbrain.play.effects', 'off');
    localStorage.setItem('dartbrain_frontend_zoom_v1', String(zoom));
  }, overviewZoom);
  const players = ['Mr. Dick', 'Mrs. Boobs'];
  for (const name of players) expect((await page.request.post('/api/dartbrain/profiles', { data: { name, avatarId: null } })).ok()).toBe(true);
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Systemstatus' }).getByText('Server verbunden')).toBeVisible();
  await capture(page, '01-home.jpg');
  await page.getByRole('button', { name: 'Spielen', exact: true }).click();
  const profiles = page.getByRole('group', { name: 'Spieler auswählen' });
  for (const name of players) await profiles.getByRole('button', { name, exact: true }).click();
  await selectLocalSetting(page, 'Startpunktzahl', '501');
  // The format stores wins required: 3 wins = Best of 5 Legs.
  await selectLocalSetting(page, 'Legs zum Sieg', '3');
  await fillLocalSetting(page, 'Gewinnsätze', '3');
  await capture(page, '02-spiel-starten.jpg');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.getByTestId('dartbrain-settings-page');
  await settings.getByRole('tab', { name: 'Darstellung', exact: true }).click();
  for (let zoom = overviewZoom; zoom < 100; zoom += 5) {
    await settings.getByRole('button', { name: 'Increase zoom', exact: true }).click();
  }
  await expect(settings.getByText('100%', { exact: true })).toBeVisible();
  await settings.getByRole('button', { name: 'Zurück', exact: true }).click();
  // Keep the illustrated round short without changing the saved-options example above.
  await selectLocalSetting(page, 'Legs zum Sieg', '2');
  await fillLocalSetting(page, 'Gewinnsätze', '1');
  await selectLocalSetting(page, 'Abschlussregel', 'Double Out');
  await page.getByRole('button', { name: /^(?:Spiel erstellen|Start Match)$/ }).click();
  await page.waitForURL('**/match/**');
  await selectView(page, 'Grafik');
  await clickS20(page); await clickT20(page); await clickD20(page);
  await capture(page, '03-spiel.jpg');
  await page.getByRole('button', { name: 'Wurf 2 korrigieren: T20', exact: true }).click();
  const correction = page.getByRole('dialog', { name: 'Wurf 2 korrigieren', exact: true });
  await correction.getByRole('tab', { name: 'Punkte', exact: true }).click();
  await expect(correction.getByRole('button', { name: 'Wurf löschen', exact: true })).toBeVisible();
  await capture(page, '07-wurf-korrigieren.jpg');
  await page.keyboard.press('Escape');
  await submitVisit(page); await submitVisit(page);
  await clickT20(page); await clickT20(page); await clickT20(page);
  await submitVisit(page); await submitVisit(page);
  // 501 - 120 - 180 = 201, then 60 + 57 + 60 = 24.
  await clickT20(page); await clickT19(page); await clickT20(page);
  await submitVisit(page); await submitVisit(page);
  await clickD12(page);
  const round = page.getByRole('dialog', { name: `🏆 ${players[0]} ist der Gewinner!`, exact: true });
  await expect(round).toBeVisible({ timeout: 15_000 });
  await expect(round.getByRole('tab', { name: players[1] })).toBeVisible();
  await capture(page, '08-rundenuebersicht.jpg');
});

test('captures device tabs, private calibration and image collection', async ({ browser, page, context, baseURL }) => {
  test.setTimeout(240_000);
  await context.grantPermissions(['camera']);
  await page.addInitScript(() => localStorage.setItem('dartbrain.play.advance', 'off'));
  await installFakeCamera(page, scenes, { devices: [{ deviceId: 'usb', label: 'USB-Kamera' }] });
  expect((await page.request.post('/api/dartbrain/profiles', { data: { name: 'Mr. Dick', avatarId: null } })).ok()).toBe(true);
  await page.goto('/');
  const menu = await openCameraMenu(page);
  await menu.getByRole('button', { name: 'USB-Kamera auf diesem Gerät verwenden', exact: true }).click();
  await expect(menu.getByLabel('Kamera auf diesem Gerät', { exact: true })).toBeEnabled({ timeout: 30_000 });
  await menu.getByLabel('Kamera auf diesem Gerät', { exact: true }).selectOption({ label: 'USB-Kamera' });
  await expect(menu.getByTestId('camera-settings-preview')).toBeVisible();
  await menu.getByRole('button', { name: 'Kameras schließen', exact: true }).click();
  await page.getByRole('button', { name: 'Spielen', exact: true }).click();
  await page.getByRole('group', { name: 'Spieler auswählen' }).getByRole('button', { name: 'Mr. Dick', exact: true }).click();
  await page.getByRole('button', { name: /^(?:Spiel erstellen|Start Match)$/ }).click();
  await page.waitForURL('**/match/**');
  const phoneContext = await browser.newContext({ baseURL, permissions: ['camera'], viewport: { width: 390, height: 844 } });
  try {
    await skipOnboarding(phoneContext);
    const phone = await phoneContext.newPage();
    await installFakeCamera(phone, scenes, { devices: [{ deviceId: 'iphone-back', label: 'Rückkamera' }] });
    await phone.goto('/scorer?e2e=1');
    await page.getByRole('button', { name: 'Kameras', exact: true }).click();
    await menu.getByRole('button', { name: 'Gerät verbinden', exact: true }).click();
    await phone.getByPlaceholder('CODE').fill((await pairingCode(page).innerText()).trim());
    await phone.getByRole('button', { name: 'Pair', exact: true }).click();
    await expect(phone.getByTestId('scorer-status')).toHaveText('Scoring for a player');
    await renameScorerDevice(phone, 'iPhone');
    await closeScorerSettings(phone);
    await page.keyboard.press('Escape');
    await startScorerCamera(phone);
    await expect(phone.getByTestId('frame-info')).toContainText('0 tips', { timeout: 30_000 });
    await selectView(page, 'iPhone');
    await page.getByRole('button', { name: 'Kameras', exact: true }).click();
    await expect(menu.getByRole('tab', { name: 'iPhone', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(menu.getByRole('slider', { name: 'Kamera-Zoom', exact: true })).toBeEnabled({ timeout: 20_000 });
    await expect(menu.getByTestId('camera-settings-preview')).toBeVisible();
    await expect(menu.getByTestId('camera-transmission')).toContainText(/Live.*FPS.*MB\/s/, { timeout: 30_000 });
    await expect(menu.getByTestId('camera-preview-mode')).toHaveText('Livevideo · iPhone', {timeout: 30_000});
    await expect(menu.getByTestId('camera-settings-native-video')).toBeVisible();
    await expect(page.getByText('Kamera wieder verbunden – Wurferkennung aktiv.', { exact: true })).toBeHidden({ timeout: 15_000 });
    await capture(page, '04-kameramenue.jpg');
    const confirmations = menu.getByLabel('Bestätigungsbilder', { exact: true });
    await expect(menu.getByLabel('Spitzenerkennung – Mindestkonfidenz (%)', { exact: true })).toBeEnabled();
    await expect(confirmations).toHaveValue('2');
    await menu.getByLabel('Scheibenerkennung – Mindestkonfidenz (%)', { exact: true }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: images + '10-erkennung.png', animations: 'disabled' });
    await menu.getByRole('button', { name: 'Kalibrieren', exact: true }).click();
    await expect(menu.getByRole('slider', { name: 'Linsenkorrektur', exact: true })).toBeEnabled({ timeout: 20_000 });
    await capture(page, '05-kalibrieren.jpg');
    await menu.getByRole('button', { name: 'Abbrechen', exact: true }).click();
    await menu.getByRole('tab', { name: 'Bildsammlung & Modelltraining', exact: true }).click();
    await expect(menu.getByRole('heading', { name: 'Sammelsessions', exact: true })).toBeVisible();
    await menu.getByRole('button', { name: 'Neue Session', exact: true }).click();
    const create = page.getByRole('dialog', { name: 'Neue Sammelsession', exact: true });
    await create.getByLabel('Sessionname', { exact: true }).fill('Beispiel · Trainingsabend');
    await create.getByRole('button', { name: 'Session erstellen', exact: true }).click();
    await expect(create).toBeHidden();
    await capture(page, '06-bildsammlung.jpg');
  } finally { await phoneContext.close(); }
});
