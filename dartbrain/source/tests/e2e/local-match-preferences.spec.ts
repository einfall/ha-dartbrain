import { localSetting, openLocalSetting, selectLocalSetting, fillLocalSetting } from './appHelpers';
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
  await expect(localSetting(page, 'Startpunktzahl')).toHaveText('501');
  await expect(localSetting(page, 'Startregel')).toHaveText('Double In');
  await expect(localSetting(page, 'Abschlussregel')).toHaveText('Double Out');
  await expect(localSetting(page, 'Legs zum Sieg')).toHaveText('3');
  await expect(localSetting(page, 'Gewinnsätze')).toHaveText('3');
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
  await selectLocalSetting(page, 'Startpunktzahl', '501');
  for (const name of ['Startregel', 'Abschlussregel']) {
    const control = localSetting(page, name);
    const row = page.locator('.local-match-settings__row').filter({ has: page.getByRole('button', { name, exact: true }) });
    await expect(row.locator('.local-match-settings__icon[aria-hidden="true"]')).toBeVisible();
    expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await selectLocalSetting(page, 'Startregel', 'Double In');
  await selectLocalSetting(page, 'Abschlussregel', 'Double Out');
  await selectLocalSetting(page, 'Legs zum Sieg', '3');
  await fillLocalSetting(page, 'Gewinnsätze', '3');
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
    await expect(localSetting(page, 'Startpunktzahl')).toHaveText('301');
    await expect(localSetting(page, 'Legs zum Sieg')).toHaveText('2');
    await expect(localSetting(page, 'Gewinnsätze')).toHaveText('3');
    await page.getByRole('button', { name: 'Zurück zur Startseite', exact: true }).click();
  }
  await openSetup(page);
  await selectLocalSetting(page, 'Spielmodus', 'Count-Up');
  await selectLocalSetting(page, 'Target Score', '500');
  await page.getByRole('button', { name: 'Zurück zur Startseite', exact: true }).click();
  await openSetup(page);
  await expect(localSetting(page, 'Spielmodus')).toHaveText('Count-Up');
  await expect(localSetting(page, 'Target Score')).toHaveText('500');
});

test('edits the starting score in a centered dialog and keeps it in the local match settings', async ({ page }, testInfo) => {
  await page.goto('/');
  await openSetup(page);
  const score = localSetting(page, 'Startpunktzahl');
  await expect(score).toHaveText('301');
  await expect(score).toHaveAttribute('aria-haspopup', 'dialog');
  const dialog = await openLocalSetting(page, 'Startpunktzahl');
  const option = (name: string) => dialog.getByRole('radio', { name, exact: true });
  for (const choice of ['301', '501', '701', 'Eigene Startpunktzahl eingeben']) {
    await expect(option(choice)).toBeVisible();
  }
  await expect(option('301')).toBeChecked();
  await expect.poll(async () => {
    const box = (await dialog.boundingBox())!;
    return Math.max(Math.abs(box.x + box.width / 2 - 393 / 2), Math.abs(box.y + box.height / 2 - 852 / 2));
  }).toBeLessThan(3);
  await page.screenshot({ path: testInfo.outputPath('starting-score-popup.png') });
  await option('Eigene Startpunktzahl eingeben').check();
  await expect(dialog.getByRole('textbox', { name: 'Startpunktzahl' })).toHaveValue('301');
  await dialog.getByRole('textbox', { name: 'Startpunktzahl' }).fill('401');
  await dialog.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(score).toHaveText('401');
  await page.getByRole('button', { name: 'Zurück zur Startseite', exact: true }).click();
  await openSetup(page);
  await expect(score).toHaveText('401');
  await openLocalSetting(page, 'Startpunktzahl');
  await option('501').check();
  await dialog.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(score).toHaveText('401');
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
    const legs = await openLocalSetting(page, 'Legs zum Sieg');
    await expect(legs.getByRole('radio', { name: '2', exact: true })).toBeChecked();
    await expect(legs.getByRole('button', { name: 'Übernehmen' })).toBeInViewport({ ratio: 1 });
    await legs.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(legs).toBeHidden();
  });
}
