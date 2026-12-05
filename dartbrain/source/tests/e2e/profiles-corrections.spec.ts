import { expect, type Route } from '@playwright/test';
import { clickS20, clickT19, clickT20, setupLocalMatch, submitVisit, winLegAt501 } from './appHelpers';
import { test } from './dartbrain-fixtures';

test.use({ viewport: { width: 1024, height: 768 }, hasTouch: true });

test('corrects the middle dart of a full visit and keeps the surrounding throws', async ({ page }) => {
  await setupLocalMatch(page, ['Alice'], 301);
  await clickT20(page);
  await clickS20(page);
  await clickT19(page);
  const slots = page.locator('[data-dart-value]');
  await expect(slots).toHaveText(['T20', 'S20', 'T19']);

  const middle = page.getByRole('button', { name: /^Wurf 2 korrigieren:/ });
  const dialog = page.getByRole('dialog', { name: 'Wurf 2 korrigieren' });
  await middle.tap();
  await dialog.getByRole('button', { name: 'Abbrechen' }).tap();
  await expect(slots).toHaveText(['T20', 'S20', 'T19']);
  await middle.tap();
  const board = dialog.getByTestId('dartboard');
  await expect(board).toHaveAttribute('data-can-throw', 'true');
  // Double 20, at the top of the outer scoring ring.
  const bounds = await board.boundingBox();
  if (!bounds) throw new Error('Correction board is not visible');
  await board.tap({ position: { x: bounds.width / 2, y: bounds.height * 0.134 } });
  await expect(dialog).toBeHidden();
  await expect(slots).toHaveText(['T20', 'D20', 'T19']);
  await submitVisit(page);
  await expect(page.locator('[data-player="Alice"]').getByText('144', { exact: true })).toBeVisible();
});

