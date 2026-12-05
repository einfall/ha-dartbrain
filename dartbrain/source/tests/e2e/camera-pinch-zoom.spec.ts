import { expect, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { test } from './dartbrain-fixtures';
import { installFakeCamera } from './fakeCamera';
import { openCameraMenu } from './cameraMenuHelpers';
import { pairingCode, renameScorerDevice, setupLocalMatch, skipOnboarding, startScorerCamera } from './appHelpers';

// Private fixture photographs and real synthetic MediaStreams only; no household cameras.
test.use({ mediaEnabled: true, viewport: { width: 1024, height: 900 }, hasTouch: true });
const scenes = { empty: fileURLToPath(new URL('../media/board-empty.jpg', import.meta.url)) };
async function zoomCamera(page: Page, supportedLabel: string) {
  await page.addInitScript(label => {
    const state = window as unknown as { __hardwareZooms: Array<{ label: string; value: number }> };
    state.__hardwareZooms = [];
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async constraints => {
      const stream = await open(constraints);
      for (const track of stream.getVideoTracks()) {
        if (track.label !== label) continue;
        let zoom = 1;
        const settings = track.getSettings.bind(track), capabilities = track.getCapabilities.bind(track), apply = track.applyConstraints.bind(track);
        Object.defineProperty(track, 'getSettings', { value: () => ({ ...settings(), zoom }) });
        Object.defineProperty(track, 'getCapabilities', { value: () => ({ ...capabilities(), zoom: { min: 1, max: 3, step: 0.1 } }) });
        track.applyConstraints = async changes => {
          const hardware = (changes?.advanced?.[0] as MediaTrackConstraintSet & { zoom?: number })?.zoom;
          if (typeof hardware === 'number') { zoom = hardware; state.__hardwareZooms.push({ label, value: zoom }); }
          else await apply(changes);
        };
      }
      return stream;
    };
  }, supportedLabel);
}
async function pinch(page: Page, preview: Locator, scale: number) {
  await preview.scrollIntoViewIfNeeded();
  const box = await preview.boundingBox(); if (!box) throw Error('Preview missing');
  const x = box.x + box.width / 2, y = box.y + box.height / 2, gap = Math.min(60, box.width / 3);
  const session = await page.context().newCDPSession(page);
  const touches = (distance: number) => [{ x: x - distance / 2, y, id: 1 }, { x: x + distance / 2, y, id: 2 }];
  try {
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: touches(gap) });
    for (let step = 1; step <= 5; step++) {
      await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: touches(gap * (1 + (scale - 1) * step / 5)) });
      await page.waitForTimeout(40);
    }
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally { await session.detach(); }
}
async function storedZoom(page: Page, label: string) {
  return page.evaluate(name => JSON.parse(localStorage.getItem('dartbrain_scorer_settings') ?? '{}').zoomByCamera?.[name] ?? null, label);
}

test('pinches local camera hardware zoom, preserves page scale and camera-specific settings', async ({ page, context }) => {
  await context.grantPermissions(['camera']);
  await installFakeCamera(page, scenes, { devices: [{ deviceId: 'usb-optical', label: 'USB Zoom' }, { deviceId: 'usb-fixed', label: 'USB Fixed' }] });
  await zoomCamera(page, 'USB Zoom'); await page.goto('/');
  const menu = await openCameraMenu(page);
  await menu.getByRole('button', { name: 'USB-Kamera auf diesem Gerät verwenden', exact: true }).click();
  const select = menu.getByLabel('Kamera auf diesem Gerät', { exact: true });
  await expect(select).toBeEnabled({ timeout: 30000 }); await select.selectOption('usb-optical');
  const input = menu.getByLabel('Optischer Zoom', { exact: true }), preview = menu.getByTestId('camera-settings-preview');
  await expect(input).toBeEnabled({ timeout: 30000 });
  await expect(preview).toHaveAttribute('data-pinch-zoom', 'optical');
  const scale = await page.evaluate(() => visualViewport?.scale);
  await pinch(page, preview, 2);
  await expect(input).toHaveValue('2', { timeout: 15000 });
  await expect.poll(() => storedZoom(page, 'USB Zoom')).toBe(2);
  expect(await page.evaluate(() => visualViewport?.scale)).toBe(scale);
  expect(await page.evaluate(() => (window as unknown as { __hardwareZooms: Array<{ value: number }> }).__hardwareZooms.some(row => row.value === 2))).toBe(true);
  await select.selectOption('usb-fixed');
  await expect(menu.getByTestId('camera-pinch-hint')).toContainText('keinen Geräte-Zoom');
  await expect(input).toHaveCount(0);
  await expect(preview).not.toHaveAttribute('data-pinch-zoom', 'optical');
  await select.selectOption('usb-optical');
  await expect(input).toHaveValue('2', { timeout: 15000 });
});

test('pinches a paired phone from the tablet and saves zoom on that camera device only', async ({ page, browser, baseURL }) => {
  test.setTimeout(90000);
  await page.addInitScript(() => localStorage.setItem('dartbrain.play.advance', 'off'));
  await setupLocalMatch(page, ['Ben'], 301);
  const phoneContext = await browser.newContext({ baseURL, permissions: ['camera'] });
  try {
    await skipOnboarding(phoneContext);
    const phone = await phoneContext.newPage();
    await installFakeCamera(phone, scenes, { devices: [{ deviceId: 'phone-optical', label: 'Phone Zoom' }] });
    await zoomCamera(phone, 'Phone Zoom'); await phone.goto('/scorer?e2e=1');
    const menu = await openCameraMenu(page);
    await menu.getByRole('button', { name: 'Gerät verbinden', exact: true }).click();
    await phone.getByPlaceholder('CODE').fill((await pairingCode(page).innerText()).trim());
    await phone.getByRole('button', { name: 'Pair', exact: true }).click();
    await expect(phone.getByTestId('scorer-status')).toHaveText('Scoring for a player');
    await renameScorerDevice(phone, 'iPhone Zoom'); await page.keyboard.press('Escape');
    await startScorerCamera(phone);
    await expect(phone.getByTestId('frame-info')).toContainText('0 tips', { timeout: 30000 });
    const controls = await openCameraMenu(page);
    await controls.getByRole('tab', { name: 'iPhone Zoom', exact: true }).click();
    const input = controls.getByLabel('Optischer Zoom', { exact: true }), preview = controls.getByTestId('camera-settings-preview');
    await expect(input).toBeEnabled({ timeout: 20000 });
    await pinch(page, preview, 1.5);
    await expect(input).toHaveValue('1.5', { timeout: 15000 });
    await expect.poll(() => storedZoom(phone, 'Phone Zoom')).toBe(1.5);
    expect(await storedZoom(page, 'Phone Zoom')).toBeNull();
    await controls.getByRole('button', { name: 'Kalibrieren', exact: true }).click();
    await expect(controls.getByRole('slider', { name: 'Linsenkorrektur', exact: true })).toBeEnabled({ timeout: 20000 });
    await expect(input).toBeDisabled();
    await expect(preview).not.toHaveAttribute('data-pinch-zoom', 'optical');
    await controls.getByRole('button', { name: 'Abbrechen', exact: true }).click();
    await expect(preview).toHaveAttribute('data-pinch-zoom', 'optical');
    await expect(input).toHaveValue('1.5');
  } finally { await phoneContext.close(); }
});
