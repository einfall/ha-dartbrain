import { expect } from '@playwright/test';
import { test } from './dartbrain-fixtures';
import { appPalette } from '../../src/client/layout/palette';
import { openCameraMenu } from './cameraMenuHelpers';
import { clickT20, clickT19, clickD12, setupLocalMatch, skipOnboarding, submitVisit, pairingCode } from './appHelpers';

const styles = [
  ['classic', 'Hell · Klassisch'], ['arena', 'Hell · Arena'], ['studio', 'Hell · Studio'],
  ['nordlicht', 'Hell · Nordlicht'], ['lavendel', 'Hell · Lavendel'], ['wald', 'Hell · Wald'],
] as const;
async function openAppearance(page: import('@playwright/test').Page) {
  await page.getByRole('button', { name: 'Einstellungen', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Einstellungen', exact: true });
  await dialog.getByRole('tab', { name: 'Darstellung', exact: true }).click();
  return dialog;
}

test('starts in Hell Studio and persists every offered light style without changing its preview palette', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', 'light');
  await expect(page.locator('html')).toHaveAttribute('data-light-theme', 'studio');
  for (const [id, label] of styles) {
    const dialog = await openAppearance(page);
    const gallery = dialog.getByRole('group', { name: 'Farbstil', exact: true });
    const colors = await gallery.getByRole('button').evaluateAll(nodes => nodes.map(node => getComputedStyle(node).backgroundColor));
    expect(new Set(colors).size).toBe(7);
    await gallery.getByRole('button', { name: label, exact: true }).click();
    await expect(gallery.getByRole('button', { name: label, exact: true })).toHaveAttribute('aria-pressed', 'true');
    expect(await gallery.getByRole('button').evaluateAll(nodes => nodes.map(node => getComputedStyle(node).backgroundColor))).toEqual(colors);
    await expect(page.locator('html')).toHaveAttribute('data-light-theme', id);
    await dialog.getByRole('button', { name: 'Einstellungen schließen', exact: true }).click();
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', 'light');
    await expect(page.locator('html')).toHaveAttribute('data-light-theme', id);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});

test('preserves explicit dark and classic while a fresh camera independently defaults to Hell Studio', async ({ page, context }) => {
  await context.addInitScript(() => {
    if (!localStorage.getItem('theme-test-seeded')) {
      localStorage.setItem('dartbrain_frontend_color_scheme_v1', 'dark');
      localStorage.setItem('dartbrain_frontend_color_scheme_v1_theme', 'classic');
      localStorage.setItem('theme-test-seeded', '1');
    }
  });
  await skipOnboarding(context);
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-light-theme', 'classic');
  await page.evaluate(() => { localStorage.setItem('dartbrain_frontend_color_scheme_v1_theme', 'lavendel'); });
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-light-theme', 'lavendel');
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--dartbrain-surface').trim())).toBe(appPalette.tokens.dark.surface);
  const camera = await context.newPage();
  await camera.goto('/scorer');
  await expect(camera.locator('html')).toHaveAttribute('data-mantine-color-scheme', 'light');
  await expect(camera.locator('html')).toHaveAttribute('data-light-theme', 'studio');
  await setupLocalMatch(page, ['Ben'], 501);
  const cameraMenu = await openCameraMenu(page);
  await cameraMenu.getByRole('button', { name: 'Gerät verbinden', exact: true }).click();
  await camera.getByPlaceholder('CODE').fill((await pairingCode(page).innerText()).trim());
  await camera.getByRole('button', { name: 'Pair', exact: true }).click();
  await expect(camera.getByTestId('scorer-status')).toHaveText('Scoring for a player');
  await camera.getByRole('button', { name: 'Settings', exact: true }).click();
  await camera.getByLabel('Farbstil', { exact: true }).selectOption('nordlicht');
  await expect(camera.locator('html')).toHaveAttribute('data-light-theme', 'nordlicht');
  await camera.reload();
  await expect(camera.locator('html')).toHaveAttribute('data-light-theme', 'nordlicht');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-light-theme', 'lavendel');
});

for (const [id, label] of styles.slice(3)) test(`shows the board and winner in ${label} with usable tablet actions`, async ({ page }, info) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.addInitScript(() => localStorage.setItem('dartbrain.play.advance', 'off'));
  await page.goto('/');
  const settings = await openAppearance(page);
  await settings.getByRole('button', { name: label, exact: true }).click();
  await settings.getByRole('button', { name: 'Einstellungen schließen', exact: true }).click();
  await setupLocalMatch(page, ['Ben'], 501);
  await expect(page.locator('html')).toHaveAttribute('data-light-theme', id);
  await expect(page.getByTestId('dartboard')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath(`${id}-board.png`) });
  for (let visit = 0; visit < 2; visit++) {
    await clickT20(page); await clickT20(page); await clickT20(page); await submitVisit(page);
  }
  await clickT20(page); await clickT19(page); await clickD12(page);
  const dialog = page.getByRole('dialog', { name: '🏆 Ben ist der Gewinner!', exact: true });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('checkout-round-winner')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Spiel abschließen', exact: true })).toBeInViewport();
  await page.screenshot({ path: info.outputPath(`${id}-winner.png`) });
});
