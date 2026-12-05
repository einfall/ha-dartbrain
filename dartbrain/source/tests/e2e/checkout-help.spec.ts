import { expect } from '@playwright/test';
import { clickD12, clickS20, clickT19, clickT20, setupLocalMatch, submitVisit } from './appHelpers';
import { test } from './dartbrain-fixtures';

test.use({ viewport: { width: 1024, height: 768 }, hasTouch: true });

test('shows a reachable finish on the current player card and updates it after a correction', async ({ page }) => {
  await setupLocalMatch(page, ['Ben'], 301);
  const card = page.locator('[data-player="Ben"]');
  const hint = card.getByTestId('current-player-hint');
  await expect(hint).toHaveCount(0);
  for (let i = 0; i < 3; i++) await clickT20(page);
  await submitVisit(page);

  // 121 left with a fresh visit; T19 and D12 leave 40 with one dart in hand.
  await expect(hint).toBeVisible();
  await clickT19(page);
  await clickD12(page);
  await expect(hint).toHaveText('Checkout · D20');
  await submitVisit(page);
  await clickS20(page);
  await expect(hint).toHaveText('Checkout · D10');

  await page.getByRole('button', { name: /^Wurf 1 korrigieren:/ }).tap();
  const correction = page.getByRole('dialog', { name: 'Wurf 1 korrigieren' });
  await correction.getByRole('tab', { name: 'Scheibe', exact: true }).tap();
  const board = correction.getByTestId('dartboard');
  const bounds = await board.boundingBox();
  if (!bounds) throw new Error('Correction board is not visible');
  await board.tap({ position: { x: bounds.width / 2, y: bounds.height * 0.134 } });
  await expect(card.getByText('Checkout!', { exact: true })).toBeVisible();
  await expect(hint).toHaveCount(0);
});
