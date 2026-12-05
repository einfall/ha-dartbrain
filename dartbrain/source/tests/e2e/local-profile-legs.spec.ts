import { expect, type Page } from '@playwright/test';
import { clickD12, clickD20, clickS20, clickT19, clickT20, submitVisit } from './appHelpers';
import { test } from './dartbrain-fixtures';

test.use({ viewport: { width: 1024, height: 768 }, hasTouch: true });

async function winLegAt301(page: Page) {
  // Starter scores 160, opponent passes, starter checks out 141 on D12.
  await clickT20(page); await clickT20(page); await clickD20(page);
  await submitVisit(page);
  await submitVisit(page);
  await clickT20(page); await clickT19(page); await clickD12(page);
  await submitVisit(page);
}

test('shows only the points earned after double-in, including a later bust', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Spielen', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'New player', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Profil anlegen', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Profil anlegen' });
  await form.getByLabel('Profilname').fill('Lisa');
  await form.getByRole('button', { name: 'Speichern' }).click();
  await expect(form).toBeHidden();
  await page.getByRole('button', { name: 'Lisa', exact: true }).click();
  await expect(page.getByLabel('Startpunktzahl')).toHaveValue('301');
  const startRule = page.getByRole('combobox', { name: 'Startregel' });
  const finishRule = page.getByRole('combobox', { name: 'Abschlussregel' });
  await expect(finishRule).toHaveValue('straight');
  await finishRule.selectOption('double');
  await expect(finishRule).toHaveValue('double');
  await startRule.selectOption('double');
  await expect(startRule).toHaveValue('double');
  await page.getByRole('button', { name:/^(?:Spiel erstellen|Start Match)$/ }).click();
  const card = page.locator('[data-player="Lisa"]');
  await clickS20(page);
  await expect(page.getByTestId('visit-total')).toHaveText('0');
  await expect(card.getByText('301', { exact: true })).toBeVisible();
  await clickD20(page);
  await expect(page.getByTestId('visit-total')).toHaveText('40');
  await expect(card.getByText('261', { exact: true })).toBeVisible();
  await clickT20(page);
  await submitVisit(page);
  for (let i = 0; i < 3; i++) await clickT20(page);
  await submitVisit(page);
  await expect(card.getByText('21', { exact: true })).toBeVisible();
  await clickS20(page);
  await expect(card.getByText('Bust!', { exact: true })).toBeVisible();
  await expect(page.getByTestId('visit-total')).toHaveText('0');
  await submitVisit(page);
  await expect(card.getByText('21', { exact: true })).toBeVisible();
});

