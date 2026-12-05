import { expect, type Page, type Locator } from '@playwright/test';
import { test } from './dartbrain-fixtures';
import { setupLocalMatch, winLegAt501 } from './appHelpers';
import type { LocalProfile, ProfileHistory } from '../../src/shared/profiles';

async function createProfile(page: Page, name: string, avatarId: string | null = null): Promise<LocalProfile> {
  const response = await page.request.post('/api/dartbrain/profiles', { data: { name, avatarId } });
  expect(response.ok()).toBe(true);
  return response.json();
}

async function openStatistics(page: Page) {
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Hauptmenü' }).getByRole('button', { name: 'Statistiken', exact: true }).click();
  await expect(page.getByTestId('page-header').getByRole('heading', { name: 'Statistiken', exact: true })).toBeVisible();
}

async function expectNaturalCareer(scope: Locator) {
  await expect(scope.getByTestId('profile-stat-matches')).toHaveText('1 / 1');
  await expect(scope.getByTestId('profile-stat-average')).toHaveText('167,0');
  await expect(scope.getByTestId('profile-stat-darts')).toHaveText('9');
  await expect(scope.getByTestId('profile-stat-points')).toHaveText('501');
}

async function expectBounds(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const viewport = page.getByTestId('statistics-profile-viewport');
  const box = (await viewport.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(10);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width - 10);
}