test('plays with a selected profile, then opens its picture and career on another device', async ({ page, browser, baseURL }, testInfo) => {
  test.setTimeout(60_000);
  // Keep the real catalogue URLs and browser image loading, independently of CDN availability.
  const cdn = /^https:\/\/[^/]+\.nflxso\.net\//;
  const image = (route: Route) => route.fulfill({
    contentType: 'image/svg+xml',
    headers: { 'access-control-allow-origin': '*' },
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="blue"/></svg>',
  });
  await page.route(cdn, image);
  await page.goto('/');
  await page.getByRole('button', { name: 'Spielerprofile', exact: true }).click();
  const profiles = page.getByRole('main');
  await profiles.getByRole('button', { name: 'Profil anlegen' }).click();
  await profiles.getByLabel('Profilname').fill('Alice');
  await page.setViewportSize({ width: 676, height: 922 });
  await profiles.getByTestId('avatar-picker-toggle').click();
  const chooser = page.getByRole('dialog', { name: 'Wähle deinen Avatar', exact: true });
  const search = chooser.getByRole('searchbox', { name: 'Avatar suchen' });
  const gallery = chooser.getByRole('group', { name: 'Avatare', exact: true });
  await expect(chooser.getByRole('status')).toHaveText('659 Avatare');
  await expect(gallery.getByRole('button', { name: 'Death Metal Retsuko', exact: true })).toBeVisible();
  if (process.env.E2E_CAPTURE_DASHBOARD) await page.screenshot({ path: testInfo.outputPath('avatar-gallery.png') });
  expect(await gallery.evaluate(element => { element.scrollTop = 500; return element.scrollTop; })).toBeGreaterThan(0);
  await expect(search).toBeInViewport({ ratio: 1 });
  await search.fill('RETSUKO');
  await expect(gallery.getByRole('button')).toHaveCount(3);
  await search.fill('kein passendes motiv');
  await expect(gallery.getByText('Keine passenden Avatare gefunden.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(chooser).toHaveCount(0);
  await expect(profiles.getByLabel('Profilname')).toHaveValue('Alice');

  await profiles.getByTestId('avatar-picker-toggle').click();
  await search.fill('Avatar 2');
  const option = gallery.getByRole('button', { name: 'Avatar 2', exact: true });
  await expect(option.locator('img')).toHaveJSProperty('naturalWidth', 8);
  const imageUrl = await option.locator('img').getAttribute('src');
  if (!imageUrl) throw new Error('The catalogue entry has no image URL');
  await option.tap();
  await expect(chooser).toHaveCount(0);
  await page.setViewportSize({ width: 1024, height: 768 });
  const preview = profiles.getByTestId('avatar-picker-preview');
  await expect(preview).toHaveAttribute('data-avatar-id', '2');
  await expect(preview.locator('img')).toHaveAttribute('src', imageUrl);
  await expect(preview.locator('img')).toHaveJSProperty('naturalWidth', 8);
  await profiles.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(profiles.getByLabel('Profilname')).toHaveCount(0);
  await page.getByRole('banner').getByRole('button', { name: 'Startseite' }).click();
  expect((await page.request.post('/api/dartbrain/profiles', { data: { name: 'Bob', avatarId: null } })).ok()).toBe(true);
  await page.getByRole('button', { name: 'Spielen', exact: true }).click();
  const selection = page.getByRole('group', { name: 'Spieler auswählen' });
  await selection.getByRole('button', { name: 'Alice', exact: true }).tap();
  await selection.getByRole('button', { name: 'Bob', exact: true }).tap();
  await page.getByRole('combobox', { name: 'Legs zum Sieg', exact: true }).selectOption('1');
  await page.getByRole('textbox', { name: 'Gewinnsätze', exact: true }).fill('1');
  await page.getByLabel('Startpunktzahl').selectOption('501');
  const finishRule = page.getByRole('combobox', { name: 'Abschlussregel' });
  await finishRule.selectOption('double');
  await expect(finishRule).toHaveValue('double');
  await page.getByRole('button', { name:/^(?:Spiel erstellen|Start Match)$/ }).click();
  await page.waitForURL('**/match/**');
  await expect(page.locator('[data-player="Bob"]')).toBeVisible();
  await winLegAt501(page);
  await expect(page.getByText(/Alice wins!/)).toBeVisible();

  const device = await browser.newContext({ baseURL });
  try {
    await device.route(cdn, image);
    const other = await device.newPage();
    await other.goto('/');
    await other.getByRole('button', { name: 'Spielerprofile', exact: true }).click();
    const library = other.getByRole('main');
    await expect(library.getByRole('button', { name: 'Bob öffnen' })).toBeVisible();
    await library.getByRole('searchbox', { name: 'Spieler suchen' }).fill('ali');
    await expect(library.getByRole('button', { name: 'Bob öffnen' })).toHaveCount(0);
    await library.getByRole('button', { name: 'Alice öffnen' }).click();
    await expect(library.getByTestId('profile-stat-average')).toHaveText('167,0');
    await expect(library.getByTestId('profile-stat-wins')).toHaveText('1');
    if (process.env.E2E_CAPTURE_DASHBOARD) await other.screenshot({ path: testInfo.outputPath('profile-library.png') });
    await library.getByRole('button', { name: 'Statistik von Alice' }).click();
    await expect(library.getByRole('img', { name: /Treffer-Heatmap/ })).toBeVisible();
    await expect(library.getByRole('img', { name: /Trefferverteilung/ })).toBeVisible();
    await expect(library.getByText('1 / 1', { exact: true }).last()).toBeVisible();
    if (process.env.E2E_CAPTURE_DASHBOARD) await other.screenshot({ path: testInfo.outputPath('profile-statistics.png') });
    const legs = library.getByRole('region', { name: 'X01 nach Legs' });
    await expect(legs.getByRole('img', { name: /Zuletzt 167/ })).toBeVisible();
    await expect(legs.getByRole('row', { name: /3-Dart-Average 167/ })).toBeVisible();
    await library.getByText('Matchverlauf', { exact: true }).click();
    await expect(library.getByRole('article').filter({ hasText: 'Gewonnen' })).toContainText('501');
    await library.getByText('30 Tage', { exact: true }).click();
    await expect(library.getByRole('article')).toHaveCount(1);
    await library.getByRole('button', { name: 'Zurück zu Spielerprofilen', exact: true }).click();
    await library.getByRole('button', { name: 'Profil bearbeiten' }).click();
    await expect(library.getByTestId('avatar-picker-preview')).toHaveAttribute('data-avatar-id', '2');
    await expect(library.getByTestId('avatar-picker-preview').locator('img')).toHaveAttribute('src', imageUrl);
  } finally {
    await device.close();
  }
});
