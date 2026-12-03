import { expect } from '@playwright/test';
import { test } from './dartbrain-fixtures';
import { setupLocalMatch } from './appHelpers';

test('game errors float above the board, close, clear and return without shifting the layout', async ({ page }) => {
  await page.addInitScript(() => {
    const state = window as unknown as { notificationSocket?: WebSocket };
    const Base = WebSocket;
    window.WebSocket = class extends Base {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        if (String(url).includes('/ws')) state.notificationSocket = this;
      }
    };
  });
  await page.setViewportSize({ width: 768, height: 1024 });
  await setupLocalMatch(page, ['Ben'], 501);
  const board = page.getByTestId('dartboard');
  await page.evaluate(async () => { await document.fonts.ready; await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); });
  let previous = Number.NaN, stable = 0;
  await expect.poll(async () => {
    const current = (await board.boundingBox())!.y;
    stable = Math.abs(current - previous) < 0.1 ? stable + 1 : 0; previous = current;
    return stable;
  }).toBeGreaterThanOrEqual(2);
  const top = await board.evaluate(element => element.closest('.frontend-grid-box')!.getBoundingClientRect().y);
  const error = 'Test: Der Wurf konnte nicht gespeichert werden.';
  const sendError = () => page.evaluate(message => {
    (window as unknown as { notificationSocket: WebSocket }).notificationSocket.dispatchEvent(
      new MessageEvent('message', { data: JSON.stringify({ type: 'error', message }) }));
  }, error);
  await sendError();
  const notification = page.getByRole('alert').filter({ hasText: error });
  await expect(notification).toBeVisible(); await expect(notification).toHaveCount(1);
  expect(Math.abs(await board.evaluate(element => element.closest('.frontend-grid-box')!.getBoundingClientRect().y) - top)).toBeLessThan(1);
  expect(await notification.evaluate(element => getComputedStyle(element.parentElement!).position)).toBe('fixed');
  await notification.getByRole('button', { name: 'Meldung schließen' }).click();
  await expect(notification).toHaveCount(0);
  await sendError(); await expect(notification).toBeVisible();
});

test('a connection interruption is a notification, keeps the game inert and clears on reconnect', async ({ page }) => {
  await page.addInitScript(() => {
    const state = window as unknown as { notificationSocket?: WebSocket; blockNotificationSockets: boolean };
    state.blockNotificationSockets = false;
    const Base = WebSocket;
    window.WebSocket = class extends Base {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        if (!String(url).includes('/ws')) return;
        state.notificationSocket = this;
        if (state.blockNotificationSockets) this.close();
      }
    };
  });
  await page.setViewportSize({ width: 393, height: 852 });
  await setupLocalMatch(page, ['Ben'], 501);
  const board = page.getByTestId('dartboard');
  await page.evaluate(async () => { await document.fonts.ready; await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); });
  let previous = Number.NaN, stable = 0;
  await expect.poll(async () => {
    const current = (await board.boundingBox())!.y;
    stable = Math.abs(current - previous) < 0.1 ? stable + 1 : 0; previous = current;
    return stable;
  }).toBeGreaterThanOrEqual(2);
  const top = await board.evaluate(element => element.closest('.frontend-grid-box')!.getBoundingClientRect().y);
  const disconnect = () => page.evaluate(() => {
    const state = window as unknown as { notificationSocket: WebSocket; blockNotificationSockets: boolean };
    state.blockNotificationSockets = true; state.notificationSocket.close();
  });
  const notification = page.getByRole('status').filter({ hasText: /^VerbindungVerbindung unterbrochen\./ });
  await disconnect();
  await expect(notification).toBeVisible();
  await expect.poll(() => board.evaluate(element => Boolean(element.closest('[inert]')))).toBe(true);
  expect(Math.abs(await board.evaluate(element => element.closest('.frontend-grid-box')!.getBoundingClientRect().y) - top)).toBeLessThan(1);
  await notification.getByRole('button', { name: 'Meldung schließen' }).click();
  await expect(notification).toHaveCount(0);
  await page.evaluate(() => { (window as unknown as { blockNotificationSockets: boolean }).blockNotificationSockets = false; });
  await expect.poll(() => board.evaluate(element => Boolean(element.closest('[inert]')))).toBe(false);
  await disconnect(); await expect(notification).toBeVisible();
});