test('makes profile controls, statistics and charts readable on desktop while preserving the touch layout', async ({ page, browser, dartbrainServer }, testInfo) => {
  for (const name of ['Ben', 'Jan', 'Marco', 'Tom']) await createProfile(page, name);
  const profilePage = page.locator('.profile-page');
  const heatmap = page.getByRole('img', { name: 'Treffer-Heatmap mit gemessenen Positionen' });
  const distribution = page.getByRole('img', { name: 'Trefferverteilung nach Zahl' });
  for (const { width, height, pageWidth, chartWidth } of [
    { width: 1440, height: 900, pageWidth: 1300, chartWidth: 310 },
    { width: 1920, height: 1080, pageWidth: 1350, chartWidth: 325 },
    { width: 3200, height: 1760, pageWidth: 2050, chartWidth: 430 },
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto('/profiles');
    const player = page.getByRole('button', { name: 'Ben öffnen', exact: true });
    const search = page.getByRole('searchbox', { name: 'Spieler suchen' });
    await expect(player).toBeVisible();
    expect((await profilePage.boundingBox())!.width).toBeGreaterThanOrEqual(pageWidth);
    const playerBox = (await player.boundingBox())!;
    const searchBox = (await search.boundingBox())!;
    expect(playerBox.height).toBeGreaterThanOrEqual(72);
    expect(searchBox.height).toBeGreaterThanOrEqual(44);
    expect(playerBox.y - searchBox.y - searchBox.height).toBeLessThan(30);
    await page.screenshot({ path: testInfo.outputPath(`desktop-profiles-${width}.png`) });

    await openStatistics(page);
    await expect(heatmap).toBeVisible();
    await expectBounds(page);
    const heatmapBox = (await heatmap.boundingBox())!;
    expect(heatmapBox.width).toBeGreaterThanOrEqual(chartWidth);
    if (width >= 1920) expect((await distribution.boundingBox())!.x).toBeGreaterThan(heatmapBox.x + heatmapBox.width);
    const labelSize = await page.locator('.profile-number dt').first().evaluate(element => parseFloat(getComputedStyle(element).fontSize));
    expect(labelSize).toBeGreaterThanOrEqual(15);
    await page.screenshot({ path: testInfo.outputPath(`desktop-statistics-${width}.png`) });
  }

  const touch = await browser.newContext({ baseURL: dartbrainServer.url, hasTouch: true, viewport: { width: 1366, height: 1024 } });
  try {
    const tablet = await touch.newPage();
    await openStatistics(tablet);
    const tabletHeatmap = tablet.getByRole('img', { name: 'Treffer-Heatmap mit gemessenen Positionen' });
    await expect(tabletHeatmap).toBeVisible();
    expect((await tablet.locator('.profile-page').boundingBox())!.width).toBeLessThanOrEqual(1240);
    expect((await tabletHeatmap.boundingBox())!.width).toBeLessThanOrEqual(256);
    await expectBounds(tablet);
  } finally { await touch.close(); }
});

test('selects profile cards by click, keyboard, dots and horizontal touch paging without a dropdown', async ({ page, context }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openStatistics(page);
  await expect(page.getByText('Noch keine Spielerprofile angelegt.', { exact: true })).toBeVisible();
  await expect(page.getByRole('tablist', { name: 'Spielerstatistiken' })).toHaveCount(0);

  await createProfile(page, 'Ben', '2');
  await page.reload();
  const tabs = page.getByRole('tablist', { name: 'Spielerstatistiken' });
  const ben = tabs.getByRole('tab', { name: 'Ben', exact: true });
  await expect(ben).toHaveAttribute('aria-selected', 'true');
  await expect(ben).toContainText('Spielerstatistik');
  await expect(ben.getByTestId('profile-last-played')).toHaveText('Noch kein abgeschlossenes Spiel');
  await expect(ben.locator('.profile-avatar')).toHaveCount(1);
  await expect(page.getByRole('group', { name: 'Profilseiten' })).toHaveCount(0);
  await expect(page.getByLabel('Spieler', { exact: true })).toHaveCount(0);

  for (const name of ['Clara', 'David', 'Emma', 'Finn', 'Greta', 'Hanna', 'Jan', 'Zoe']) await createProfile(page, name);
  await page.reload();
  await expect(tabs.getByRole('tab')).toHaveCount(9);
  for (const viewport of [{ width: 1440, height: 1000 }, { width: 1024, height: 768 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await expectBounds(page);
    await ben.focus();
    await page.keyboard.press('End');
    await expect(tabs.getByRole('tab', { name: 'Zoe', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(tabs.getByRole('tab', { name: 'Zoe', exact: true })).toBeFocused();
    await expect(page.getByRole('tabpanel', { name: 'Zoe', exact: true })).toBeVisible();
    await expect(tabs.getByRole('tab', { name: 'Zoe', exact: true })).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Home');
    await expect(ben).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowRight');
    await expect(tabs.getByRole('tab', { name: 'Clara', exact: true })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowLeft');
    await expect(ben).toHaveAttribute('aria-selected', 'true');
    await expect(ben).toBeInViewport({ ratio: 1 });
    const dots = page.getByRole('group', { name: 'Profilseiten' });
    await expect(dots).toBeVisible();
    const count = await dots.getByRole('button').count();
    expect(count).toBeGreaterThan(1);
    await dots.getByRole('button').last().click();
    await expect(dots.getByRole('button').last()).toHaveAttribute('aria-current', 'page');
    // Paging exposes more choices; it does not silently replace the chosen player's statistics.
    await expect(ben).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tabpanel', { name: 'Ben', exact: true })).toBeVisible();
    await dots.getByRole('button').first().click();
    await expect(dots.getByRole('button').first()).toHaveAttribute('aria-current', 'page');
    await expect.poll(() => page.getByTestId('statistics-profile-viewport').evaluate(element => Math.abs(element.scrollLeft))).toBeLessThan(1);
    if (viewport.width === 1440) {
      const benBox = (await ben.boundingBox())!;
      const claraBox = (await tabs.getByRole('tab', { name: 'Clara', exact: true }).boundingBox())!;
      expect(claraBox.x).toBeGreaterThan(benBox.x + benBox.width);
      expect(Math.abs(claraBox.y - benBox.y)).toBeLessThan(2);
    }
    await page.screenshot({ path: testInfo.outputPath('profile-tabs-' + viewport.width + '.png') });
  }

  const strip = page.getByTestId('statistics-profile-viewport');
  await strip.scrollIntoViewIfNeeded();
  const box = (await strip.boundingBox())!;
  const cdp = await context.newCDPSession(page);
  try {
    const y = box.y + Math.min(box.height / 2, 45);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width * .85, y }] });
    for (const fraction of [.7, .55, .4, .25, .1]) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: box.x + box.width * fraction, y }] });
      await page.waitForTimeout(35);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(() => strip.evaluate(element => element.scrollLeft)).toBeGreaterThan(box.width / 2);
    await expect(page.getByRole('group', { name: 'Profilseiten' }).getByRole('button').first()).not.toHaveAttribute('aria-current', 'page');
    await expect(ben).toHaveAttribute('aria-selected', 'true');
  } finally { await cdp.detach(); }
  await page.screenshot({ path: testInfo.outputPath('profile-tabs-phone-after-swipe.png') });
});

