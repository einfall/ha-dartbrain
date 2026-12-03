import { expect, type BrowserContext, type Page } from '@playwright/test';
import WebSocket from 'ws';
import { networkInterfaces } from 'node:os';
import { test } from './dartbrain-fixtures';
import { setupLocalMatch, clickT20, submitVisit } from './appHelpers';
import { summarizeProfile, type ProfileHistory } from '../../src/shared/profiles';

async function captureEndStates(context: BrowserContext) {
  await context.addInitScript(() => {
    const Base = window.WebSocket;
    class Socket extends Base {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        this.addEventListener('message', event => {
          try {
            const message = JSON.parse(String(event.data));
            if (message.type !== 'match_finished') return;
            const target = window as unknown as { finishedStates?: { id: string; status: string; winnerId: string | null; departed: string[]; players: number }[] };
            (target.finishedStates ??= []).push({ id: message.match.id, status: message.match.status,
              winnerId: message.match.winnerId, departed: message.match.departed, players: message.match.players.length });
          } catch { /* Other transport events are irrelevant to this test. */ }
        });
      }
    }
    window.WebSocket = Socket;
  });
}

async function catalog(page: Page) {
  return (await (await page.request.get('/api/dartbrain/watchable-matches', { maxRetries: 2 })).json()).matches as { id: string; ownerOnline: boolean }[];
}

async function expectAborted(page: Page, matchId: string) {
  await expect.poll(() => page.evaluate(id => {
    const states = (window as unknown as { finishedStates?: { id: string; status: string; winnerId: string | null; departed: string[]; players: number }[] }).finishedStates ?? [];
    return states.some(state => state.id === id && state.status === 'finished' && state.winnerId === null && state.departed.length === state.players);
  }, matchId)).toBe(true);
  await expect(page.locator('[data-testid="dartboard"][data-can-throw="true"]')).toHaveCount(0);
}

async function rejectOldSeat(baseURL: string, matchId: string, token: string) {
  const ws = new WebSocket(baseURL.replace(/^http/, 'ws') + '/ws');
  try {
    const reply = await new Promise<{ type: string; code?: string }>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('No reply to revoked seat')), 5000);
      ws.on('error', error => { clearTimeout(timeout); reject(error); });
      ws.on('open', () => ws.send(JSON.stringify({ type: 'reconnect', matchId, token })));
      ws.on('message', data => {
        const message = JSON.parse(data.toString());
        if (message.type !== 'error' && message.type !== 'resume') return;
        clearTimeout(timeout); resolve(message);
      });
    });
    expect(reply.type).toBe('error');
    expect(reply.code).toBe('resume_rejected');
  } finally { ws.close(); }
}

test('cancels or confirms one parked local game from its resume row without ending another game', async ({ page, context, browser, baseURL }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await context.addInitScript(() => localStorage.setItem('dartbrain.play.advance', 'off'));
  await captureEndStates(context);
  await setupLocalMatch(page, ['Alice'], 301);
  const matchId = page.url().split('/match/')[1];
  const savedKey = 'dartbrain.local-match.' + matchId;
  const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), savedKey);
  for (let n = 0; n < 3; n++) await clickT20(page);
  await submitVisit(page);
  await expect(page.locator('[data-player="Alice"]').getByText('121', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Startseite', exact: true }).click();
  const otherOwner = await context.newPage();
  await setupLocalMatch(otherOwner, ['Other'], 501);
  const otherId = otherOwner.url().split('/match/')[1];
  const otherSaved = await otherOwner.evaluate(id => localStorage.getItem('dartbrain.local-match.' + id), otherId);
  const row = page.getByTestId('home-game-' + matchId);
  await expect(row.getByRole('button', { name: 'Spiel fortsetzen', exact: true })).toBeVisible();
  await expect(row.getByRole('link', { name: 'Spiel beobachten', exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: 'Spiel beenden', exact: true })).toBeVisible();
  const popup = context.waitForEvent('page');
  await row.getByRole('link', { name: 'Spiel beobachten', exact: true }).click();
  const viewer = await popup;
  await expect(viewer.getByLabel('Zuschauermodus')).toBeVisible();
  await expect(viewer.locator('[data-player="Alice"]').getByText('121', { exact: true })).toBeVisible();

  await row.getByRole('button', { name: 'Spiel beenden', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Spiel beenden?', exact: true });
  await expect(dialog).toContainText('Alice');
  await expect(dialog).toContainText(/Sieg|Niederlage/);
  await page.screenshot({ path: testInfo.outputPath('end-owned-game-confirmation.png') });
  await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect((await catalog(page)).some(game => game.id === matchId)).toBe(true);
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).token, savedKey)).toBe(saved.token);
  await expect(viewer.locator('[data-player="Alice"]').getByText('121', { exact: true })).toBeVisible();

  await row.getByRole('button', { name: 'Spiel beenden', exact: true }).click();
  await dialog.getByRole('button', { name: 'Ja, Spiel beenden', exact: true }).click();
  await expect(row).toHaveCount(0);
  await expect.poll(() => page.evaluate(key => localStorage.getItem(key), savedKey)).toBeNull();
  await expectAborted(page, matchId);
  await expectAborted(viewer, matchId);
  expect((await catalog(page)).map(game => game.id)).toEqual([otherId]);
  expect(await otherOwner.evaluate(id => localStorage.getItem('dartbrain.local-match.' + id), otherId)).toBe(otherSaved);
  await expect(otherOwner.getByTestId('dartboard')).toHaveAttribute('data-can-throw', 'true');
  await expect(otherOwner.locator('[data-player="Other"]').getByText('501', { exact: true })).toBeVisible();
  await rejectOldSeat(baseURL!, matchId, saved.token);
  const profiles = await (await page.request.get('/api/dartbrain/profiles')).json();
  const alice = profiles.find((profile: { name: string }) => profile.name === 'Alice');
  const history = await (await page.request.get('/api/dartbrain/profiles/' + alice.id)).json() as ProfileHistory;
  expect(history.matches).toHaveLength(1);
  expect(history.matches[0]).toMatchObject({ matchId, completed: false, won: false, points: 180, darts: 3 });
  expect(summarizeProfile(history.matches)).toMatchObject({ matches: 0, wins: 0, legs: 0, points: 180, darts: 3 });
  const logs = await (await page.request.get('/api/dartbrain/logging/events?matchId=' + matchId, { headers: { Origin: baseURL! } })).json();
  expect(logs.events.some((event: { type: string }) => event.type === 'match.ended-from-home')).toBe(true);
  await viewer.close();
  await otherOwner.close();
});

