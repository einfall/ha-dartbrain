import { expect, type Page } from '@playwright/test';
import { test } from './dartbrain-fixtures';
import { LOCAL_MATCH_PREFERENCES_KEY } from '../../src/client/lib/localMatchPreferences';

const phone = { viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true };
test.use(phone);

async function openSetup(page: Page) {
  await page.getByRole('button', { name: 'Spielen', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Spielen', exact: true })).toBeVisible();
}
async function expectChosenOptions(page: Page) {
  await expect(page.getByLabel('Startpunktzahl')).toHaveValue('501');
  await expect(page.getByRole('combobox', { name: 'Startregel' })).toHaveValue('double');
  await expect(page.getByRole('combobox', { name: 'Abschlussregel' })).toHaveValue('double');
  await expect(page.getByRole('combobox', { name: 'Legs zum Sieg', exact: true })).toHaveValue('3');
  await expect(page.getByRole('textbox', { name: 'Gewinnsätze', exact: true })).toHaveValue('3');
}

test('keeps start visible while scrolling and remembers local options across leaving and a browser restart', async ({ page, context, browser, baseURL }, testInfo) => {
  for (const name of ['Ben', 'Julia', 'Jan', 'Tom', 'Marco', 'Lena', 'Nina', 'Lars', 'Nora', 'Mia']) {
    expect((await page.request.post('/api/dartbrain/profiles', { data: { name, avatarId: null } })).ok()).toBe(true);
  }
  await page.goto('/');
  await openSetup(page);
  const start = page.getByRole('button', { name: 'Spiel erstellen', exact: true });
  const bar = page.getByRole('region', { name: 'Spielstart', exact: true });
  await expect(start).toBeDisabled();
  await expect(start).toBeInViewport({ ratio: 1 });
  expect((await start.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.getByRole('group', { name: 'Spieler auswählen' }).getByRole('button', { name: 'Ben', exact: true }).click();
  await expect(start).toBeEnabled();
  await page.getByLabel('Startpunktzahl').selectOption('501');
  const startRule = page.getByRole('combobox', { name: 'Startregel' });
  const finishRule = page.getByRole('combobox', { name: 'Abschlussregel' });
  for (const control of [startRule, finishRule]) {
    const row = page.locator('.local-match-settings__row').filter({ has: control });
    await expect(row.locator('.local-match-settings__icon[aria-hidden="true"]')).toBeVisible();
    expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await expect(startRule.locator('option')).toHaveText(['Straight In', 'Double In']);
  await expect(finishRule.locator('option')).toHaveText(['Straight Out', 'Double Out']);
  await startRule.selectOption('double');
  await finishRule.selectOption('double');
  await page.getByRole('combobox', { name: 'Legs zum Sieg', exact: true }).selectOption('3');
  await page.getByRole('textbox', { name: 'Gewinnsätze', exact: true }).fill('3');
  await expectChosenOptions(page);
  await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key)!).settings, LOCAL_MATCH_PREFERENCES_KEY))
    .toMatchObject({ mode: 'x01', modeSettings: { startScore: 501, doubleIn: true, doubleOut: true }, legsToWinSet: 3, setsToWinMatch: 3 });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(start).toBeInViewport({ ratio: 1 });
  const lastOption = page.getByTestId('local-match-settings').getByText(/Wer zuerst/);
  await expect.poll(async () => {
    const [option, footer] = await Promise.all([lastOption.boundingBox(), bar.boundingBox()]);
    return !!option && !!footer && option.y + option.height <= footer.y;
  }, { message: 'the last setting scrolls fully above the start bar' }).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('mobile-local-setup.png'), fullPage: false });

  await page.getByRole('button', { name: 'Zurück zur Startseite', exact: true }).click();
  await openSetup(page);
  await expectChosenOptions(page);
  await expect(start).toBeDisabled();
  await page.getByRole('button', { name: 'Zurück zur Startseite', exact: true }).click();
  const saved = await context.storageState();
  // Persisted local storage is the part a new browser instance restores; no server-room state is copied.
  const restarted = await browser.newContext({ ...phone, baseURL, storageState: saved });
  try {
    const next = await restarted.newPage();
    await next.goto('/');
    await openSetup(next);
    await expectChosenOptions(next);
    await expect(next.getByRole('button', { name: 'Spiel erstellen', exact: true })).toBeDisabled();
    await next.getByRole('group', { name: 'Spieler auswählen' }).getByRole('button', { name: 'Ben', exact: true }).click();
    await next.getByRole('button', { name: 'Spiel erstellen', exact: true }).click();
    await next.waitForURL('**/match/**');
    await expect(next.locator('[data-player="Ben"]').getByText('501', { exact: true })).toBeVisible();
  } finally { await restarted.close(); }
});

