import { expect, type Page } from '@playwright/test';
import { test } from './dartbrain-fixtures';
import { setupLocalMatch, winLegAt501 } from './appHelpers';

async function checkPageHeader(page: Page, title: string) {
  const header = page.getByTestId('page-header');
  await expect(header.getByRole('heading', { name: title, exact: true })).toBeVisible();
  const box = (await header.boundingBox())!;
  const bar = (await page.locator('.top-bar').boundingBox())!;
  expect(box.y - (bar.y + bar.height)).toBeGreaterThanOrEqual(15);
  expect(box.x).toBeGreaterThanOrEqual(12);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width - 12);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  return box;
}

test('provides consistent back headers on profiles, statistics and game setup across screen sizes', async ({ page }, testInfo) => {
  for (const viewport of [{ width: 1920, height: 1080 }, { width: 1024, height: 768 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await page.goto('/');
    const edges: { x: number; width: number }[] = [];
    for (const title of ['Spielerprofile', 'Statistiken', 'Spielen']) {
      await page.getByRole('navigation', { name: 'Hauptmenü' }).getByRole('button', { name: title, exact: true }).click();
      const box = await checkPageHeader(page, title);
      edges.push({ x: box.x, width: box.width });
      if (title === 'Spielen') {
        // Camera setup is centralized in the named menu, without a second USB action in this header.
        await expect(page.getByTestId('page-header').getByRole('button', { name: /USB-Kamera/ })).toHaveCount(0);
        await expect(page.getByRole('group', { name: 'Spieler auswählen' })).toBeVisible();
      }
      if (viewport.width === 1920) await page.screenshot({ path: testInfo.outputPath('desktop-' + title + '.png') });
      await page.getByRole('button', { name: 'Zurück zur Startseite', exact: true }).click();
      await expect(page).toHaveURL(/\/$/);
      await expect(page.getByRole('navigation', { name: 'Hauptmenü' })).toBeVisible();
    }
    for (const edge of edges.slice(1)) {
      expect(edge.x).toBeCloseTo(edges[0].x, 0);
      expect(edge.width).toBeCloseTo(edges[0].width, 0);
    }
  }
});

test('shows the last played date from a real completed match in profiles and statistics after reload', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const created = await (await page.request.post('/api/dartbrain/profiles', { data: { name: 'Alice', avatarId: null } })).json();
  await page.request.post('/api/dartbrain/profiles', { data: { name: 'Idle', avatarId: null } });
  await page.goto('/profiles');
  await expect(page.getByRole('button', { name: 'Alice öffnen', exact: true })).toContainText('Noch kein abgeschlossenes Spiel');
  await page.getByRole('button', { name: 'Zurück zur Startseite', exact: true }).click();

  await setupLocalMatch(page, ['Alice', 'Bob'], 501);
  await winLegAt501(page);
  await expect(page.getByText(/Alice wins!/)).toBeVisible();
  await page.getByRole('button', { name: 'Startseite', exact: true }).click();
  const history = await (await page.request.get('/api/dartbrain/profiles/' + created.id)).json();
  expect(history.matches.length).toBeGreaterThan(0);
  const lastPlayed = Math.max(...history.matches.map((match: { finishedAt: number }) => match.finishedAt));
  const iso = new Date(lastPlayed).toISOString();

  await page.getByRole('button', { name: 'Spielerprofile', exact: true }).click();
  const alice = page.getByRole('button', { name: 'Alice öffnen', exact: true });
  await expect(alice.locator('time')).toHaveAttribute('datetime', iso);
  await expect(page.getByRole('button', { name: 'Idle öffnen', exact: true })).toContainText('Noch kein abgeschlossenes Spiel');
  await alice.click();
  const detail = page.locator('.profile-library__detail');
  await expect(detail.getByTestId('profile-last-played').locator('time')).toHaveAttribute('datetime', iso);
  await page.screenshot({ path: testInfo.outputPath('profile-last-played.png') });
  await page.getByRole('button', { name: 'Statistik von Alice', exact: true }).click();
  await expect(page.getByTestId('page-header').getByRole('heading', { name: 'Statistiken', exact: true })).toBeVisible();
  await expect(page.locator('.profile-statistics').getByTestId('profile-last-played').locator('time')).toHaveAttribute('datetime', iso);
  await page.getByRole('button', { name: 'Zurück zu Spielerprofilen', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Statistik von Alice', exact: true })).toBeVisible();

  // A later rename is an edit to the profile, never a new gameplay date.
  await detail.getByRole('button', { name: 'Profil bearbeiten', exact: true }).click();
  await detail.getByLabel('Profilname').fill('Alice neu');
  await detail.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Alice neu öffnen', exact: true }).locator('time')).toHaveAttribute('datetime', iso);
  await page.getByRole('button', { name: 'Zurück zur Startseite', exact: true }).click();
  await page.getByRole('button', { name: 'Statistiken', exact: true }).click();
  const selectedTab = page.getByRole('tab', { name: 'Alice neu', exact: true });
  await selectedTab.click();
  await expect(selectedTab).toHaveAttribute('aria-selected', 'true');
  await expect(selectedTab.getByTestId('profile-last-played').locator('time')).toHaveAttribute('datetime', iso);
  await page.reload();
  await selectedTab.click();
  await expect(selectedTab.getByTestId('profile-last-played').locator('time')).toHaveAttribute('datetime', iso);
  await page.screenshot({ path: testInfo.outputPath('statistics-last-played.png') });
});

test('keeps collection in the camera tabs and camera actions on the board', async ({ page }) => {
  await page.addInitScript(() => {
    const counter = window as unknown as { captureRequests: number };
    counter.captureRequests = 0;
    if (navigator.mediaDevices) Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true,
      value: () => { counter.captureRequests++; return Promise.reject(new Error('No physical camera in this test')); },
    });
  });
  await setupLocalMatch(page, ['Alice'], 301);
  const top = page.locator('.top-bar');
  await expect(top.getByRole('button', { name: 'Kameras', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name:'Kameras', exact:true })).toHaveCount(1);
  await expect(top.getByRole('button', { name: /Bildsammlung/ })).toHaveCount(0);
  await expect(top.getByRole('button', {name:'Spiel beenden', exact:true})).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Ansicht wählen', exact: true })).toBeVisible();
  await expect(top.getByRole('button', { name: /^Cameras/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Kameras', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Kameras', exact: true });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('tab', {name:'Bildsammlung & Modelltraining', exact:true})).toBeVisible();
  await expect(dialog.getByRole('switch', {name:'Kamerabilder im Spiel teilen', exact:true})).toHaveCount(1);
  expect(await page.evaluate(() => (window as unknown as { captureRequests: number }).captureRequests)).toBe(0);
  await dialog.getByRole('button',{name:'Gerät verbinden',exact:true}).click();
  const pair=page.getByRole('dialog',{name:'Pair scoring device',exact:true});
  await expect(pair).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(pair).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('dartboard')).toBeVisible();
  await expect(page.locator('[data-player="Alice"]').getByText('301', { exact: true })).toBeVisible();
});
