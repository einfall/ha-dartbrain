import { fileURLToPath } from 'node:url';
import { expect, type Locator } from '@playwright/test';
import { test } from './dartbrain-fixtures';
import { installFakeCamera, showScene } from './fakeCamera';
import { clickT20, selectLocalSetting } from './appHelpers';

test.use({ viewport: { width: 1024, height: 768 }, hasTouch: true, cameraDebug: true });

function activeTrackLabel(preview: Locator) {
  return preview.evaluate((video: HTMLVideoElement) =>
    (video.srcObject as MediaStream | null)?.getVideoTracks().find(track => track.readyState === 'live')?.label);
}

test('keeps logging after 500 diagnostic events', async ({ request, dartbrainServer }) => {
  const headers = { Origin: dartbrainServer.url };
  const session = 'a100000000000001';
  for (let first = 1; first <= 520; first += 8) {
    const data = Array.from({ length: 8 }, (_, offset) => ({ session, sequence: first + offset, event: 'test.camera-scan' }));
    const response = await request.post('/api/dartbrain/camera-debug', { headers, data });
    expect(response.status()).toBe(204);
  }
  const lines = (await dartbrainServer.readCameraLog()).trim().split('\n');
  expect(lines).toHaveLength(520);
  expect(JSON.parse(lines[519])).toMatchObject({ session, sequence: 520, source: 'browser' });
});

test('briefly draws the confirmed rings over the live board and only after a valid fit', async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  await installFakeCamera(page, {
    empty: fileURLToPath(new URL('../media/board-empty.jpg', import.meta.url)),
    covered: null,
  }, { maxWidth: 960, maxHeight: 720 });
  expect((await page.request.post('/api/dartbrain/profiles', { data: { name: 'Ben', avatarId: null } })).ok()).toBe(true);
  await page.goto('/');
  await page.getByRole('button', { name: 'Spielen', exact: true }).tap();
  await page.getByRole('group', { name: 'Spieler auswählen' }).getByRole('button', { name: 'Ben', exact: true }).tap();
  await page.getByRole('button', { name:/^(?:Spiel erstellen|Start Match)$/ }).tap();
  await page.waitForURL('**/match/**');

  await page.getByRole('button', { name: 'Kameraeinstellungen öffnen' }).tap();
  const settings = page.getByRole('dialog', { name: 'Kameraeinstellungen' });
  const settingsOverlay = settings.getByTestId('board-calibration-overlay');
  await expect(settingsOverlay.locator('polygon')).toHaveCount(6, { timeout: 20_000 });
  await expect(settingsOverlay).toHaveAttribute('stroke', '#4ade80');
  await expect(settingsOverlay).toHaveCSS('pointer-events', 'none');
  await expect(settingsOverlay).toHaveCount(0, { timeout: 4_000 });

  const zoom = settings.getByRole('slider', { name: 'Kamera-Zoom' });
  await zoom.press('ArrowRight');
  await expect(zoom).toHaveAttribute('aria-valuenow', '1.05');
  const scan = settings.getByRole('button', { name: 'Scheibe prüfen', exact: true });
  await scan.tap();
  await expect(settingsOverlay.locator('polygon')).toHaveCount(6, { timeout: 20_000 });
  const preview = settings.getByTestId('camera-settings-preview');
  expect(await settingsOverlay.boundingBox()).toEqual(await preview.boundingBox());
  if (process.env.E2E_CAPTURE_DASHBOARD) {
    await expect(settingsOverlay.locator('polygon').first()).toHaveCSS('opacity', '1');
    await preview.screenshot({ path: testInfo.outputPath('board-calibration-overlay.png') });
  }
  await settings.getByRole('button', { name: 'Zurück zum Spiel' }).tap();
  await page.getByText('Live', { exact: true }).tap();
  const board = page.locator('[data-grid-item="board"]');
  const liveOverlay = board.getByTestId('board-calibration-overlay');
  await expect(liveOverlay.locator('polygon')).toHaveCount(6);
  await expect(liveOverlay).toHaveCount(0, { timeout: 4_000 });

  await showScene(page, 'covered');
  await page.getByRole('button', { name: 'Kameraeinstellungen öffnen' }).tap();
  await scan.tap();
  await expect(settings.getByText(/Scheibe nicht erkannt/)).toBeVisible();
  await expect(settingsOverlay).toHaveCount(0);
  await expect(liveOverlay).toHaveCount(0);
});

