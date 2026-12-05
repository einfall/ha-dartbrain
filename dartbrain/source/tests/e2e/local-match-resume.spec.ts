import { createOnlineLobby } from './onlineLobbyHelpers';
import { expect, type Page } from '@playwright/test';
import { clickT20, setupLocalMatch, submitVisit } from './appHelpers';
import { test } from './dartbrain-fixtures';

function countResumes(page: Page, matchId: string) {
  let count = 0;
  page.on('websocket', ws => {
    if (new URL(ws.url()).pathname !== '/ws') return;
    ws.on('framereceived', frame => {
      const msg = JSON.parse(frame.payload.toString());
      if (msg.type === 'match_state' && msg.match.id === matchId && msg.yourPlayerIds?.length) count++;
    });
  });
  return () => count;
}

test('keeps the open visit available from Home and the profile page', async ({ page }) => {
  await setupLocalMatch(page, ['Mara'], 301);
  const matchUrl = page.url();
  await clickT20(page);
  await expect(page.locator('[data-dart-value]').first()).toHaveText('T20');

  const header = page.getByRole('banner');
  const home = header.getByRole('button', { name: 'Startseite' });
  const resume = page.getByRole('button', { name: 'Spiel fortsetzen', exact: true });
  await home.click();
  await expect(resume).toBeVisible();
  await page.getByRole('button', { name: 'Spielerprofile', exact: true }).click();
  await expect(page).toHaveURL(/\/profiles$/);
  await expect(header.getByText('DartBrain')).toBeVisible();
  const toolbar = page.locator('.profile-library__toolbar');
  await expect(toolbar.getByRole('searchbox', { name: 'Spieler suchen' })).toBeVisible();
  await expect(toolbar.getByRole('button', { name: 'Profil anlegen' })).toBeEnabled();
  await page.reload();
  await expect(page).toHaveURL(/\/profiles$/);
  await home.click();
  await resume.click();
  await expect(page).toHaveURL(matchUrl);
  await expect(page.locator('[data-dart-value]').first()).toHaveText('T20');

  await home.click();
  await page.getByRole('button', { name: 'Spielen', exact: true }).click();
  await expect(page).toHaveURL(/\/lobby\//);
  await home.click();
  await expect(page).toHaveURL(new URL('/', matchUrl).href);
  await expect(page.getByRole('button', { name: 'Spielen', exact: true })).toBeVisible();
  await resume.click();
  await expect(page).toHaveURL(matchUrl);
  await expect(page.locator('[data-dart-value]').first()).toHaveText('T20');
});

test('resumes a corrected local visit after sleep and a hard restart, then permanently ends it', async ({
  page, context, browser, dartbrainServer,
}) => {
  test.setTimeout(90_000);
  await setupLocalMatch(page, ['Mara'], 301);
  const url = page.url();
  const matchId = new URL(url).pathname.split('/').at(-1)!;
  await clickT20(page);
  await page.getByRole('button', { name: /^Wurf 1 korrigieren:/ }).click();
  const correction = page.getByRole('dialog', { name: 'Wurf 1 korrigieren' });
  await correction.getByRole('tab', { name: 'Scheibe', exact: true }).click();
  const board = correction.getByTestId('dartboard');
  const bounds = await board.boundingBox();
  if (!bounds) throw new Error('Correction board not visible');
  await board.click({ position: { x: bounds.width / 2, y: bounds.height * 0.134 } });
  await expect(page.locator('[data-dart-value]').first()).toHaveText('D20');
  await page.close();

  const newcomer = await browser.newPage();
  try {
    await newcomer.goto(dartbrainServer.url);
    await expect(newcomer.getByRole('button', { name: /Spiel fortsetzen/ })).toHaveCount(0);
    await newcomer.evaluate(id => {
      sessionStorage.setItem('dartbrain_reconnect', JSON.stringify({ matchId: id, token: 'foreign-seat' }));
    }, matchId);
    await newcomer.goto(url);
    await expect(newcomer.getByText(/gespeicherte Platz ist nicht mehr verfügbar/)).toBeVisible();
    await expect(newcomer).toHaveURL(dartbrainServer.url + '/');
  } finally { await newcomer.close(); }

  // Exceed the real server disconnect grace before redeeming the original seat in a different tab.
  await new Promise(resolve => setTimeout(resolve, 3_200));
  const resumed = await context.newPage();
  const resumedCount = countResumes(resumed, matchId);
  await resumed.goto('/');
  await resumed.getByRole('button', { name: 'Spiel fortsetzen', exact: true }).click();
  await expect(resumed).toHaveURL(url);
  await expect(resumed.locator('[data-dart-value]').first()).toHaveText('D20');
  await clickT20(resumed);
  await expect(resumed.locator('[data-dart-value]').nth(1)).toHaveText('T20');

  await dartbrainServer.restart();
  await expect.poll(resumedCount, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
  const slots = resumed.locator('[data-dart-value]');
  await expect(slots.first()).toHaveText('D20');
  await expect(slots.nth(1)).toHaveText('T20');
  await submitVisit(resumed);
  await expect(resumed.locator('[data-player="Mara"]').getByText('201', { exact: true })).toBeVisible();
  const beforeRestart = resumedCount();
  await dartbrainServer.restart();
  await expect.poll(resumedCount, { timeout: 20_000 }).toBeGreaterThan(beforeRestart);
  await expect(resumed.locator('[data-player="Mara"]').getByText('201', { exact: true })).toBeVisible();

  await resumed.getByRole('button', { name: 'Startseite', exact: true }).click();
  const game = resumed.getByTestId('home-game-' + matchId);
  await game.getByRole('button', { name: 'Spiel beenden', exact: true }).click();
  await resumed.getByRole('dialog', { name: 'Spiel beenden?', exact: true })
    .getByRole('button', { name: 'Ja, Spiel beenden', exact: true }).click();
  await expect(game).toHaveCount(0);
  await expect(resumed).toHaveURL(dartbrainServer.url + '/');
  await expect(resumed.getByRole('button', { name: /Spiel fortsetzen/ })).toHaveCount(0);
  await dartbrainServer.restart();
  await resumed.reload();
  await expect(resumed.getByRole('button', { name: 'Spielen', exact: true })).toBeEnabled();
  await expect(resumed.getByRole('button', { name: /Spiel fortsetzen/ })).toHaveCount(0);
});

test('clears a visible board when the server rejects its saved seat after an outage', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('dartbrain_e2e', '1'));
  await setupLocalMatch(page, ['Mara'], 301);
  await clickT20(page);
  await expect(page.locator('[data-dart-value]').first()).toHaveText('T20');
  await page.evaluate(() => {
    const saved = JSON.parse(sessionStorage.getItem('dartbrain_reconnect')!);
    sessionStorage.setItem('dartbrain_reconnect', JSON.stringify({ ...saved, token: 'stale-seat' }));
    const link = (window as unknown as { __ws: { drop(): void } }).__ws;
    link.drop();
  });
  await expect(page.getByRole('status').filter({ hasText: 'Verbindung unterbrochen' })).toBeVisible();
  await expect(page.getByText(/gespeicherte Platz ist nicht mehr verfügbar/)).toBeVisible();
  await expect(page.getByTestId('dartboard')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Spiel fortsetzen/ })).toHaveCount(0);
});