test('ends a discovered offline display game from another browser and keeps its revoked seat ended after restart', async ({ page, context, browser, baseURL, dartbrainServer }, testInfo) => {
  const address = Object.values(networkInterfaces()).flat().find(entry => entry && !entry.internal && entry.family === 'IPv4')?.address;
  test.skip(!address, 'A non-loopback interface is required to exercise a device without settings authority.');
  const otherBaseURL = `http://${address}:${new URL(baseURL!).port}`;
  await captureEndStates(context);
  await setupLocalMatch(page, ['Eva'], 301);
  const matchId = page.url().split('/match/')[1];
  const saved = await page.evaluate(id => JSON.parse(localStorage.getItem('dartbrain.local-match.' + id)!), matchId);
  const other = await browser.newContext({ baseURL: otherBaseURL });
  try {
    await captureEndStates(other);
    const home = await other.newPage();
    await home.setViewportSize({ width: 390, height: 844 });
    await home.goto('/');
    expect((await home.request.put('/api/dartbrain/board-name', {
      headers: { Origin: otherBaseURL }, data: { name: 'Must not gain settings access' },
    })).status()).toBe(401);
    const row = home.getByTestId('home-game-' + matchId);
    await expect(row.getByRole('link', { name: 'Spiel beobachten', exact: true })).toBeVisible();
    await expect(row.getByRole('button', { name: 'Spiel fortsetzen', exact: true })).toHaveCount(0);
    const viewer = await other.newPage();
    await viewer.goto('/spectate/' + matchId);
    await expect(viewer.getByLabel('Zuschauermodus')).toBeVisible();
    await page.close();
    await expect(row).toContainText('Wartet auf die Spielanzeige');
    await expect(row.getByRole('button', { name: 'Spiel beenden', exact: true })).toBeEnabled();
    await row.getByRole('button', { name: 'Spiel beenden', exact: true }).click();
    const dialog = home.getByRole('dialog', { name: 'Spiel beenden?', exact: true });
    await expect(dialog).toContainText('Eva');
    expect(await home.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const box = (await dialog.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await home.screenshot({ path: testInfo.outputPath('end-discovered-game-phone.png') });
    await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).click();
    expect((await catalog(home)).some(game => game.id === matchId)).toBe(true);
    await row.getByRole('button', { name: 'Spiel beenden', exact: true }).click();
    await dialog.getByRole('button', { name: 'Ja, Spiel beenden', exact: true }).click();
    await expect(row).toHaveCount(0);
    await expectAborted(viewer, matchId);
    await rejectOldSeat(baseURL!, matchId, saved.token);
    await dartbrainServer.restart();
    await expect.poll(async () => (await catalog(home)).some(game => game.id === matchId), { timeout: 20000 }).toBe(false);
    await rejectOldSeat(baseURL!, matchId, saved.token);
    const returningOwner = await context.newPage();
    await returningOwner.goto('/');
    await expect(returningOwner.getByTestId('home-game-' + matchId)).toHaveCount(0);
    await returningOwner.close();
  } finally { await other.close(); }
});

test('a confirmed Home cancellation drops its revoked resume credential and permits a fresh game after reload', async ({ page }) => {
  await setupLocalMatch(page, ['Cancelled'], 301);
  const matchId = page.url().split('/match/')[1];
  await page.getByRole('button', { name: 'Startseite', exact: true }).click();
  const row = page.getByTestId('home-game-' + matchId);
  await row.getByRole('button', { name: 'Spiel beenden', exact: true }).click();
  await page.getByRole('dialog', { name: 'Spiel beenden?', exact: true })
    .getByRole('button', { name: 'Ja, Spiel beenden', exact: true }).click();
  await expect(row).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('dartbrain_reconnect'))).toBeNull();
  await page.reload();
  await expect(page.getByRole('region', { name: 'Systemstatus' })).toContainText('Server verbunden');
  await expect(page.getByText('Cannot resume this session', { exact: true })).toHaveCount(0);
  await setupLocalMatch(page, ['Fresh'], 501);
  await expect(page.locator('[data-player="Fresh"]').getByText('501', { exact: true })).toBeVisible();
  await clickT20(page);
  await expect(page.locator('[data-player="Fresh"]').getByText('441', { exact: true })).toBeVisible();
});
