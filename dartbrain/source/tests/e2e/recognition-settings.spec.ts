import { expect, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { test } from './dartbrain-fixtures';
import { installFakeCamera } from './fakeCamera';
import { closeCameraMenu, openCameraMenu } from './cameraMenuHelpers';
import { closeScorerSettings, openScorerSettings, pairingCode, renameScorerDevice, setupLocalMatch, skipOnboarding, startScorerCamera } from './appHelpers';

// Test streams show private fixture photographs. Never opens a household camera or match.
test.use({ mediaEnabled: true, viewport: { width: 1024, height: 900 }, actionTimeout: 10000 });
const scenes = { empty: fileURLToPath(new URL('../media/board-empty.jpg', import.meta.url)) };
const thresholdName = 'Spitzenerkennung – Mindestkonfidenz (%)';
async function profile(page: Page, camera: string) {
  return page.evaluate(label => JSON.parse(localStorage.getItem('dartbrain_scorer_settings') ?? '{}').profilesByCamera?.[label] ?? null, camera);
}

test('local camera recognition settings and the device name survive reload', async ({ page, context }) => {
  test.setTimeout(90000);
  await context.grantPermissions(['camera']);
  await page.addInitScript(() => {
    const state = window as unknown as { currentScorerName?: string };
    const Socket = WebSocket;
    window.WebSocket = class extends Socket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        this.addEventListener('message', event => {
          if (typeof event.data !== 'string') return;
          const message = JSON.parse(event.data);
          if (message.type === 'devices_state') state.currentScorerName = message.devices[0]?.name;
        });
      }
    };
  });
  await installFakeCamera(page, scenes, { devices: [{ deviceId: 'usb-a', label: 'USB A' }, { deviceId: 'usb-b', label: 'USB B' }] });
  await page.goto('/');
  let menu = await openCameraMenu(page);
  await menu.getByRole('button', { name: 'USB-Kamera auf diesem Gerät verwenden', exact: true }).click();
  let camera = menu.getByLabel('Kamera auf diesem Gerät', { exact: true });
  await expect(camera).toBeEnabled({ timeout: 30000 });
  await camera.selectOption('usb-a');
  await expect(menu.getByLabel(thresholdName, { exact: true })).toBeEnabled({ timeout: 30000 });
  await expect(menu.getByRole('tab', { name: 'USB A', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { currentScorerName?: string }).currentScorerName)).toBe('USB A');
  await expect(menu.getByLabel(thresholdName, { exact: true })).toHaveValue('80 %');
  await expect(menu.getByLabel('Bestätigungsbilder', { exact: true })).toHaveValue('2');
  await page.setViewportSize({ width: 768, height: 1024 });
  await menu.getByLabel('Bestätigungsbilder', { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: '/data/dartbrain-1.14-recognition-settings.png' });
  await page.setViewportSize({ width: 1024, height: 900 });
  await menu.getByLabel(thresholdName, { exact: true }).fill('75');
  await expect.poll(async () => (await profile(page, 'USB A'))?.tipThreshold).toBe(.75);
  await menu.getByLabel('Bestätigungsbilder', { exact: true }).selectOption('1');
  await expect.poll(async () => (await profile(page, 'USB A'))?.confirmationFrames).toBe(1);
  await camera.selectOption('usb-b');
  await expect(menu.getByLabel(thresholdName, { exact: true })).toHaveValue('80 %');
  await expect(menu.getByLabel('Bestätigungsbilder', { exact: true })).toHaveValue('2');
  await menu.getByLabel('Bestätigungsbilder', { exact: true }).selectOption('3');
  await expect.poll(async () => (await profile(page, 'USB B'))?.confirmationFrames).toBe(3);
  const name = 'Tablet an der Dartscheibe';
  await expect(menu.getByRole('tab', { name: 'USB B', exact: true })).toBeVisible();
  await menu.getByLabel('Gerätename', { exact: true }).fill(name);
  await menu.getByLabel('Gerätename', { exact: true }).press('Enter');
  await expect(menu.getByRole('tab', { name, exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { currentScorerName?: string }).currentScorerName)).toBe(name);
  await closeCameraMenu(page);
  await page.reload();
  menu = await openCameraMenu(page);
  await expect(menu.getByRole('tab', { name, exact: true })).toBeVisible();
  await expect(menu.getByLabel('Gerätename', { exact: true })).toHaveValue(name);
  camera = menu.getByLabel('Kamera auf diesem Gerät', { exact: true });
  if (!await camera.isVisible()) await menu.getByRole('button', { name: 'USB-Kamera auf diesem Gerät verwenden', exact: true }).click();
  await expect(camera).toBeEnabled({ timeout: 30000 });
  await camera.selectOption('usb-a');
  await expect(menu.getByLabel(thresholdName, { exact: true })).toHaveValue('75 %', { timeout: 30000 });
  await expect(menu.getByLabel('Bestätigungsbilder', { exact: true })).toHaveValue('1');
  await camera.selectOption('usb-b');
  await expect(menu.getByLabel('Bestätigungsbilder', { exact: true })).toHaveValue('3', { timeout: 30000 });
  await expect.poll(() => page.evaluate(() => (window as unknown as { currentScorerName?: string }).currentScorerName)).toBe(name);
  await menu.getByLabel('Gerätename', { exact: true }).clear();
  await menu.getByLabel('Gerätename', { exact: true }).press('Enter');
  await expect(menu.getByRole('tab', { name: 'USB B', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { currentScorerName?: string }).currentScorerName)).toBe('USB B');
});