test('spectator links preserve both local games and their open visits across tabs', async ({ page, context }) => {
  test.setTimeout(60_000);
  await setupLocalMatch(page, ['Mara'], 301);
  const ownUrl = page.url();
  const ownId = new URL(ownUrl).pathname.split('/').at(-1)!;
  const ownSpectatorUrl = ownUrl.replace('/match/', '/spectate/');
  await clickT20(page);
  await expect(page.locator('[data-dart-value]').first()).toHaveText('T20');

  // A linked window can inherit a copy of the opener's sessionStorage.
  const opened = page.waitForEvent('popup');
  await page.evaluate(url => { window.open(url, '_blank'); }, ownSpectatorUrl);
  const watcher = await opened;
  await expect(watcher.getByLabel('Zuschauermodus')).toBeVisible();
  await expect(page.getByRole('banner').getByRole('button', { name: 'Spiel beenden', exact: true })).toHaveCount(0);
  await expect(page.getByTestId('dartboard')).toHaveAttribute('data-can-throw', 'true');
  await watcher.close();

  const other = await context.newPage();
  await setupLocalMatch(other, ['Lena'], 301);
  const otherId = new URL(other.url()).pathname.split('/').at(-1)!;
  const otherSpectatorUrl = other.url().replace('/match/', '/spectate/');
  for (const url of [ownSpectatorUrl, otherSpectatorUrl]) {
    await page.goto(url);
    await expect(page.getByLabel('Zuschauermodus')).toBeVisible();
    await expect(page).toHaveURL(url);
    await page.getByRole('button', { name: 'Beobachtung beenden', exact: true }).click();
    await expect(page.getByTestId('home-game-' + otherId).getByRole('button', { name: 'Spiel fortsetzen', exact: true })).toBeVisible();
    await page.getByTestId('home-game-' + ownId).getByRole('button', { name: 'Spiel fortsetzen', exact: true }).click();
    await expect(page).toHaveURL(ownUrl);
    await expect(page.locator('[data-dart-value]').first()).toHaveText('T20');
    await expect(page.getByRole('banner').getByRole('button', { name: 'Spiel beenden', exact: true })).toHaveCount(0);
    await expect(page.getByTestId('dartboard')).toHaveAttribute('data-can-throw', 'true');
  }
  await clickT20(other);
  await expect(other.locator('[data-dart-value]').first()).toHaveText('T20');
});

test('joining an invited lobby from a local game keeps that game resumable', async ({ page, context }) => {
  await setupLocalMatch(page, ['Mara'], 301);
  const gameUrl = page.url();
  await clickT20(page);
  await expect(page.locator('[data-dart-value]').first()).toHaveText('T20');
  const host = await context.newPage();
  await createOnlineLobby(host);
  const code = await host.getByText('Invite Code', { exact: true }).locator('..').locator('code').innerText();
  await page.goto('/lobby/join/' + code.trim());
  await expect(page).toHaveURL(host.url());
  await page.getByRole('button', { name: 'Leave', exact: true }).click();
  await page.getByRole('button', { name: 'Spiel fortsetzen', exact: true }).click();
  await expect(page).toHaveURL(gameUrl);
  await expect(page.locator('[data-dart-value]').first()).toHaveText('T20');
});
