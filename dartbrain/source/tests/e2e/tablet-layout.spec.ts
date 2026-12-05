import { expect, type Locator } from '@playwright/test';
import { test } from './dartbrain-fixtures';

test.use({ hasTouch: true, isMobile: true });

const tabletViewports = [
  { width: 670, height: 970 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1366, height: 1024 },
];

const fontSize = (target: Locator) => target.evaluate(element => parseFloat(getComputedStyle(element).fontSize));

test('aligns the tablet home actions with both summary cards and enlarges their text', async ({ page }, testInfo) => {
  await page.setViewportSize(tabletViewports[0]);
  await page.goto('/');
  await expect(page.getByText('Noch keine abgeschlossene Begegnung gespeichert.', { exact: true })).toBeVisible();
  const menu = page.getByRole('navigation', { name: 'Hauptmenü' });
  const actions = menu.getByRole('button');
  const recent = page.getByRole('region', { name: 'Letzte Begegnung' });
  const status = page.getByRole('region', { name: 'Systemstatus' });
  const serverConnected = status.getByText('Server verbunden', { exact: true });
  await expect(serverConnected).toBeVisible();
  await expect(actions).toHaveCount(6);

  for (const viewport of tabletViewports) {
    await page.setViewportSize(viewport);
    const [recentBox, statusBox] = await Promise.all([recent.boundingBox(), status.boundingBox()]);
    expect(recentBox!.width).toBeGreaterThan(viewport.width * (viewport.width >= 1200 ? .50 : .65));
    expect(statusBox!.x).toBeCloseTo(recentBox!.x, 0);
    expect(statusBox!.width).toBeCloseTo(recentBox!.width, 0);
    expect(statusBox!.y).toBeGreaterThan(recentBox!.y + recentBox!.height);
    for (const action of await actions.all()) {
      const box = (await action.boundingBox())!;
      expect(box.x).toBeCloseTo(recentBox!.x, 0);
      expect(box.width).toBeCloseTo(recentBox!.width, 0);
      expect(box.height).toBeGreaterThanOrEqual(88);
      expect(box.y + box.height).toBeLessThan(recentBox!.y);
    }
    expect(await fontSize(menu.getByText('Spielen', { exact: true }))).toBeGreaterThanOrEqual(18);
    expect(await fontSize(menu.getByText('Lokales Match', { exact: true }))).toBeGreaterThanOrEqual(16);
    expect(await fontSize(serverConnected)).toBeGreaterThanOrEqual(16);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (viewport.width === 670 || viewport.width === 1366) {
      await page.screenshot({ path: testInfo.outputPath(`tablet-home-${viewport.width}.png`), fullPage: viewport.width === 670 });
    }
  }
});

test('keeps larger profile rows directly beneath equal-height tablet search controls', async ({ page }, testInfo) => {
  await page.setViewportSize(tabletViewports[0]);
  for (const name of ['Ben', 'Jan', 'Marco', 'Tom']) {
    const response = await page.request.post('/api/dartbrain/profiles', { data: { name, avatarId: null } });
    expect(response.status()).toBe(201);
  }
  await page.goto('/');
  await page.getByRole('button', { name: 'Spielerprofile', exact: true }).tap();
  const search = page.getByRole('searchbox', { name: 'Spieler suchen' });
  const create = page.getByRole('button', { name: 'Profil anlegen', exact: true });
  const list = page.getByRole('group', { name: 'Spielerliste' });
  const firstPlayer = list.getByRole('button', { name: 'Ben öffnen', exact: true });
  const detail = page.getByRole('button', { name: 'Statistik von Ben', exact: true });
  await expect(firstPlayer).toBeVisible();
  await expect(create).toBeEnabled();
  await expect(detail).toBeVisible();
  expect(await list.getByRole('button').count()).toBe(4);

  for (const viewport of tabletViewports) {
    await page.setViewportSize(viewport);
    const [searchBox, newBox, rowBox, avatarBox] = await Promise.all([
      search.boundingBox(), create.boundingBox(), firstPlayer.boundingBox(), firstPlayer.locator('.profile-avatar').boundingBox(),
    ]);
    expect(searchBox!.height).toBeGreaterThanOrEqual(44);
    expect(newBox!.height).toBeCloseTo(searchBox!.height, 0);
    expect(newBox!.y).toBeCloseTo(searchBox!.y, 0);
    expect(rowBox!.height).toBeGreaterThanOrEqual(64);
    expect(avatarBox!.width).toBeGreaterThanOrEqual(44);
    expect(rowBox!.x).toBeCloseTo(searchBox!.x, 0);
    expect(rowBox!.x + rowBox!.width).toBeCloseTo(newBox!.x + newBox!.width, 0);
    const gap = rowBox!.y - searchBox!.y - searchBox!.height;
    expect(gap).toBeGreaterThan(0);
    expect(gap).toBeLessThanOrEqual(16);
    expect((await detail.boundingBox())!.x).toBeGreaterThan(rowBox!.x + rowBox!.width);
    expect(await fontSize(firstPlayer.getByText('Ben', { exact: true }))).toBeGreaterThanOrEqual(16);
    expect(await fontSize(firstPlayer.getByTestId('profile-last-played'))).toBeGreaterThanOrEqual(13);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (viewport.width === 670 || viewport.width === 1366) {
      await page.screenshot({ path: testInfo.outputPath(`tablet-profiles-${viewport.width}.png`), fullPage: true });
    }
  }

  await search.fill('Tom');
  await expect(list.getByRole('button', { name: 'Tom öffnen', exact: true })).toBeVisible();
  await expect(firstPlayer).toHaveCount(0);
  await create.tap();
  await expect(page.getByRole('textbox', { name: 'Profilname', exact: true })).toBeVisible();
});
