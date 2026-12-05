// How a match is configured before it starts: its format in sets and legs, and its game mode.

import { test, expect, type Locator } from '@playwright/test';
import { clickT20, submitVisit, winLegAt501, setupLocalMatch, prepareLocalProfiles, localSetting, openLocalSetting, selectLocalSetting, fillLocalSetting } from './appHelpers';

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
    await selectLocalSetting(page, 'Startpunktzahl', '501');
    await selectLocalSetting(page, 'Abschlussregel', 'Double Out');
    await selectLocalSetting(page, 'Legs zum Sieg', '3');
    await fillLocalSetting(page, 'Gewinnsätze', '1');
    await page.getByRole('button', { name: 'Spiel erstellen', exact: true }).click();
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
    await selectLocalSetting(page, 'Startpunktzahl', '501');
    await selectLocalSetting(page, 'Abschlussregel', 'Double Out');
    await fillLocalSetting(page, 'Gewinnsätze', '2');
    await selectLocalSetting(page, 'Legs zum Sieg', '1');
    await page.getByRole('button', { name: 'Spiel erstellen', exact: true }).click();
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
    await selectLocalSetting(page, 'Spielmodus', 'Count-Up');
    await selectLocalSetting(page, 'Target Score', '100');
    const legFormat = localSetting(page, 'Legs zum Sieg');
    const setTarget = localSetting(page, 'Gewinnsätze');
    await expect(legFormat).toHaveText('2');
    await expect(setTarget).toHaveText('3');
    await selectLocalSetting(page, 'Legs zum Sieg', '4');
    for (const choice of ['3', '2', '3']) {
      await selectLocalSetting(page, 'Legs zum Sieg', choice);
      await expect(setTarget).toHaveText('3');
    }
    await page.getByRole('button', { name: 'Spiel erstellen' }).click();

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
    await expect(localSetting(page, 'Spielmodus')).toHaveText('x01');
    await expect(localSetting(page, 'Startpunktzahl')).toBeVisible();
    const mode = await openLocalSetting(page, 'Spielmodus');
    await expect(mode.getByRole('radio')).toHaveCount(3);
    for (const name of ['Count-Up', 'Whac-A-Mole', 'x01']) {
      await expect(mode.getByRole('radio', { name, exact: true })).toBeVisible();
    }

    // Switching mode swaps the whole settings block for the one the other mode declares.
    await mode.getByRole('radio', { name: 'Whac-A-Mole', exact: true }).check();
    await mode.getByRole('button', { name: 'Übernehmen' }).click();
    await expect(localSetting(page, 'Moles at once')).toBeVisible();
    await expect(localSetting(page, 'Startpunktzahl')).toHaveCount(0);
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
