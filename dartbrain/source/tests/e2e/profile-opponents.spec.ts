import { expect } from '@playwright/test';
import { clickT20, winLegAt501, selectLocalSetting, fillLocalSetting } from './appHelpers';
import { test } from './dartbrain-fixtures';

test('keeps the current match tab up to date at checkout and removes deleted opponents from the comparison', async ({ page, browser, baseURL }, testInfo) => {
  test.setTimeout(90_000);
  await page.goto('/');
  for (const name of ['Alice', 'Bob']) {
    expect((await page.request.post('/api/dartbrain/profiles', { data: { name, avatarId: null } })).ok()).toBe(true);
  }
  await page.getByRole('button', { name: 'Spielen', exact: true }).click();
  const selection = page.getByRole('group', { name: 'Spieler auswählen' });
  for (const name of ['Alice', 'Bob']) {
    await selection.getByRole('button', { name, exact: true }).click();
  }
  await selectLocalSetting(page, 'Legs zum Sieg', '1');
  await fillLocalSetting(page, 'Gewinnsätze', '1');
  await selectLocalSetting(page, 'Startpunktzahl', '501');
  await page.getByRole('button', { name:/^(?:Spiel erstellen|Start Match)$/ }).click();
  await page.waitForURL('**/match/**');
  const observer = await browser.newContext({ baseURL, viewport: { width: 1180, height: 560 } });
  try {
    const spectator = await observer.newPage();
    await spectator.goto(new URL(page.url()).pathname.replace('/match/', '/spectate/'));
    await spectator.getByRole('button', { name: 'Statistik von Alice' }).click();
    const modal = spectator.getByRole('dialog', { name: 'Spielerstatistik' });
    const currentTab = modal.getByRole('tab', { name: 'Aktuelles Spiel' });
    const overviewTab = modal.getByRole('tab', { name: 'Übersicht' });
    const historyTab = modal.getByRole('tab', { name: 'Matchverlauf' });
    const currentMatch = modal.getByRole('tabpanel', { name: 'Aktuelles Spiel' });
    await expect(currentTab).toHaveAttribute('aria-selected', 'true');
    await expect(currentMatch.getByTestId('live-profile-remaining')).toHaveText('501');
    await expect(currentMatch.getByTestId('live-profile-darts')).toHaveText('0');
    await expect(currentMatch.getByRole('img', { name: 'Treffer-Heatmap mit gemessenen Positionen' })).toBeVisible();
    const distribution = currentMatch.getByRole('img', { name: 'Trefferverteilung nach Zahl' });
    await expect(distribution).toBeVisible();
    await clickT20(page);
    await expect(distribution.locator('polygon title')).toContainText('20: 1');
    await expect(currentMatch.getByText('Keine erfassten Trefferpositionen')).toBeVisible();
    await page.getByRole('button', { name: 'Letzten Dart zurücknehmen' }).click();
    await expect(distribution.locator('polygon title')).toContainText('20: 0');
    await expect(modal.getByLabel('Spielvariante')).toBeHidden();
    const dialogSize = () => modal.evaluate(element => ({ width: element.clientWidth, height: element.clientHeight }));
    const initialSize = await dialogSize();
    expect(initialSize.height).toBeGreaterThan(480);
    await expect(modal).toBeInViewport({ ratio: 1 });
    if (process.env.E2E_CAPTURE_DASHBOARD) await modal.screenshot({ path: testInfo.outputPath('current-match-stats.png') });
    await historyTab.click();
    await expect(modal.getByRole('tabpanel', { name: 'Matchverlauf' })).toContainText('Noch keine gewerteten Aufnahmen für diese Auswahl.');
    await expect(currentMatch).toBeHidden();
    expect(await dialogSize()).toEqual(initialSize);
    await currentTab.click();
    await winLegAt501(page);
    await expect(currentMatch.getByText('Beendetes Spiel')).toBeVisible();
    await expect(currentMatch.getByTestId('live-profile-average')).toHaveText('167,0');
    await expect(distribution.locator('polygon title')).toContainText('20: 7');
    const navigation = modal.getByRole('navigation', { name: 'In dieser Statistik', exact: true });
    await navigation.getByRole('link', { name: 'X01 nach Legs', exact: true }).click();
    await expect(overviewTab).toHaveAttribute('aria-selected', 'true');
    const legsHeading = modal.getByRole('heading', { name: 'X01 nach Legs', exact: true });
    await expect(legsHeading).toBeInViewport({ ratio: 1 });
    await expect.poll(async () => {
      const [headingBox, navigationBox] = await Promise.all([legsHeading.boundingBox(), navigation.boundingBox()]);
      return headingBox!.y - navigationBox!.y - navigationBox!.height;
    }).toBeGreaterThanOrEqual(-1);
    await expect(navigation).toBeInViewport({ ratio: 1 });
    await expect(modal.getByTestId('profile-stat-matches')).toHaveText('1 / 1');
    const comparison = modal.getByRole('row', { name: 'Bob 1 1 0 1:0', exact: true });
    await comparison.scrollIntoViewIfNeeded();
    expect(await modal.locator('.profile-statistics__content').evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    await expect(comparison).toBeInViewport({ ratio: 1 });
    await expect(overviewTab).toBeInViewport({ ratio: 1 });
    await expect(modal.getByRole('button', { name: 'Schließen', exact: true })).toBeInViewport({ ratio: 1 });
    expect(await dialogSize()).toEqual(initialSize);
    if (process.env.E2E_CAPTURE_DASHBOARD) await modal.screenshot({ path: testInfo.outputPath('career-stats-scrolled.png') });
    await modal.getByRole('button', { name: 'Schließen' }).click();
    await spectator.getByRole('button', { name: 'Statistik von Bob' }).click();
    await overviewTab.click();
    await expect(modal.getByRole('row', { name: 'Alice 1 0 1 0:1', exact: true })).toBeVisible();
  } finally {
    await observer.close();
  }
  await page.getByRole('button', { name: 'Exit', exact: true }).click();
  await page.getByRole('button', { name: 'Spielerprofile', exact: true }).click();
  const profiles = page.getByRole('main');
  await profiles.getByRole('button', { name: 'Bob öffnen' }).click();
  await profiles.getByRole('button', { name: 'Profil bearbeiten' }).click();
  await profiles.getByRole('button', { name: 'Profil löschen' }).click();
  await profiles.getByRole('button', { name: 'Endgültig löschen' }).click();
  await profiles.getByRole('button', { name: 'Statistik von Alice' }).click();
  await expect(profiles.getByRole('tab', { name: 'Aktuelles Spiel' })).toHaveCount(0);
  await expect(profiles.getByTestId('profile-stat-matches')).toHaveText('1 / 1');
  await expect(profiles.getByText('Bob')).toHaveCount(0);
  await expect(profiles.getByText('Direktvergleich')).toHaveCount(0);
  await profiles.getByText('Matchverlauf', { exact: true }).click();
  await profiles.getByText('Sätze 1:0', { exact: true }).click();
  await expect(profiles.getByRole('table', { name: 'Legs je Satz' }).getByRole('row', { name: 'Satz Alice Ohne Profil' })).toBeVisible();
});
