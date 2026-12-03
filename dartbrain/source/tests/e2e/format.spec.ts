// How a match is configured before it starts: its format in sets and legs, and its game mode.

import { test, expect, type Locator } from '@playwright/test';
import { clickT20, submitVisit, winLegAt501, setupLocalMatch, prepareLocalProfiles } from './appHelpers';

async function expectMeter(meter: Locator, current: number, target: number) {
  await expect(meter).toHaveAttribute('aria-valuemin', '0');
  await expect(meter).toHaveAttribute('aria-valuenow', String(current));
  await expect(meter).toHaveAttribute('aria-valuemax', String(target));
  await expect(meter.locator('[data-won="true"]')).toHaveCount(current);
  await expect(meter.locator('[data-won="false"]')).toHaveCount(target - current);
}

async function markerRgb(meter: Locator) {
  return meter.locator('[data-won="true"]').first().evaluate(dot => {
    const css = getComputedStyle(dot).backgroundColor;
    const match = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(css);
    if (!match) throw new Error('Expected an opaque marker color, received ' + css);
    return match.slice(1).map(Number);
  });
}

test.describe('Sets and legs', () => {
  test('Best of 5 requires three legs and keeps the final leg and set totals', async ({ page }) => {
    await prepareLocalProfiles(page, ['Alice', 'Bob']);
    await page.getByLabel('Starting Score', { exact: true }).selectOption('501');
    const doubleOut = page.getByRole('checkbox', { name: 'Double Out', exact: true });
    if (!await doubleOut.isChecked()) await doubleOut.click();
    await expect(doubleOut).toBeChecked();
    await page.getByLabel('Leg-Format').selectOption({ label: 'Best of 5 Legs' });
    await page.getByLabel('Gewinnsätze').fill('1');
    await page.getByRole('button', { name: 'Spiel starten', exact: true }).click();
    await page.waitForURL('**/match/**');

    const alice = page.locator('[data-player="Alice"]');
    const bob = page.locator('[data-player="Bob"]');
    const legs = alice.getByRole('meter', { name: 'Gewonnene Legs' });
    const sets = alice.getByRole('meter', { name: 'Gewonnene Sätze' });
    await expectMeter(legs, 0, 3);
    await expectMeter(sets, 0, 1);
    await expect(alice).toHaveAttribute('aria-current', 'true');

    await winLegAt501(page);
    await expectMeter(legs, 1, 3);
    await expectMeter(sets, 0, 1);
    await expect(bob).toHaveAttribute('aria-current', 'true');
    await expect(page.getByText('501', { exact: true })).toHaveCount(2);
    await winLegAt501(page);
    await expectMeter(legs, 2, 3);
    await expect(page.locator('text=Alice wins!')).toHaveCount(0);

    await winLegAt501(page);
    await expect(page.locator('text=Alice wins!')).toBeVisible();
    await expectMeter(legs, 3, 3);
    await expectMeter(sets, 1, 1);
    await expectMeter(bob.getByRole('meter', { name: 'Gewonnene Legs' }), 0, 3);
    await expectMeter(bob.getByRole('meter', { name: 'Gewonnene Sätze' }), 0, 1);
  });

  test('single-leg sets count separately from legs in the open set', async ({ page }) => {
    await prepareLocalProfiles(page, ['Alice', 'Bob']);
    await page.getByLabel('Starting Score', { exact: true }).selectOption('501');
    const doubleOut = page.getByRole('checkbox', { name: 'Double Out', exact: true });
    if (!await doubleOut.isChecked()) await doubleOut.click();
    await expect(doubleOut).toBeChecked();
    await page.getByLabel('Gewinnsätze').fill('2');
    await page.getByLabel('Leg-Format').selectOption('1');
    await page.getByRole('button', { name: 'Spiel starten', exact: true }).click();
    await page.waitForURL('**/match/**');

    const alice = page.locator('[data-player="Alice"]');
    const legs = alice.getByRole('meter', { name: 'Gewonnene Legs' });
    const sets = alice.getByRole('meter', { name: 'Gewonnene Sätze' });
    await expectMeter(legs, 0, 1);
    await expectMeter(sets, 0, 2);
    await winLegAt501(page);
    await expectMeter(legs, 0, 1);
    await expectMeter(sets, 1, 2);
    await expect(page.locator('text=Alice wins!')).toHaveCount(0);

    await winLegAt501(page);
    await expect(page.locator('text=Alice wins!')).toBeVisible();
    await expectMeter(legs, 1, 1);
    await expectMeter(sets, 2, 2);
  });

  test('switches leg presets while keeping the default first-to-three set target', async ({ page }) => {
    await prepareLocalProfiles(page, ['Alice']);
    await page.getByLabel('Game', { exact: true }).selectOption('count-up');
    await page.getByLabel('Target Score').selectOption('100');
    const legFormat = page.getByLabel('Leg-Format');
    const setTarget = page.getByLabel('Gewinnsätze');
    await expect(legFormat.locator('option:checked')).toHaveText('Best of 3 Legs');
    await expect(setTarget).toHaveValue('3');
    await legFormat.selectOption('4');
    for (const [label, target] of [['Best of 5 Legs', '3'], ['Best of 3 Legs', '2'], ['Best of 5 Legs', '3']]) {
      await legFormat.selectOption({ label });
      await expect(legFormat).toHaveValue(target);
      await expect(setTarget).toHaveValue('3');
    }
    await page.getByRole('button', { name: 'Spiel starten' }).click();

    const card = page.locator('[data-player="Alice"]');
    const legs = card.getByRole('meter', { name: 'Gewonnene Legs' });
    const sets = card.getByRole('meter', { name: 'Gewonnene Sätze' });
    for (const [legWins, setWins] of [[1, 0], [2, 0], [0, 1], [1, 1], [2, 1], [0, 2], [1, 2], [2, 2], [3, 3]]) {
      await clickT20(page);
      await clickT20(page);
      await submitVisit(page);
      await expectMeter(legs, legWins, 3);
      await expectMeter(sets, setWins, 3);
      if (setWins < 3) await expect(page.getByText('🎯 Alice wins!')).toHaveCount(0);
    }
    await expect(page.getByText('🎯 Alice wins!')).toBeVisible();
    const [legRed, legGreen, legBlue] = await markerRgb(legs);
    const [setRed, setGreen, setBlue] = await markerRgb(sets);
    // Check the rendered hues without fixing the choice of green or yellow shade.
    expect(Math.min(legRed, legGreen)).toBeGreaterThan(legBlue);
    expect(legRed).toBeGreaterThanOrEqual(legGreen);
    expect(setGreen).toBeGreaterThan(Math.max(setRed, setBlue));
  });
});

