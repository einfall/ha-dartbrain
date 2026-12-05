import { expect, type Page } from '@playwright/test';
import { test } from './dartbrain-fixtures';
import { clickBoard, clickT20, submitVisit } from './appHelpers';

async function visibleScore(page: Page) {
  const card = page.locator('[data-player="Ben"]');
  const score = card.getByText('120', { exact: true });
  await expect(score).toBeVisible();
  await expect(card.getByTestId('current-player-hint')).toContainText('Checkout');
  // Playwright's visibility check still passes for a span clipped by its zero-height parent.
  // The actual score host must reserve readable height alongside avatar, meters and checkout.
  await expect.poll(() => score.evaluate(element => element.parentElement!.clientHeight)).toBeGreaterThanOrEqual(24);
  return score;
}

test('keeps remaining points visible with an avatar and checkout hint when playing and observing', async ({ page, context, browser, baseURL }, testInfo) => {
  await page.setViewportSize({ width: 1024, height: 644 });
  await context.addInitScript(() => localStorage.setItem('dartbrain.play.advance', 'off'));
  expect((await page.request.post('/api/dartbrain/profiles', { data: { name: 'Ben', avatarId: '214' } })).ok()).toBe(true);
  await page.goto('/');
  await page.getByRole('button', { name: 'Spielen', exact: true }).click();
  await page.getByRole('group', { name: 'Spieler auswählen' }).getByRole('button', { name: 'Ben', exact: true }).click();
  await page.getByLabel('Startpunktzahl').selectOption('301');
  await page.getByRole('textbox', { name: 'Gewinnsätze', exact: true }).fill('3');
  await page.getByRole('combobox', { name: 'Legs zum Sieg', exact: true }).selectOption('3');
  await page.getByRole('button', { name:/^(?:Spiel erstellen|Start Match)$/ }).click();
  await page.waitForURL('**/match/**');
  for (let n = 0; n < 3; n++) await clickT20(page);
  await submitVisit(page);
  // Single 1 brings the next visit to 120 and therefore displays the two-dart checkout hint.
  await clickBoard(page, 530902, 595106);
  await submitVisit(page);
  const matchId = page.url().split('/match/')[1];
  const observerContext = await browser.newContext({ baseURL });
  try {
    const viewer = await observerContext.newPage();
    await viewer.goto('/spectate/' + matchId);
    await expect(viewer.getByLabel('Zuschauermodus')).toBeVisible();
    for (const [width, height] of [[1024, 644], [1280, 800], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await viewer.setViewportSize({ width, height });
      await visibleScore(page);
      const observedScore = await visibleScore(viewer);
      await observedScore.scrollIntoViewIfNeeded();
      await expect.poll(() => observedScore.evaluate(element => {
        const box = element.getBoundingClientRect();
        let top = box.top, bottom = box.bottom;
        for (let parent = element.parentElement; parent; parent = parent.parentElement) {
          if (getComputedStyle(parent).overflowY !== 'visible') {
            const boundary = parent.getBoundingClientRect();
            top = Math.max(top, boundary.top); bottom = Math.min(bottom, boundary.bottom);
          }
        }
        return bottom - top >= box.height - 1;
      })).toBe(true);
      await viewer.screenshot({ path: testInfo.outputPath(`checkout-score-${width}.png`) });
    }
  } finally { await observerContext.close(); }
});