test('ignores malformed and removed device preferences without breaking a new local game', async ({ page }) => {
  await page.goto('/');
  for (const value of ['{', JSON.stringify({ version: 1, settings: { mode: 'removed', modeSettings: {}, legsToWinSet: 3, setsToWinMatch: 3 } })]) {
    await page.evaluate(([key, raw]) => localStorage.setItem(key, raw), [LOCAL_MATCH_PREFERENCES_KEY, value]);
    await openSetup(page);
    await expect(page.getByLabel('Startpunktzahl')).toHaveValue('301');
    await expect(page.getByRole('combobox', { name: 'Legs zum Sieg', exact: true })).toHaveValue('2');
    await expect(page.getByRole('textbox', { name: 'Gewinnsätze', exact: true })).toHaveValue('3');
    await page.getByRole('button', { name: 'Zurück zur Startseite', exact: true }).click();
  }
  await openSetup(page);
  await page.getByLabel('Spielmodus', { exact: true }).selectOption('count-up');
  await page.getByLabel('Target Score').selectOption('500');
  await page.getByRole('button', { name: 'Zurück zur Startseite', exact: true }).click();
  await openSetup(page);
  await expect(page.getByLabel('Spielmodus', { exact: true })).toHaveValue('count-up');
  await expect(page.getByLabel('Target Score')).toHaveValue('500');
});

test('accepts a custom starting score and keeps it in the local match settings', async ({ page }) => {
  await page.goto('/');
  await openSetup(page);
  const score = page.getByRole('combobox', { name: 'Startpunktzahl' });
  const customOption = { label: 'Eigene Startpunktzahl eingeben' };
  await score.selectOption(customOption);
  const dialog = page.getByRole('dialog', { name: 'Eigene Startpunktzahl' });
  await expect(dialog.getByLabel('Startpunktzahl')).toHaveValue('301');
  await dialog.getByLabel('Startpunktzahl').fill('401');
  await dialog.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(score).toHaveValue('401');
  await page.getByRole('button', { name: 'Zurück zur Startseite', exact: true }).click();
  await openSetup(page);
  await expect(score).toHaveValue('401');
  await score.selectOption(customOption);
  await dialog.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(score).toHaveValue('401');
});

for (const display of [{ width: 393, height: 852, zoom: 150 }, { width: 1440, height: 900, zoom: 100 }]) {
  test('keeps the fixed action and final setting reachable at ' + display.width + 'px and ' + display.zoom + '% app zoom', async ({ page }) => {
    await page.setViewportSize(display);
    await page.goto('/');
    await page.evaluate(zoom => localStorage.setItem('dartbrain_frontend_zoom_v1', String(zoom)), display.zoom);
    await page.reload();
    await openSetup(page);
    const start = page.getByRole('button', { name: 'Spiel erstellen', exact: true });
    await expect(start).toBeInViewport({ ratio: 1 });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(start).toBeInViewport({ ratio: 1 });
    await expect.poll(async () => {
      const option = await page.getByTestId('local-match-settings').getByText(/Wer zuerst/).boundingBox();
      const footer = await page.getByRole('region', { name: 'Spielstart', exact: true }).boundingBox();
      return !!option && !!footer && option.y + option.height <= footer.y;
    }).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}