test('tablet changes recognition settings on the paired camera and reads the saved values back', async ({ page, browser, baseURL }) => {
  test.setTimeout(90000);
  await page.addInitScript(() => {
    localStorage.setItem('dartbrain.play.advance', 'off');
    const state = window as unknown as { recognitionSocket?: WebSocket };
    const Base = WebSocket;
    window.WebSocket = class extends Base {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        if (String(url).includes('/ws')) state.recognitionSocket = this;
      }
    };
  });
  await setupLocalMatch(page, ['Ben'], 301);
  const phoneContext = await browser.newContext({ baseURL, permissions: ['camera'] });
  try {
    await skipOnboarding(phoneContext);
    const phone = await phoneContext.newPage();
    await installFakeCamera(phone, scenes, { devices: [{ deviceId: 'rear-camera', label: 'Rear Camera' }] });
    await phone.goto('/scorer?e2e=1');
    const menu = await openCameraMenu(page);
    await menu.getByRole('button', { name: 'Gerät verbinden', exact: true }).click();
    await phone.getByPlaceholder('CODE').fill((await pairingCode(page).innerText()).trim());
    await phone.getByRole('button', { name: 'Pair', exact: true }).click();
    await expect(phone.getByTestId('scorer-status')).toHaveText('Scoring for a player');
    await renameScorerDevice(phone, 'iPhone Recognition');
    await page.keyboard.press('Escape');
    await startScorerCamera(phone);
    await expect(phone.getByTestId('frame-info')).toContainText('0 tips', { timeout: 30000 });
    let controls = await openCameraMenu(page);
    await controls.getByRole('tab', { name: 'iPhone Recognition', exact: true }).click();
    await expect(controls.getByLabel(thresholdName, { exact: true })).toBeEnabled({ timeout: 30000 });
    await expect(controls.getByLabel(thresholdName, { exact: true })).toHaveValue('80 %');
    await controls.getByLabel(thresholdName, { exact: true }).fill('85');
    await expect.poll(async () => (await profile(phone, 'Rear Camera'))?.tipThreshold).toBe(.85);
    await controls.getByLabel('Bestätigungsbilder', { exact: true }).selectOption('3');
    await expect.poll(async () => (await profile(phone, 'Rear Camera'))?.confirmationFrames).toBe(3);
    expect(await profile(page, 'Rear Camera')).toBeNull();
    await closeCameraMenu(page);
    controls = await openCameraMenu(page);
    await controls.getByRole('tab', { name: 'iPhone Recognition', exact: true }).click();
    await expect(controls.getByLabel(thresholdName, { exact: true })).toHaveValue('85 %', { timeout: 15000 });
    await expect(controls.getByLabel('Bestätigungsbilder', { exact: true })).toHaveValue('3');
    await closeCameraMenu(page);
    const status = (online: boolean, uncertain = false, integrated = false) => page.evaluate(({ online, uncertain, integrated }) => {
      const device = JSON.parse(localStorage.getItem('dartbrain_devices') ?? '[]')[0];
      (window as unknown as { recognitionSocket: WebSocket }).recognitionSocket.dispatchEvent(new MessageEvent('message', {
        data: JSON.stringify({ type: 'devices_state', devices: [{ deviceId: integrated ? 'temporary-ipad-camera' : device.deviceId,
          name: integrated ? 'iPad' : 'iPhone Recognition', label: integrated ? 'iPad' : 'iPhone Recognition',
          online, cameraActive: online, media: 'video', recognitionUncertain: uncertain,
          ...(uncertain && { recognition: { reason: 'low-confidence', confidence: .63, threshold: .70 } }) }] }),
      }));
    }, { online, uncertain, integrated });
    await status(true, true);
    const uncertain = page.locator('.match-board__footer').getByRole('alert').filter({ hasText: 'Wurf unsicher – bitte prüfen.' });
    await expect(uncertain).toBeVisible();
    await expect(uncertain).toContainText(/Spitze: 63\s*% · Mindestwert: 70\s*%/);
    await expect(page.getByText('Wurf unsicher – bitte prüfen.', { exact: true })).toHaveCount(1);
    await status(true, true);
    await expect(uncertain).toHaveCount(1);
    await status(true, true, true);
    await expect(uncertain).toContainText('iPad');
    await status(true, false);
    await expect(uncertain).toHaveCount(0);
    await status(false);
    const lost = page.getByRole('alert').filter({ hasText: 'Kameraverbindung unterbrochen.' });
    await expect(lost).toBeVisible();
    await status(true);
    await expect(lost).toHaveCount(0);
    await expect(page.getByRole('status').filter({ hasText: 'Kamera wieder verbunden – Wurferkennung aktiv.' })).toBeVisible();
    // Editing a stopped camera must still update its own profile, rather than a legacy global
    // value silently overridden the next time this physical camera starts.
    await phone.getByRole('switch', { name: 'Turn camera off', exact: true }).press('Space');
    await expect.poll(() => phone.evaluate(() => (window as unknown as { __scorer: { camera: { active: boolean } } }).__scorer.camera.active)).toBe(false);
    await openScorerSettings(phone);
    const phoneSettings = phone.getByRole('menu');
    await phoneSettings.getByLabel(thresholdName, { exact: true }).fill('90');
    await phoneSettings.getByLabel('Bestätigungsbilder', { exact: true }).selectOption('1');
    await expect.poll(async () => (await profile(phone, 'Rear Camera'))?.tipThreshold).toBe(.9);
    await expect.poll(async () => (await profile(phone, 'Rear Camera'))?.confirmationFrames).toBe(1);
    await closeScorerSettings(phone);
    await startScorerCamera(phone);
    controls = await openCameraMenu(page);
    await controls.getByRole('tab', { name: 'iPhone Recognition', exact: true }).click();
    await expect(controls.getByLabel(thresholdName, { exact: true })).toHaveValue('90 %', { timeout: 15000 });
    await expect(controls.getByLabel('Bestätigungsbilder', { exact: true })).toHaveValue('1');
  } finally { await phoneContext.close().catch(() => {}); }
});