test.describe('Game modes', () => {
  test('the lobby offers the modes the server has installed', async ({ page }) => {
    await page.goto('/');
    await page.click('text=Spielen');

    // The selector, its settings block and its contents all come from the server. Modes are offered
    // in id order, which is not the order they were installed in and not where the default sits.
    const selector = page.getByLabel('Game');
    await expect(selector).toHaveValue('x01');
    await expect(selector.locator('option')).toHaveText(['Count-Up', 'Whac-A-Mole', 'x01']);
    await expect(page.getByLabel('Starting Score')).toBeVisible();

    // Switching mode swaps the whole settings block for the one the other mode declares.
    await selector.selectOption('whac-a-mole');
    await expect(page.getByLabel('Moles at once')).toBeVisible();
    await expect(page.getByLabel('Starting Score')).toHaveCount(0);
  });

  test('x01 profile statistics update from live visits without a duplicate statistics panel', async ({ page }) => {
    await setupLocalMatch(page, ['Alice', 'Bob'], 501);
    await expect(page.locator('[data-grid-item="mode-panel"]')).toHaveCount(0);

    const stats = page.getByRole('dialog', { name: 'Spielerstatistik', exact: true });
    const inspect = async (name: string, remaining: string, average: string, darts: string) => {
      await page.getByRole('button', { name: 'Statistik von ' + name, exact: true }).click();
      await expect(stats).toBeVisible();
      await expect(stats.getByTestId('live-profile-remaining')).toHaveText(remaining);
      await expect(stats.getByTestId('live-profile-average')).toHaveText(average);
      await expect(stats.getByTestId('live-profile-darts')).toHaveText(darts);
      await expect(stats.getByRole('img', { name: /Treffer-Heatmap/ })).toBeVisible();
      await stats.getByRole('button', { name: 'Schließen', exact: true }).click();
      await expect(stats).toBeHidden();
    };
    await inspect('Alice', '501', '–', '0');
    await inspect('Bob', '501', '–', '0');
    await clickT20(page); await clickT20(page); await clickT20(page);
    await submitVisit(page);
    await inspect('Alice', '321', '180,0', '3');
    // Bob has not thrown; the modal reports no average rather than an average of zero.
    await inspect('Bob', '501', '–', '0');
  });
});
