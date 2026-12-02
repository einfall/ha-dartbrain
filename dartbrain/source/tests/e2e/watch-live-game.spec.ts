import { expect, type BrowserContext } from '@playwright/test';
import { test } from './dartbrain-fixtures';
import { setupLocalMatch, clickT20, submitVisit, winLegAt501 } from './appHelpers';

async function captureSocket(context: BrowserContext) {
  await context.addInitScript(() => {
    const Base = window.WebSocket;
    class Socket extends Base {
      send(data: Parameters<WebSocket['send']>[0]) {
        if (typeof data === 'string') {
          try { const message = JSON.parse(data); if (message.type === 'add_dart') (window as unknown as { lastDartMessage: unknown }).lastDartMessage = message; } catch { /* non-JSON test transport */ }
        }
        super.send(data);
      }
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        if (String(url).endsWith('/ws')) (window as unknown as { gameSocket: WebSocket }).gameSocket = this;
      }
    }
    window.WebSocket = Socket;
  });
}

test('observes beside resume in a separate tab without changing the owner seat or game', async ({ page, context }, testInfo) => {
  await captureSocket(context);
  await setupLocalMatch(page, ['Alice', 'Bob'], 501);
  const matchId = page.url().split('/match/')[1];
  const savedKey = 'dartbrain.local-match.' + matchId;
  const resumeBefore = await page.evaluate(key => localStorage.getItem(key), savedKey);
  expect(resumeBefore).toBeTruthy();
  await page.getByRole('button', { name: 'Startseite', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Spiel fortsetzen', exact: true })).toBeVisible();
  const observe = page.getByRole('link', { name: 'Spiel beobachten', exact: true });
  await expect(observe).toHaveAttribute('rel', 'noopener noreferrer');
  const popup = context.waitForEvent('page');
  await observe.click();
  const viewer = await popup;
  await expect(viewer.getByLabel('Zuschauermodus')).toBeVisible();
  expect(await viewer.evaluate(() => window.opener)).toBeNull();
  expect(await viewer.evaluate(() => sessionStorage.getItem('dartbrain_reconnect'))).toBeNull();
  await expect(viewer.getByRole('button', { name: 'Kameras', exact: true })).toHaveCount(0);
  await expect(viewer.getByRole('button', { name: 'Settings', exact: true })).toHaveCount(0);
  await expect(viewer.getByRole('button', { name: /Bildsammlung/ })).toHaveCount(0);
  await expect(viewer.getByRole('button', { name: 'Weiter', exact: true })).toHaveCount(0);
  await expect(viewer.getByTestId('dartboard')).toHaveAttribute('data-can-throw', 'false');
  await page.getByRole('button', { name: 'Spiel fortsetzen', exact: true }).click();
  await expect(page.getByTestId('dartboard')).toHaveAttribute('data-can-throw', 'true');
  for (let n = 0; n < 3; n++) await clickT20(page);
  await submitVisit(page);
  await expect(viewer.locator('[data-player="Alice"]').getByText('321', { exact: true })).toBeVisible();
  const slots = await page.locator('[data-visit-slot]').allTextContents();
  // Even a directly forged scoring command from the spectator socket must be refused.
  const validDartMessage = await page.evaluate(() => (window as unknown as { lastDartMessage: unknown }).lastDartMessage);
  expect(validDartMessage).toBeTruthy();
  await viewer.evaluate(message => (window as unknown as { gameSocket: WebSocket }).gameSocket.send(JSON.stringify(message)), validDartMessage);
  await viewer.reload();
  await expect(viewer.getByLabel('Zuschauermodus')).toBeVisible();
  await expect(viewer.locator('[data-player="Alice"]').getByText('321', { exact: true })).toBeVisible();
  expect(await page.locator('[data-visit-slot]').allTextContents()).toEqual(slots);
  await viewer.screenshot({ path: testInfo.outputPath('watching-live-game.png') });
  await viewer.setViewportSize({ width: 390, height: 844 });
  await expect(viewer.getByLabel('Zuschauermodus')).toBeVisible();
  expect(await viewer.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await viewer.screenshot({ path: testInfo.outputPath('watching-live-game-mobile.png') });
  await viewer.getByRole('button', { name: 'Beobachtung beenden', exact: true }).click();
  await expect(viewer).toHaveURL(/\/$/);
  await expect(page).toHaveURL(new RegExp('/match/' + matchId + '$'));
  await expect(page.getByTestId('dartboard')).toHaveAttribute('data-can-throw', 'true');
  const resumeAfter = await page.evaluate(key => localStorage.getItem(key), savedKey);
  expect(resumeAfter).toBeTruthy();
  expect(JSON.parse(resumeAfter!).token === JSON.parse(resumeBefore!).token).toBe(true);
  expect(JSON.parse(resumeAfter!).matchId).toBe(matchId);
  await viewer.close();
});

test('discovers another display and keeps end states read-only', async ({ page, browser, baseURL }, testInfo) => {
  await setupLocalMatch(page, ['Alice', 'Bob'], 501);
  const matchId = page.url().split('/match/')[1];
  const other = await browser.newContext({ baseURL });
  try {
    const home = await other.newPage();
    await home.goto('/');
    const section = home.getByRole('region', { name: 'Laufende Spiele beobachten' });
    await expect(section.getByText('Alice · Bob', { exact: true })).toBeVisible();
    const catalog = await (await home.request.get('/api/dartbrain/watchable-matches')).json();
    expect(catalog.matches[0].id).toBe(matchId);
    expect(Object.keys(catalog.matches[0]).sort()).toEqual(['createdAt', 'id', 'ownerOnline', 'players']);
    expect(catalog.matches[0].ownerOnline).toBe(true);
    await home.screenshot({ path: testInfo.outputPath('discover-live-game.png') });
    const popup = other.waitForEvent('page');
    await section.getByRole('link', { name: 'Spiel beobachten', exact: true }).click();
    const viewer = await popup;
    await expect(viewer.getByLabel('Zuschauermodus')).toBeVisible();
    await winLegAt501(page);
    await expect(viewer.getByText(/Alice wins!/)).toBeVisible();
    await expect(viewer.getByRole('status').filter({ hasText: 'Partie beendet' })).toBeVisible();
    await expect.poll(async () => (await (await home.request.get('/api/dartbrain/watchable-matches')).json()).matches.length).toBe(0);
    await viewer.getByRole('button', { name: 'Startseite', exact: true }).click();
    await expect(viewer).toHaveURL(/\/$/);
  } finally { await other.close(); }
});


test('marks an offline display and resumes observing the same game after a server restart', async ({ page, context, browser, baseURL, dartbrainServer }) => {
  await setupLocalMatch(page, ['Eva'], 301);
  const matchId = page.url().split('/match/')[1];
  const other = await browser.newContext({ baseURL });
  try {
    const viewer = await other.newPage();
    await viewer.goto('/spectate/' + matchId);
    await expect(viewer.getByLabel('Zuschauermodus')).toBeVisible();
    await page.close();
    await expect(viewer.getByRole('status').filter({ hasText: 'Spielanzeige offline' })).toBeVisible({ timeout: 10000 });
    await dartbrainServer.restart();
    await expect(viewer.getByRole('status').filter({ hasText: 'Spielanzeige offline' })).toBeVisible({ timeout: 20000 });
    await expect(viewer.getByTestId('dartboard')).toHaveAttribute('data-can-throw', 'false');
    const returningOwner = await context.newPage();
    await returningOwner.goto('/');
    await returningOwner.getByRole('button', { name: 'Spiel fortsetzen', exact: true }).click();
    await expect(returningOwner).toHaveURL(new RegExp('/match/' + matchId + '$'));
    await expect(returningOwner.getByTestId('dartboard')).toHaveAttribute('data-can-throw', 'true');
    await expect(viewer.getByRole('status').filter({ hasText: 'Spielanzeige offline' })).toHaveCount(0, { timeout: 10000 });
    await expect(viewer.getByLabel('Zuschauermodus')).toBeVisible();
    await viewer.getByRole('button', { name: 'Beobachtung beenden', exact: true }).click();
    await expect(returningOwner.getByTestId('dartboard')).toHaveAttribute('data-can-throw', 'true');
    await returningOwner.close();
  } finally { await other.close(); }
});