test('selects profiles on the tablet and plays 301 through a deciding third leg', async ({ page, context }) => {
  test.setTimeout(90_000);
  for (const name of ['Ben', 'Julia']) {
    const response = await page.request.post('/api/dartbrain/profiles', { data: { name, avatarId: null } });
    expect(response.ok()).toBe(true);
  }
  await page.goto('/');
  await page.getByRole('button', { name: 'Spielen', exact: true }).tap();
  await expect(page.getByLabel('Spielmodus', { exact: true })).toHaveValue('x01');
  await expect(page.getByLabel('Startpunktzahl')).toHaveValue('301');
  await expect(page.getByRole('combobox', { name: 'Abschlussregel' })).toHaveValue('straight');
  await expect(page.getByRole('combobox', { name: 'Legs zum Sieg', exact: true })).toHaveValue('2');
  await expect(page.getByRole('textbox', { name: 'Gewinnsätze', exact: true })).toHaveValue('3');
  await page.getByRole('textbox', { name: 'Gewinnsätze', exact: true }).fill('1');
  const start = page.getByRole('button', { name:/^(?:Spiel erstellen|Start Match)$/ });
  await expect(start).toBeDisabled();

  const grid = page.getByRole('group', { name: 'Spieler auswählen' });
  const ben = grid.getByRole('button', { name: 'Ben', exact: true });
  const julia = grid.getByRole('button', { name: 'Julia', exact: true });
  const selected = grid.getByRole('button', { pressed: true });
  await expect(page.getByText('Wurfreihenfolge', { exact: true })).toHaveCount(0);
  await expect.poll(async () => {
    const [selection, format] = await Promise.all([
      grid.boundingBox(), page.getByTestId('local-match-settings').boundingBox(),
    ]);
    return !!selection && !!format && format.y >= selection.y + selection.height;
  }, { message: 'the settings sit below the profiles' }).toBe(true);
  async function expectRoster(...names: string[]) {
    await expect(selected).toHaveCount(names.length);
    for (const [index, name] of names.entries()) {
      await expect(selected.nth(index)).toHaveAccessibleName(name);
    }
  }
  await expect(ben).toHaveAttribute('aria-pressed', 'false');
  await julia.tap();
  await expect(julia).toHaveAttribute('aria-pressed', 'true');
  await ben.tap();
  await expect(ben).toHaveAttribute('aria-pressed', 'true');
  await expectRoster('Julia', 'Ben');
  await julia.tap();
  await expect(julia).toHaveAttribute('aria-pressed', 'false');
  await expectRoster('Ben');
  await julia.tap();
  await expectRoster('Ben', 'Julia');
  const bounds = await julia.boundingBox();
  if (!bounds) throw new Error('Julia’s profile tile is not visible');
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.down();
  const order = page.getByRole('dialog', { name: 'Startposition von Julia' });
  await expect(order).toBeVisible();
  await page.mouse.up();
  await order.getByRole('button', { name: 'Nach vorne' }).tap();
  await expect(order.getByRole('status')).toHaveText('1 von 2');
  await order.getByRole('button', { name: 'Fertig' }).tap();
  await expectRoster('Julia', 'Ben');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await start.tap();
  await page.waitForURL('**/match/**');
  const matchUrl = page.url();

  const card = (name: string) => page.locator('[data-player="' + name + '"]');
  async function expectLegs(name: string, count: number) {
    const progress = card(name).getByRole('meter', { name: 'Gewonnene Legs' });
    await expect(progress).toHaveAttribute('aria-valuenow', String(count));
    await expect(progress).toHaveAttribute('aria-valuemax', '2');
    await expect(progress.locator('[data-won="true"]')).toHaveCount(count);
  }
  async function expectNewLeg(starter: string, juliaWins: number, benWins: number) {
    await expect(page).toHaveURL(matchUrl);
    for (const name of ['Ben', 'Julia']) {
      await expect(card(name).getByText('301', { exact: true })).toBeVisible();
    }
    await expect(card(starter)).toHaveAttribute('aria-current', 'true');
    await expectLegs('Julia', juliaWins);
    await expectLegs('Ben', benWins);
  }
  await expectNewLeg('Julia', 0, 0);
  await winLegAt301(page);
  await expectNewLeg('Ben', 1, 0);
  await winLegAt301(page);
  await expectNewLeg('Julia', 1, 1);
  await winLegAt301(page);

  await expect(page.getByText(/Julia wins!/)).toBeVisible();
  await expectLegs('Julia', 2);
  await expectLegs('Ben', 1);
  await page.getByRole('button', { name: 'Statistik von Julia' }).tap();
  const stats = page.getByRole('dialog', { name: 'Spielerstatistik' });
  await stats.getByRole('tab', {name:'Übersicht',exact:true}).tap();
  await expect(stats.getByTestId('profile-stat-matches')).toHaveText('1 / 1');
  await expect(stats.getByRole('row', { name: /Ben 1 1 0/ })).toBeVisible();
  await stats.getByRole('tab', {name:'Matchverlauf',exact:true}).tap();
  await stats.getByText('Sätze 1:0', { exact: true }).tap();
  await expect(stats.getByText('1 Gewinnsatz · 2 Gewinnlegs je Satz')).toBeVisible();
  const score = stats.getByRole('table', { name: 'Legs je Satz' });
  await expect(score.getByRole('row', { name: 'Satz Julia Ben' })).toBeVisible();
  await expect(score.getByRole('row', { name: 'Satz 1 2 1' })).toBeVisible();
  await stats.getByRole('button', { name: 'Schließen' }).tap();
  await page.getByRole('button', { name: 'Exit', exact: true }).tap();
  await expect(page.getByRole('button', { name: 'Spielen', exact: true })).toBeVisible();
  expect(context.pages()).toEqual([page]);
});