test('shows the selected real player history and last-played date without stale responses or duplicate headers', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const alice = await createProfile(page, 'Alice', '2');
  await createProfile(page, 'Idle');
  await setupLocalMatch(page, ['Alice', 'Bob'], 501);
  await winLegAt501(page);
  await expect(page.getByText(/Alice wins!/)).toBeVisible();
  const response = await page.request.get('/api/dartbrain/profiles/' + alice.id);
  const history: ProfileHistory = await response.json();
  expect(history.matches).toHaveLength(1);
  expect(history.matches[0]).toMatchObject({won:true,points:501,darts:9,legs:1,legsWon:1,startScore:501});
  expect(history.matches[0].completed).not.toBe(false);
  const iso = new Date(Math.max(...history.matches.map(match => match.finishedAt))).toISOString();
  await openStatistics(page);
  const tabs = page.getByRole('tablist', { name: 'Spielerstatistiken' });
  const aliceTab = tabs.getByRole('tab', { name: 'Alice', exact: true });
  const idleTab = tabs.getByRole('tab', { name: 'Idle', exact: true });
  await expect(aliceTab.locator('time')).toHaveAttribute('datetime', iso);
  await expect(page.getByRole('tabpanel', { name: 'Alice', exact: true }).getByTestId('profile-stat-matches')).toHaveText('1 / 1');
  await expect(page.locator('.profile-statistics').getByTestId('profile-last-played')).toHaveCount(0);
  await idleTab.click();
  await expect(page.getByRole('tabpanel', { name: 'Idle', exact: true }).getByTestId('profile-stat-matches')).toHaveText('0 / 0');
  await expect(idleTab.getByTestId('profile-last-played')).toHaveText('Noch kein abgeschlossenes Spiel');

  let delayed = false;
  const delayedPath = '**/api/dartbrain/profiles/' + alice.id;
  await page.route(delayedPath, async route => {
    delayed = true;
    await page.waitForTimeout(700);
    await route.fulfill({ json: history }).catch(() => { /* The obsolete request may already be aborted. */ });
  });
  await aliceTab.click();
  await expect.poll(() => delayed).toBe(true);
  await idleTab.click();
  await page.waitForTimeout(850);
  await expect(idleTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel', { name: 'Idle', exact: true }).getByTestId('profile-stat-matches')).toHaveText('0 / 0');
  await page.unroute(delayedPath);
  await aliceTab.click();
  await expect(page.getByRole('tabpanel', { name: 'Alice', exact: true }).getByTestId('profile-stat-matches')).toHaveText('1 / 1');
  await expect(aliceTab.locator('time')).toHaveAttribute('datetime', iso);
  await page.reload();
  await expect(aliceTab).toHaveAttribute('aria-selected', 'true');
  await expect(aliceTab.locator('time')).toHaveAttribute('datetime', iso);
  await expectNaturalCareer(page.getByRole('tabpanel', {name:'Alice',exact:true}));
  await page.screenshot({ path: testInfo.outputPath('profile-tabs-real-history.png') });

  // Both entry points read the same durable natural match result, including after reload.
  await page.getByRole('button',{name:'Startseite',exact:true}).click();
  await page.getByRole('button',{name:'Spielerprofile',exact:true}).click();
  await page.getByRole('button',{name:'Alice öffnen',exact:true}).click();
  await page.getByRole('button',{name:'Statistik von Alice',exact:true}).click();
  await expectNaturalCareer(page.locator('.profile-statistics'));
  await page.reload();
  await page.getByRole('button',{name:'Alice öffnen',exact:true}).click();
  await page.getByRole('button',{name:'Statistik von Alice',exact:true}).click();
  await expectNaturalCareer(page.locator('.profile-statistics'));
});