test('selects a USB camera, plays and corrects a camera dart on the same tablet, then releases the camera', async ({ page, context, dartbrainServer }) => {
  test.setTimeout(120_000);
  const device = 'USB board camera';
  await page.addInitScript(() => localStorage.setItem('dartbrain.play.advance', 'off'));
  await installFakeCamera(page, {
    empty: fileURLToPath(new URL('../media/board-empty.jpg', import.meta.url)),
    darts: fileURLToPath(new URL('../media/board-three-darts.jpg', import.meta.url)),
  }, { devices: [
    { deviceId: 'tablet-internal', label: 'Tablet camera' },
    { deviceId: 'board-usb', label: device },
  ] });
  expect((await page.request.post('/api/dartbrain/profiles', { data: { name: 'Ben', avatarId: '2' } })).ok()).toBe(true);
  await page.goto('/');
  const preview = page.getByTestId('ipad-camera-preview');
  await expect(preview).toHaveCount(0);
  await page.getByRole('button', { name: 'Einstellungen', exact: true }).tap();
  await page.getByRole('tab', { name: 'Kamera', exact: true }).tap();
  await page.getByRole('button', { name: 'USB-Kamera auf diesem Gerät verwenden', exact: true }).tap();
  const cameras = page.getByLabel('Kamera auswählen', { exact: true });
  await cameras.selectOption({ label: 'Tablet camera' });
  await expect(preview).toBeVisible();
  await expect.poll(() => activeTrackLabel(preview), { timeout: 45_000 }).toBe('Tablet camera');
  const internal = await preview.evaluateHandle((v: HTMLVideoElement) => (v.srcObject as MediaStream).getVideoTracks()[0]);
  await cameras.selectOption({ label: device });
  await expect.poll(() => activeTrackLabel(preview)).toBe(device);
  await expect.poll(() => internal.evaluate(track => track.readyState)).toBe('ended');
  const usb = await preview.evaluateHandle((v: HTMLVideoElement) => (v.srcObject as MediaStream).getVideoTracks()[0]);

  await page.getByRole('button', { name: 'Spielen', exact: true }).tap();
  await page.getByRole('group', { name: 'Spieler auswählen' }).getByRole('button', { name: 'Ben', exact: true }).tap();
  await selectLocalSetting(page, 'Startpunktzahl', '301');
  await page.getByRole('button', { name:/^(?:Spiel erstellen|Start Match)$/ }).tap();
  await page.waitForURL('**/match/**');
  await expect(page.getByTestId('visit-total')).toHaveText('0');
  expect(await preview.evaluate((v: HTMLVideoElement, track) =>
    (v.srcObject as MediaStream).getVideoTracks()[0] === track, usb)).toBe(true);

  await page.getByRole('button', { name: 'Statistik von Ben' }).tap();
  const stats = page.getByRole('dialog', { name: 'Spielerstatistik' });
  await expect(stats.getByTestId('live-profile-remaining')).toHaveText('301');
  await showScene(page, 'darts');
  await expect(stats.getByTestId('live-profile-remaining')).toHaveText('161', { timeout: 45_000 });
  await expect(stats.getByTestId('live-profile-average')).toHaveText('140,0');
  await expect(stats.getByTestId('live-profile-darts')).toHaveText('3');
  await stats.getByRole('tab', { name: 'Übersicht' }).tap();
  await expect(stats.getByTestId('profile-stat-wins')).toHaveText('0');
  await stats.getByRole('button', { name: 'Schließen' }).tap();
  await expect(page.getByTestId('visit-total')).toHaveText('140');
  // The local test server disables media. Each slot still needs its own decoded camera crop.
  const pictures = page.getByTestId('dart-evidence').locator('img');
  await expect(pictures).toHaveCount(3);
  await expect.poll(() => pictures.evaluateAll(images => images.every(image =>
    image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0))).toBe(true);
  // The trusted local browser starts diagnostics without a fragment. Follow the same scan
  // from the model result through to the server's counted dart and the local thumbnail.
  await expect.poll(async () => {
    const text = await dartbrainServer.readCameraLog();
    const entries = text.trim().split('\n').map(line => JSON.parse(line));
    const report = entries.find(entry => entry.event === 'score.report' && entry.details.tips.length === 3);
    const counted = entries.find(entry => entry.event === 'score.dart-counted' && entry.details.scanIds.includes(report?.details.scanId));
    return !!counted && entries.some(entry => entry.event === 'vision.scan-result' && entry.details.scanId === report.details.scanId)
      && entries.some(entry => entry.event === 'ipad.dart-still' && entry.details.dartId === counted.details.dartId && entry.details.bytes > 0);
  }).toBe(true);
  await page.getByRole('button', { name: /^Wurf \d+ korrigieren: S20/ }).tap();
  const edit = page.getByRole('dialog', { name: /Wurf \d+ korrigieren/ });
  await edit.getByRole('button', { name: 'Auf der Scheibe korrigieren' }).tap();
  const board = edit.getByTestId('dartboard');
  const bounds = await board.boundingBox();
  if (!bounds) throw new Error('Correction board is not visible');
  await board.tap({ position: { x: bounds.width / 2, y: bounds.height * 0.134 } });
  await expect(page.getByTestId('visit-total')).toHaveText('160');
  await showScene(page, 'empty');
  await expect(page.getByTestId('visit-total')).toHaveText('0', { timeout: 30_000 });
  await expect(page.locator('[data-player="Ben"]').getByText('141', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Statistik von Ben' }).tap();
  await expect(stats.getByTestId('live-profile-average')).toHaveText('160,0');
  await expect(stats.getByTestId('live-profile-remaining')).toHaveText('141');
  await stats.getByRole('button', { name: 'Schließen' }).tap();

  const cameraControl = page.getByRole('button', { name: 'Kameraeinstellungen öffnen' });
  const settings = page.getByRole('dialog', { name: 'Kameraeinstellungen' });
  const connected = page.getByRole('button', { name: 'Connected · Kamera trennen', exact: true });
  const disconnect = page.getByRole('dialog', { name: 'Kamera trennen?', exact: true });
  await connected.tap();
  await disconnect.getByRole('button', { name: 'Nein', exact: true }).tap();
  await expect.poll(() => usb.evaluate(track => track.readyState)).toBe('live');
  await connected.tap();
  await disconnect.getByRole('button', { name: 'Ja, trennen' }).tap();
  await expect.poll(() => usb.evaluate(track => track.readyState)).toBe('ended');
  await expect(preview).toHaveCount(0);
  await page.getByRole('button', { name: /^Kameras/ }).tap();
  await expect.poll(() => activeTrackLabel(preview), { timeout: 30_000 }).toBe(device);
  await expect(settings.getByLabel('Kamera im Einstellungsdialog')).toHaveValue('board-usb');
  await expect(settings.getByRole('button', { name: 'Pair scoring device' })).toBeVisible();
  await settings.getByRole('button', { name: 'Zurück zum Spiel' }).tap();
  await page.getByText('Live', { exact: true }).tap();
  const liveBoard = page.locator('[data-grid-item="board"]').getByLabel('Livebild der Dartscheibe');
  await expect(liveBoard).toBeVisible();
  await page.getByText('Grafik', { exact: true }).tap();
  await expect(liveBoard).toHaveCount(0);
  await cameraControl.tap();
  await settings.getByRole('button', { name: 'Kamera trennen' }).tap();
  await disconnect.getByRole('button', { name: 'Ja, trennen' }).tap();
  await expect(preview).toHaveCount(0);
  expect(context.pages()).toEqual([page]);
  await expect(page).toHaveURL(/\/match\//);
});

test('restores the local match and camera, then checks and calibrates the selected model in place', async ({ page, context, dartbrainServer }, testInfo) => {
  test.setTimeout(180_000);
  await page.addInitScript(() => localStorage.setItem('dartbrain.play.advance', 'off'));
  await installFakeCamera(page, {
    empty: fileURLToPath(new URL('../media/board-empty.jpg', import.meta.url)),
    darts: fileURLToPath(new URL('../media/board-three-darts.jpg', import.meta.url)),
    covered: null,
  }, { devices: [{ deviceId: 'board-usb', label: 'USB board camera' }] });
  await page.goto('/');
  expect((await page.request.post('/api/dartbrain/profiles', { data: { name: 'Ben', avatarId: null } })).ok()).toBe(true);
  await page.getByRole('button', { name: 'Spielen', exact: true }).tap();
  await page.getByRole('group', { name: 'Spieler auswählen' }).getByRole('button', { name: 'Ben', exact: true }).tap();
  await selectLocalSetting(page, 'Startpunktzahl', '501');
  await page.getByRole('button', { name:/^(?:Spiel erstellen|Start Match)$/ }).tap();
  await page.waitForURL('**/match/**');
  const url = page.url();
  const preview = page.getByTestId('ipad-camera-preview');
  const cameraControl = page.getByRole('button', { name: 'Kameraeinstellungen öffnen' });
  const boardStatus = page.locator('.match-board__camera');
  const cameraReady = boardStatus.getByText('Scheibe erkannt · Erkennung aktiv', { exact: true });
  await expect(boardStatus).toContainText('Keine Kamera verbunden');
  await expect(boardStatus).toContainText('Keine automatische Erkennung');
  await cameraControl.tap();
  const settings = page.getByRole('dialog', { name: 'Kameraeinstellungen' });
  const checks = settings.getByRole('switch', { name: 'Regelmäßige Kontrollbilder' });
  await checks.check();
  const model = settings.getByLabel('Erkennungsmodell');
  await model.selectOption('s_1280');
  await expect(settings.getByRole('button', { name: 'Objektiv kalibrieren' })).toBeEnabled({ timeout: 45_000 });
  const zoom = settings.getByRole('slider', { name: 'Kamera-Zoom' });
  await zoom.press('ArrowRight');
  await expect(zoom).toHaveAttribute('aria-valuenow', '1.05');
  await expect(settings.getByLabel('Livebild der Dartscheibe')).toHaveCSS('transform', 'matrix(1.05, 0, 0, 1.05, 0, 0)');
  const picture = settings.getByTestId('camera-settings-preview');
  await expect(picture).toHaveCSS('position', 'relative');
  await expect(picture).toHaveCSS('overflow', 'hidden');
  const bounds = (await picture.boundingBox())!;
  expect((await zoom.boundingBox())!.y).toBeGreaterThan(bounds.y + bounds.height);
  expect((await model.boundingBox())!.y).toBeGreaterThan(bounds.y + bounds.height);
  if (process.env.E2E_CAPTURE_DASHBOARD) await settings.screenshot({ path: testInfo.outputPath('camera-settings-preview.png') });
  await settings.getByRole('button', { name: 'Zurück zum Spiel' }).tap();

  await page.reload();
  await expect(cameraReady).toBeVisible({ timeout: 45_000 });
  await expect(boardStatus).toContainText('Dart 1 noch nicht erkannt');
  if (process.env.E2E_CAPTURE_DASHBOARD) await boardStatus.screenshot({ path: testInfo.outputPath('board-camera-ready.png') });
  await clickT20(page);
  await expect(boardStatus).toContainText('Dart 1 manuell erfasst (T20) · Dart 2 noch nicht erkannt');
  await page.getByRole('button', { name: 'Letzten Dart zurücknehmen', exact: true }).tap();
  await expect(boardStatus).toContainText('Dart 1 noch nicht erkannt');
  await cameraControl.tap();
  await expect(zoom).toHaveAttribute('aria-valuenow', '1.05');
  await expect(checks).toBeChecked();
  await expect(model).toHaveValue('s_1280');
  await settings.getByRole('button', { name: 'Modell-Selbsttest starten' }).tap();
  await expect(settings.getByText(/Selbsttest bestanden/)).toBeVisible({ timeout: 45_000 });
  await settings.getByRole('button', { name: 'Objektiv kalibrieren' }).tap();
  const calibration = page.getByRole('dialog', { name: 'Objektiv kalibrieren' });
  await expect(calibration.getByText(/bis die Linien/)).toBeVisible({ timeout: 20_000 });
  await expect(calibration.locator('svg path').first()).toBeVisible();
  const slider = calibration.getByRole('slider', { name: 'Objektivkorrektur' });
  await slider.focus();
  await slider.press('ArrowRight');
  await expect(slider).toHaveAttribute('aria-valuenow', '1');
  await slider.press('ArrowLeft');

  // The same real photograph scores 140 in play, but a calibration frame must never send darts.
  await showScene(page, 'darts');
  await calibration.getByRole('button', { name: 'Neues Bild' }).tap();
  await expect(calibration.getByText(/bis die Linien/)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('visit-total')).toHaveText('0');
  await showScene(page, 'empty');
  await calibration.getByRole('button', { name: 'Fertig' }).tap();
  await expect(settings.getByTestId('board-calibration-overlay').locator('polygon')).toHaveCount(6, { timeout: 20_000 });
  await checks.uncheck();
  await settings.getByRole('button', { name: 'Zurück zum Spiel' }).tap();

  // Closing calibration must re-arm the motion gate on the existing USB stream.
  await showScene(page, 'darts');
  await expect(page.getByTestId('visit-total')).toHaveText('140', { timeout: 45_000 });
  await expect(boardStatus).toContainText('Dart 3 erkannt');
  await expect(boardStatus).toContainText('Aufnahme komplett');
  await page.getByRole('button', { name: 'Weiter', exact: true }).tap();
  const clearing = page.getByText(/Darts entfernen.*Kamera wartet auf ein leeres Board/);
  await expect(clearing).toBeVisible();
  await expect(boardStatus).toContainText('Scheibe nicht leer');
  await expect(page.getByRole('button', { name: 'Weiter', exact: true })).toBeDisabled();
  await showScene(page, 'covered');
  await cameraControl.tap();
  await settings.getByRole('button', { name: 'Scheibe prüfen', exact: true }).tap();
  await expect(settings.getByText(/Scheibe nicht erkannt/)).toBeVisible();
  await settings.getByRole('button', { name: 'Zurück zum Spiel' }).tap();
  await expect(clearing).toBeVisible();
  await expect.poll(() => dartbrainServer.readCameraLog()).toContain('board-not-located');
  await showScene(page, 'empty');
  await expect(clearing).toBeHidden({ timeout: 30_000 });
  await expect(boardStatus).toContainText('Dart 1 noch nicht erkannt');
  await expect(page.getByRole('button', { name: 'Weiter', exact: true })).toBeEnabled();
  await expect.poll(() => dartbrainServer.readCameraLog()).toContain('score.board-cleared');
  await showScene(page, 'darts');
  await expect(page.getByTestId('visit-total')).toHaveText('140', { timeout: 45_000 });
  await showScene(page, 'empty');
  await expect(page.getByTestId('visit-total')).toHaveText('0', { timeout: 30_000 });

  await preview.evaluate((v: HTMLVideoElement) => {
    const track = (v.srcObject as MediaStream).getVideoTracks()[0];
    track.stop();
    track.dispatchEvent(new Event('ended'));
  });
  await expect(boardStatus.getByText('Kamerafehler', { exact: true })).toBeVisible();
  await expect(boardStatus).toContainText('Die Kameraverbindung wurde unterbrochen');
  await cameraControl.tap();
  await expect(settings.getByText(/Die Kameraverbindung wurde unterbrochen/)).toBeVisible();
  await settings.getByRole('button', { name: 'Kamera starten', exact: true }).tap();
  await settings.getByRole('button', { name: 'Zurück zum Spiel' }).tap();
  await expect(cameraReady).toBeVisible({ timeout: 45_000 });
  await showScene(page, 'darts');
  await expect(page.getByTestId('visit-total')).toHaveText('140', { timeout: 45_000 });
  expect(context.pages()).toEqual([page]);
  await expect(page).toHaveURL(url);
});
