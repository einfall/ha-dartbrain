import { expect, type Page } from '@playwright/test';
import type { SessionLogEvent } from '../../src/shared/sessionLog';
import { clickD20, clickS20, clickT19, clickT20, setupLocalMatch, submitVisit } from './appHelpers';
import { operatorKey, test } from './dartbrain-fixtures';

const headers = { Authorization: 'Bearer ' + operatorKey };

async function openLog(page: Page) {
  await page.getByRole('navigation', { name: 'Hauptmenü' }).getByRole('button', { name: 'Einstellungen', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Einstellungen', exact: true });
  await dialog.getByRole('tab', { name: 'Log', exact: true }).click();
  await expect(dialog.getByRole('switch', { name: 'Logging', exact: true })).toBeVisible();
  return dialog;
}

async function matchEvents(page: Page, matchId: string): Promise<SessionLogEvent[]> {
  const response = await page.request.get('/api/dartbrain/logging/events?matchId=' + matchId + '&limit=500', { headers });
  expect(response.ok()).toBe(true);
  return (await response.json()).events;
}

test('reviews real throws and corrections live, separates view pause from logging, and preserves disabled logging through restart', async ({ page, browser, baseURL, dartbrainServer }, testInfo) => {
  test.setTimeout(120000);
  await page.addInitScript(() => localStorage.setItem('dartbrain.play.advance', 'off'));
  await setupLocalMatch(page, ['Alice'], 301);
  const matchId = new URL(page.url()).pathname.split('/').pop()!;
  const context = await browser.newContext({ baseURL, extraHTTPHeaders: headers, viewport: { width: 1440, height: 1100 } });
  try {
    const viewer = await context.newPage();
    await viewer.goto('/');
    let log = await openLog(viewer);
    const logging = () => log.getByRole('switch', { name: 'Logging', exact: true });
    await expect(logging()).toBeChecked();
    await expect(log.getByLabel('Spielsitzung').locator('option[value="' + matchId + '"]')).toHaveCount(1);
    await log.getByLabel('Spielsitzung').selectOption(matchId);
    await clickT20(page);
    await expect(log.locator('[data-event-type="dart.accepted"]')).toHaveCount(1);
    await expect(log.locator('[data-event-type="dart.accepted"]')).toContainText('T20 · 60 Punkte');

    await page.getByRole('button', { name: /^Wurf 1 korrigieren:/ }).click();
    const correction = page.getByRole('dialog', { name: 'Wurf 1 korrigieren', exact: true });
    await correction.getByRole('tab', { name: 'Scheibe', exact: true }).click();
    const board = correction.getByTestId('dartboard');
    const bounds = await board.boundingBox();
    if (!bounds) throw new Error('Correction board missing');
    await board.click({ position: { x: bounds.width / 2, y: bounds.height * .134 } });
    await expect(correction).toBeHidden();
    const corrected = log.locator('[data-event-type="dart.corrected"]');
    await expect(corrected).toHaveCount(1);
    await expect(corrected).toContainText('T20 → D20 · 40 Punkte');
    await corrected.locator('summary').click();
    await expect(corrected.locator('pre')).toContainText('"label": "T20"');
    await expect(corrected.locator('pre')).toContainText('"label": "D20"');
    await log.getByRole('region', { name: 'Log-Ereignisse', exact: true }).scrollIntoViewIfNeeded();
    await log.screenshot({ path: testInfo.outputPath('real-session-log.png') });

    await log.getByRole('button', { name: 'Live-Ansicht pausieren', exact: true }).click();
    const pausedRows = await log.locator('.session-log__event').count();
    await clickS20(page);
    await expect.poll(async () => (await matchEvents(viewer, matchId)).filter(event => event.type === 'dart.accepted').length).toBe(2);
    await expect(log.locator('.session-log__event')).toHaveCount(pausedRows);
    await expect(logging()).toBeChecked();
    await log.getByRole('button', { name: 'Live-Ansicht fortsetzen', exact: true }).click();
    await expect(log.locator('[data-event-type="dart.accepted"]')).toHaveCount(2);

    if (await logging().isChecked()) await logging().click();
    await expect(logging()).not.toBeChecked();
    const countBefore = (await matchEvents(viewer, matchId)).length;
    await clickT19(page);
    await submitVisit(page);
    await expect(page.locator('[data-player="Alice"]').getByText('184', { exact: true })).toBeVisible();
    expect((await matchEvents(viewer, matchId)).length).toBe(countBefore);

    await dartbrainServer.restart();
    await viewer.reload();
    log = await openLog(viewer);
    await expect(logging()).not.toBeChecked();
    await logging().check();
    await expect(logging()).toBeChecked();
    await page.reload();
    await expect(page.locator('[data-player="Alice"]').getByText('184', { exact: true })).toBeVisible();
    await clickD20(page);
    await log.getByLabel('Spielsitzung').selectOption(matchId);
    await expect(log.locator('[data-event-type="dart.accepted"]')).toHaveCount(3);

    const download = viewer.waitForEvent('download');
    await log.getByRole('link', { name: 'Sitzungslog exportieren', exact: true }).click();
    const stream = await (await download).createReadStream();
    if (!stream) throw new Error('Session log download missing');
    const chunks: Buffer[] = []; for await (const chunk of stream) chunks.push(Buffer.from(chunk));
    const text = Buffer.concat(chunks).toString('utf8');
    expect(text).not.toContain(operatorKey);
    const exported = text.trim().split('\n').map(line => JSON.parse(line));
    expect(exported.every(event => event.schemaVersion === 1 && event.matchId === matchId)).toBe(true);
    expect(exported.filter(event => event.type === 'dart.accepted')).toHaveLength(3);
    expect(exported.find(event => event.type === 'dart.corrected').details).toMatchObject({
      before: { label: 'T20', points: 60 }, after: { label: 'D20', points: 40 },
    });
  } finally { await context.close(); }
});

test('pages through a long history with bounded rows and readable camera decisions on phone and desktop', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const start = Date.UTC(2026, 11, 2, 12);
  const all: SessionLogEvent[] = Array.from({ length: 1400 }, (_, index) => ({
    id: index + 1, at: start + index, matchId: 'fixture-game', type: 'vision.scan-decision', source: 'camera',
    details: { cameraName: 'iPhone links', decision: 'report-tips', ms: 73.2, confidence: .98, scanId: 'scan-' + (index + 1) },
  }));
  await page.route(/\/api\/dartbrain\/logging(?:[/?]|$)/, route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/sessions')) return route.fulfill({ json: { sessions: [{
      matchId: 'fixture-game', startedAt: start, lastEventAt: start + 1400, eventCount: 1400,
      players: ['Alice'], mode: 'x01', status: 'in_progress',
    }], truncated: false } });
    if (url.pathname.endsWith('/events')) {
      const limit = Number(url.searchParams.get('limit') ?? 200);
      const before = Number(url.searchParams.get('before') ?? 0), after = Number(url.searchParams.get('after') ?? 0);
      const rows = before ? all.filter(event => event.id < before) : after ? all.filter(event => event.id > after) : all;
      const events = before || !after ? rows.slice(-limit) : rows.slice(0, limit);
      return route.fulfill({ json: { events, nextCursor: events.at(-1)?.id ?? after, truncated: rows.length > limit } });
    }
    return route.fulfill({ json: { enabled: true, available: true, retentionDays: 30, maxBytes: 104857600,
      bytes: 200000, eventCount: 1400, sessionCount: 1, droppedEvents: 0 } });
  });
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto('/');
  const log = await openLog(page);
  await expect(log.locator('.session-log__event')).toHaveCount(200);
  await expect(log.locator('.session-log__event').last()).toContainText('Erkennungsentscheidung');
  await expect(log.locator('.session-log__event').last()).toContainText('Erkennung: 73.2 ms');
  // More than a thousand events remain reviewable without an unbounded DOM or requiring export.
  for (let batch = 0; batch < 6; batch++) {
    const older = log.getByRole('button', { name: 'Ältere Einträge laden', exact: true });
    await older.evaluate(element => element.scrollIntoView({ block: 'center' }));
    await older.click();
    await expect(log.locator('.session-log__event').first()).toContainText('scan-' + Math.max(1, 1201 - (batch + 1) * 200));
    expect(await log.locator('.session-log__event').count()).toBeLessThanOrEqual(1000);
  }
  await expect(log.getByRole('button', { name: 'Ältere Einträge laden', exact: true })).toBeDisabled();
  await log.getByRole('button', { name: 'Neueste Ereignisse', exact: true }).click();
  await expect(log.locator('.session-log__event')).toHaveCount(200);
  await expect(log.locator('.session-log__event').last()).toContainText('scan-1400');
  for (const viewport of [{ width: 1440, height: 1100 }, { width: 1024, height: 768 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    const tabs = log.getByRole('tablist', { name: 'Einstellungsbereiche' });
    expect(await tabs.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const bounds = (await log.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width);
  }
  await log.screenshot({ path: testInfo.outputPath('log-phone-layout.png') });
});
