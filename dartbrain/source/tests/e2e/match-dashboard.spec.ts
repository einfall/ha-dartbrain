import { expect, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MATCH_LAYOUT_STORAGE_KEY, MATCH_LAYOUT_VERSION } from '../../src/client/layout/frontendLayout';
import { test, startTestBroker } from './dartbrain-fixtures';
import { clickD12, clickD20, clickT19, clickT20, setupLocalMatch, submitVisit } from './appHelpers';

test.use({ viewport: { width: 820, height: 1180 }, hasTouch: true });

async function openCurrentGameOnHome(page: Page) {
  const matchId = new URL(page.url()).pathname.split('/').pop()!;
  await page.getByRole('button', { name: 'Startseite', exact: true }).click();
  const game = page.getByTestId('home-game-' + matchId);
  await expect(game).toBeVisible();
  return game;
}

test('combines the board and larger score fields, remembers the selected view and deletes the chosen dart', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1024, height: 1180 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const avatars: { id: string | number; url: string }[] = JSON.parse(readFileSync(new URL('../../src/shared/assets/netflix_avatars.json', import.meta.url), 'utf8'));
  const picture = avatars.find(avatar => String(avatar.id) === '2')!.url;
  await page.route(picture, route => route.fulfill({
    path: fileURLToPath(new URL('../media/board-empty.jpg', import.meta.url)),
    headers: { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' },
  }));
  expect((await page.request.post('/api/dartbrain/profiles', { data: { name: 'Ben', avatarId: '2' } })).ok()).toBe(true);
  await setupLocalMatch(page, ['Ben'], 301);

  await page.getByRole('button', { name: 'Dart 1 eintragen', exact: true }).tap();
  const entry = page.getByRole('dialog', { name: 'Ben · Dart 1', exact: true });
  const point = entry.getByRole('button', { name: '20', exact: true });
  const entryBoard = entry.getByTestId('dartboard');
  await expect(entry.getByRole('tab', { name: 'Alle', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(entryBoard).toBeVisible();
  await expect(point).toBeVisible();
  const identity = entry.locator('.dart-score-dialog__identity');
  const avatar = identity.locator('.profile-avatar');
  await expect(avatar.locator('img')).toHaveAttribute('src', picture);
  const [avatarBox, titleBox] = await Promise.all([
    avatar.boundingBox(), identity.getByText('Ben · Dart 1', { exact: true }).boundingBox(),
  ]);
  expect(avatarBox!.x + avatarBox!.width).toBeLessThan(titleBox!.x);
  const bounds = async (dialog: Locator) => {
    const box = await dialog.boundingBox();
    return box && [box.x, box.y, box.width, box.height].map(Math.round);
  };
  const [boardBox, pointBox] = await Promise.all([entryBoard.boundingBox(), point.boundingBox()]);
  expect(boardBox!.y + boardBox!.height).toBeLessThan(pointBox!.y);
  expect(pointBox!.height).toBeGreaterThanOrEqual(44);
  await expect(entry.getByRole('button', { name: 'Wurf löschen', exact: true })).toBeDisabled();
  await entry.screenshot({ path: testInfo.outputPath('throw-editor-all.png'), animations: 'disabled' });
  const wideBounds = await bounds(entry);

  await entry.getByRole('tab', { name: 'Scheibe', exact: true }).tap();
  await expect(entryBoard).toBeVisible();
  await expect(point).toBeHidden();
  await expect.poll(() => bounds(entry)).toEqual(wideBounds);
  await entry.screenshot({ path: testInfo.outputPath('throw-editor-board.png'), animations: 'disabled' });

  await entry.getByRole('tab', { name: 'Punkte', exact: true }).tap();
  await expect(entryBoard).toBeHidden();
  await expect.poll(() => bounds(entry)).toEqual(wideBounds);
  expect((await point.boundingBox())!.height).toBeGreaterThan(pointBox!.height);
  await entry.screenshot({ path: testInfo.outputPath('throw-editor-points.png'), animations: 'disabled' });
  await point.tap();
  await entry.getByRole('button', { name: '20 Punkte bestätigen', exact: true }).tap();
  await expect(entry).toBeHidden();
  await expect(page.getByTestId('visit-total')).toHaveText('20');
  await page.reload();

  await page.getByRole('button', { name: 'Wurf 1 korrigieren: S20', exact: true }).tap();
  const edit = page.getByRole('dialog', { name: 'Wurf 1 korrigieren', exact: true });
  await expect(edit.getByRole('tab', { name: 'Punkte', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(edit.getByRole('button', { name: 'Wurf löschen', exact: true })).toBeEnabled();
  await edit.getByRole('tab', { name: 'Scheibe', exact: true }).tap();
  const board = edit.getByTestId('dartboard');
  await expect(board).toBeVisible();
  await expect(edit.getByRole('button', { name: '20', exact: true })).toBeHidden();
  const position = (await board.boundingBox())!;
  await board.tap({ position: { x: position.width / 2, y: position.height * 0.274 } });
  await expect(edit).toBeHidden();
  await expect(page.getByTestId('visit-total')).toHaveText('60');

  await page.setViewportSize({ width: 390, height: 680 });
  await page.getByRole('button', { name: 'Wurf 1 korrigieren: T20', exact: true }).tap();
  await expect(edit.getByRole('tab', { name: 'Scheibe', exact: true })).toHaveAttribute('aria-selected', 'true');
  await edit.screenshot({ path: testInfo.outputPath('throw-editor-compact.png'), animations: 'disabled' });
  await expect(edit).toBeInViewport({ ratio: 1 });
  const compactBounds = await bounds(edit);
  await edit.getByRole('tab', { name: 'Alle', exact: true }).tap();
  await expect(board).toBeHidden();
  await expect(edit.getByRole('button', { name: 'Miss', exact: true })).toBeVisible();
  await expect.poll(() => bounds(edit)).toEqual(compactBounds);
  await edit.getByRole('tab', { name: 'Punkte', exact: true }).tap();
  await expect(edit.getByRole('button', { name: 'Miss', exact: true })).toBeVisible();
  await expect.poll(() => bounds(edit)).toEqual(compactBounds);
  await edit.getByRole('button', { name: 'Wurf löschen', exact: true }).tap();
  await expect(edit).toBeHidden();
  await expect(page.getByTestId('visit-total')).toHaveText('0');
});


test('fills any dart slot and edits previous players’ visits without changing the live turn', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('dartbrain.play.advance', 'off'));
  await setupLocalMatch(page, ['Ben', 'Marco'], 301);
  const slots = page.locator('[data-dart-value]');
  const score = (name: string) => page.locator(`[data-player="${name}"]`);
  const darts = page.locator('[data-grid-item="visit"]');
  const selectPoints = async (label: string, value: string, points: number, multiplier = '1×') => {
    const picker = page.getByRole('dialog', { name: label, exact: true });
    await expect(picker).toBeVisible();
    await picker.getByText(multiplier, { exact: true }).tap();
    await picker.getByRole('button', { name: value, exact: true }).tap();
    await picker.getByRole('button', { name: `${points} Punkte bestätigen` }).tap();
    await expect(picker).toBeHidden();
  };
  await darts.getByRole('button', { name: 'Dart 2 eintragen' }).tap();
  await expect(page.getByRole('dialog', { name: 'Ben · Dart 2' }).getByRole('button', { name: 'Miss', exact: true })).toBeVisible();
  await selectPoints('Ben · Dart 2', '20', 60, '3×');
  await expect(slots).toHaveText(['—', 'T20', '—']);
  await darts.getByRole('button', { name: 'Dart 1 eintragen' }).tap();
  await selectPoints('Ben · Dart 1', '20', 40, '2×');
  await clickT19(page);
  await expect(slots).toHaveText(['D20', 'T20', 'T19']);
  await expect(darts.locator('.visit-input__edit-icon')).toHaveCount(0);
  await submitVisit(page);
  await expect(score('Ben')).toContainText('144');

  await clickT20(page);
  await submitVisit(page);
  await expect(score('Marco')).toContainText('241');
  await clickT19(page);
  await expect(slots).toHaveText(['T19', '—', '—']);
  await darts.getByRole('button', { name: 'Zurück', exact: true }).tap();
  await expect(darts.getByText('Marco · Leg 1 · Aufnahme 2')).toBeVisible();
  await darts.getByRole('button', { name: 'Wurf 1 korrigieren: T20', exact: true }).tap();
  await selectPoints('Marco · Dart 1', '20', 40, '2×');
  await expect(score('Marco')).toContainText('261');
  await darts.getByRole('button', { name: 'Zurück', exact: true }).tap();
  await expect(darts.getByText('Ben · Leg 1 · Aufnahme 1')).toBeVisible();
  await expect(darts.getByRole('button', { name: 'Zurück', exact: true })).toBeDisabled();
  await darts.getByRole('button', { name: 'Weiter', exact: true }).tap();
  await expect(darts.getByText('Marco · Leg 1 · Aufnahme 2')).toBeVisible();
  await darts.getByRole('button', { name: 'Weiter', exact: true }).tap();
  await expect(slots).toHaveText(['T19', '—', '—']);
  await expect(score('Ben')).toHaveAttribute('aria-current', 'true');

  await page.getByRole('button', { name: 'Aufnahmeverlauf öffnen' }).tap();
  const history = page.getByRole('dialog', { name: 'Aufnahmeverlauf' });
  const first = history.getByRole('button', { name: 'Aufnahme 1 von Ben öffnen' });
  const second = history.getByRole('button', { name: 'Aufnahme 2 von Marco öffnen' });
  await expect(first.locator('.profile-avatar')).toBeVisible();
  await expect(second).toContainText('D20');
  await first.tap();
  await expect(history).toBeHidden();
  await expect(darts.getByText('Ben · Leg 1 · Aufnahme 1')).toBeVisible();
});

test('paginates five players and switches score pages by swiping or tapping a page dot', async ({ page }, testInfo) => {
  const players = ['Ben', 'Jan', 'Marco', 'Lena', 'Nora'];
  await setupLocalMatch(page, players, 301);
  const scores = page.locator('[data-grid-item="scores"]');
  const cards = scores.locator('[data-score-page]:not([inert]) [data-player]');
  const strip = scores.locator('.match-scores__viewport');
  const first = scores.getByRole('button', { name: 'Seite 1 von 2', exact: true });
  const second = scores.getByRole('button', { name: 'Seite 2 von 2', exact: true });
  await expect(scores.getByLabel('5 Spieler')).toBeVisible();
  await expect(first).toHaveAttribute('aria-current', 'page');
  await expect(cards).toHaveCount(4);
  for (const player of players.slice(0, 4)) {
    await expect(scores.getByRole('button', { name: 'Statistik von ' + player, exact: true })).toBeInViewport({ ratio: 1 });
    const card = cards.filter({ hasText: player });
    await expect(card.getByRole('meter', { name: 'Gewonnene Legs' })).toBeInViewport({ ratio: 1 });
    await expect(card.getByText('301', { exact: true })).toBeInViewport({ ratio: 1 });
  }
  await expect(scores.getByRole('button', { name: 'Statistik von Nora', exact: true })).not.toBeInViewport();
  if (process.env.E2E_CAPTURE_DASHBOARD) await scores.screenshot({ path: testInfo.outputPath('scores-portrait.png') });

  const expectSettledPage = async (index: number) => {
    await expect.poll(() => strip.evaluate((element, page) =>
      Math.abs(element.scrollLeft - element.clientWidth * page), index)).toBeLessThan(2);
    await expect(index === 0 ? first : second).toHaveAttribute('aria-current', 'page');
  };
  await second.tap();
  await expectSettledPage(1);
  await expect(cards).toHaveCount(1);

  const touch = await page.context().newCDPSession(page);
  const swipe = async (direction: -1 | 1) => {
    const b = (await strip.boundingBox())!;
    const start = b.x + b.width * (direction < 0 ? 0.84 : 0.16);
    const y = b.y + b.height * 0.48;
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: start, y }] });
    for (let i = 1; i <= 8; i++) {
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchMove', touchPoints: [{ x: start + direction * b.width * 0.68 * i / 8, y }],
      });
    }
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  await swipe(1);
  await expectSettledPage(0);
  await expect(cards).toHaveCount(4);
  await swipe(-1);
  await expectSettledPage(1);
  await expect(cards).toHaveCount(1);
  await expect(scores.getByRole('button', { name: 'Statistik von Nora', exact: true })).toBeInViewport({ ratio: 1 });
  await touch.detach();

  await scores.getByRole('button', { name: 'Statistik von Nora', exact: true }).click();
  const statistics = page.getByRole('dialog', { name: 'Spielerstatistik' });
  await expect(statistics.getByRole('heading', { name: 'Nora', exact: true })).toBeVisible();
  await statistics.getByRole('button', { name: 'Schließen', exact: true }).click();
  await submitVisit(page);
  await expect(first).toHaveAttribute('aria-current', 'page');
  await expect(cards.first()).toHaveAttribute('data-player', 'Jan');

  await page.setViewportSize({ width: 1180, height: 820 });
  await expect(cards).toHaveCount(3);
  for (const player of players.slice(1, 4)) {
    await expect(scores.getByRole('button', { name: 'Statistik von ' + player, exact: true })).toBeInViewport({ ratio: 1 });
    await expect(cards.filter({ hasText: player }).getByText('301', { exact: true })).toBeInViewport({ ratio: 1 });
  }
  if (process.env.E2E_CAPTURE_DASHBOARD) await scores.screenshot({ path: testInfo.outputPath('scores-landscape.png') });
  await second.click();
  await expectSettledPage(1);
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(0)).toHaveAttribute('data-player', 'Nora');
  await expect(cards.nth(1)).toHaveAttribute('data-player', 'Ben');
});

test('fits the board, scores and darts in the portrait viewport and sorts scores in both orientations', async ({ page }, testInfo) => {
  await page.addInitScript(({ key, version }) => {
    localStorage.setItem(key, JSON.stringify({ version, profiles: { 'match-portrait': { sm: [
      { i: 'board', x: 0, y: 0, w: 6, h: 46 },
      { i: 'visit', x: 0, y: 46, w: 3, h: 19 },
      { i: 'scores', x: 3, y: 46, w: 3, h: 19 },
    ] } } }));
  }, { key: MATCH_LAYOUT_STORAGE_KEY, version: MATCH_LAYOUT_VERSION });
  await setupLocalMatch(page, ['Ben', 'Marco'], 301);
  const board = page.locator('[data-grid-item="board"]');
  const scores = page.locator('[data-grid-item="scores"]');
  const darts = page.locator('[data-grid-item="visit"]');
  const expectPortraitLayout = async (width: number, height: number) => {
    await expect.poll(async () => {
      const [b, s, d] = await Promise.all([board.boundingBox(), scores.boundingBox(), darts.boundingBox()]);
      return !!b && !!s && !!d && b.width > width - 40 && b.y + b.height <= d.y && s.y === d.y
        && Math.abs(s.height - d.height) < 1 && Math.abs(s.width - d.width) < 2
        && Math.abs(s.x + s.width - b.x - b.width) < 2 && d.y + d.height <= height && s.y + s.height <= height;
    }).toBe(true);
    await expect(darts.getByRole('button', { name: 'Weiter' })).toBeInViewport({ ratio: 1 });
    await expect(scores).toBeInViewport({ ratio: 1 });
  };
  await expectPortraitLayout(820, 1180);
  const surface = (await page.getByTestId('dartboard').boundingBox())!;
  expect(surface.width).toBeGreaterThan(500);
  expect(surface.width).toBeLessThan(700);
  expect(surface.width).toBeCloseTo(surface.height, 1);
  await expect(scores.getByLabel('2 Spieler')).toBeVisible();
  await expect(scores.getByRole('group', { name: 'Scores-Seiten' })).toHaveCount(0);
  const firstAvatar = scores.locator('.profile-avatar').first();
  const [avatar, legs, sets] = await Promise.all([
    firstAvatar.boundingBox(),
    scores.getByRole('meter', { name: 'Gewonnene Legs' }).first().boundingBox(),
    scores.getByRole('meter', { name: 'Gewonnene Sätze' }).first().boundingBox(),
  ]);
  expect(avatar!.width).toBeGreaterThan(44);
  expect(legs!.y - (avatar!.y + avatar!.height)).toBeGreaterThanOrEqual(6);
  expect(legs!.y).toBeCloseTo(sets!.y, 0);
  await clickT20(page);
  await submitVisit(page);
  await expect(scores.locator('[data-player]').first()).toHaveAttribute('data-player', 'Marco');
  await scores.getByText('Bestwert', { exact: true }).click();
  await expect(scores.locator('[data-player]').first()).toHaveAttribute('data-player', 'Ben');
  await expect(scores.locator('[data-player="Marco"]')).toHaveAttribute('aria-current', 'true');
  expect((await scores.boundingBox())!.x + (await scores.boundingBox())!.width).toBeLessThan(820);
  if (process.env.E2E_CAPTURE_DASHBOARD) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: testInfo.outputPath('board-portrait.png'), fullPage: true });
  }
  await page.setViewportSize({ width: 768, height: 1024 });
  await expectPortraitLayout(768, 1024);
  await expect(scores.locator('[data-player]').first()).toHaveAttribute('data-player', 'Ben');
  await page.setViewportSize({ width: 1180, height: 820 });
  await expect.poll(async () => {
    const [b, s] = await Promise.all([board.boundingBox(), scores.boundingBox()]);
    return !!b && !!s && b.x > s.x + s.width;
  }).toBe(true);
  await expect(scores.locator('[data-player]').first()).toHaveAttribute('data-player', 'Ben');
  await scores.getByText('Am Zug', { exact: true }).click();
  await expect(scores.locator('[data-player]').first()).toHaveAttribute('data-player', 'Marco');
});

test('gives both portrait panels the height freed by the smaller board with three players', async ({ page }, testInfo) => {
  const board = page.getByTestId('dartboard');
  const scores = page.locator('[data-grid-item="scores"]');
  const darts = page.locator('[data-grid-item="visit"]');
  const measure = async () => {
    const [boardBox, scoresBox, dartsBox] = await Promise.all([board.boundingBox(), scores.boundingBox(), darts.boundingBox()]);
    return { board: boardBox!.height, scores: scoresBox!.height, darts: dartsBox!.height, bottom: scoresBox!.y + scoresBox!.height };
  };
  await setupLocalMatch(page, ['Ben', 'Marco'], 301);
  await expect.poll(async () => (await measure()).board).toBeGreaterThan(500);
  const baseline = await measure();
  const previous = await openCurrentGameOnHome(page);
  await previous.getByRole('button', { name: 'Spiel beenden', exact: true }).click();
  const end = page.getByRole('dialog', { name: 'Spiel beenden?', exact: true });
  await end.getByRole('button', { name: 'Ja, Spiel beenden', exact: true }).click();
  await expect(previous).toHaveCount(0);
  await setupLocalMatch(page, ['Ben', 'Marco', 'Jan'], 301);
  await expect.poll(async () => {
    const crowded = await measure();
    return Math.abs(crowded.board / baseline.board - .95) < .005
      && crowded.scores > baseline.scores && crowded.darts > baseline.darts
      && crowded.bottom <= 1180;
  }).toBe(true);
  await expect(scores.locator('[data-player]').getByText('301', { exact: true })).toHaveCount(3);
  if (process.env.E2E_CAPTURE_DASHBOARD) await page.screenshot({ path: testInfo.outputPath('three-player-portrait.png') });
});

test('opens a full settings page with scrollable content and reachable tabs', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 769, height: 610 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Einstellungen', exact: true }).click();
  const settings = page.getByTestId('dartbrain-settings-page');
  const tabList = settings.getByRole('tablist', { name: 'Einstellungsbereiche' });
  await expect(page).toHaveURL(/\/settings$/);
  await expect(settings.getByRole('switch', { name: /^Nach drei Darts/ })).toBeVisible();
  const initialWidth = (await settings.boundingBox())!.width;

  await tabList.getByRole('tab', { name: 'Home Assistant' }).click();
  await expect(settings.getByLabel('MQTT-Broker-URL')).toBeVisible();
  const save = settings.getByRole('button', { name: 'Speichern & anwenden' });
  await save.scrollIntoViewIfNeeded();
  await expect(save).toBeInViewport({ ratio: 1 });
  expect((await settings.boundingBox())!.width).toBe(initialWidth);

  await tabList.getByRole('tab', { name: 'Darstellung' }).click();
  const cards = settings.getByRole('group', { name: 'Farbstil' }).getByRole('button');
  const colors = await cards.evaluateAll(elements => elements.map(card => getComputedStyle(card).backgroundColor));
  expect(new Set(colors).size).toBe(7);
  const arena = cards.getByText('Hell · Arena');
  await arena.click();
  await expect(cards.filter({ hasText: 'Hell · Arena' })).toHaveAttribute('aria-pressed', 'true');
  expect(await cards.evaluateAll(elements => elements.map(card => getComputedStyle(card).backgroundColor))).toEqual(colors);
  expect((await settings.boundingBox())!.width).toBe(initialWidth);
  if (process.env.E2E_CAPTURE_DASHBOARD) await page.screenshot({ path: testInfo.outputPath('settings-appearance.png') });

  await page.setViewportSize({ width: 390, height: 680 });
  expect(await tabList.evaluate(list => list.scrollWidth === list.clientWidth)).toBe(true);
  expect(await tabList.getByRole('tab').evaluateAll(elements => elements.every(tab => tab.scrollWidth === tab.clientWidth))).toBe(true);
  await tabList.getByRole('tab', { name: 'Treffer-Effekte' }).click();
  await expect(settings.getByText('Ton ist für hinterlegte Sounds automatisch bereit. Lautstärke und Stummschalten werden am Gerät gesteuert.')).toBeVisible();
  await expect(settings.getByRole('slider', { name: /Effektlautstärke/ })).toHaveCount(0);
  await expect(settings.getByRole('switch', { name: /Ton|Stumm/ })).toHaveCount(0);
  if (process.env.E2E_CAPTURE_DASHBOARD) await page.screenshot({ path: testInfo.outputPath('settings-mobile.png') });
});

test('shows numbered darts, themed score summary and advances a full visit after five seconds', async ({ page }, testInfo) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Einstellungen', exact: true }).click();
  await expect(page.getByRole('tab')).toHaveText(['Spiel', 'Kamera', 'Modell', 'Training', 'Treffer-Effekte', 'Home Assistant', 'Darstellung', 'Log', 'Sicherung']);
  await page.getByRole('tab', { name: 'Darstellung' }).click();
  await page.getByRole('button', { name: 'Hell · Studio' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-light-theme', 'studio');
  await page.getByRole('tab', { name: 'Treffer-Effekte' }).click();
  await page.getByRole('radiogroup', { name: 'Effektart', exact: true }).getByText('Spiel', { exact: true }).click();
  await page.getByRole('button', { name: /Regel hinzufügen/ }).click();
  await expect(page.getByLabel('Spielereignis')).toHaveValue('leg_won');
  await page.getByRole('button', { name: 'Zurück', exact: true }).click();

  await setupLocalMatch(page, ['Ben'], 301);
  const header = page.getByRole('banner');
  const boardTitle = page.locator('[data-grid-item="board"] .frontend-grid-box__header');
  const heading = boardTitle.getByRole('heading', { name: '301 — Double Out', exact: true });
  await expect(header.getByText('DartBrain', { exact: true })).toBeVisible();
  await expect(heading).toBeVisible();
  expect((await header.boundingBox())!.height).toBeCloseTo(52, 0);
  await expect(header.getByRole('status', { name: 'Connected', exact: true })).toHaveCount(1);
  await expect(header.getByRole('heading', { name: /301/ })).toHaveCount(0);
  await expect(header.getByRole('button', { name: 'Spiel beenden', exact: true })).toHaveCount(0);
  await expect(page.locator('[data-grid-item="overview"]')).toHaveCount(0);
  const scoresTitle = page.locator('[data-grid-item="scores"] .frontend-grid-box__header');
  const boardLabel = await boardTitle.getByText('Board', { exact: true }).boundingBox();
  const boardHeading = await heading.boundingBox();
  expect(boardHeading!.y).toBeGreaterThanOrEqual(boardLabel!.y + boardLabel!.height);
  expect(boardHeading!.y + boardHeading!.height).toBeLessThanOrEqual((await boardTitle.boundingBox())!.y + (await boardTitle.boundingBox())!.height);
  expect((await boardTitle.boundingBox())!.height).toBeGreaterThanOrEqual((await scoresTitle.boundingBox())!.height);
  const soloCard = page.locator('[data-grid-item="scores"] [data-player="Ben"]');
  await expect(soloCard.getByText('301', { exact: true })).toHaveCSS('font-weight', '800');
  await expect(soloCard.locator('.profile-avatar')).toHaveCSS('width', '64px');
  await expect(soloCard.getByText('Ben', { exact: true })).toHaveCSS('font-weight', '700');
  const legs = soloCard.getByRole('meter', { name: 'Gewonnene Legs' });
  await expect(legs).toHaveCSS('font-size', '15px');
  await expect(legs.locator('.leg-progress__dot').first()).toHaveCSS('width', '13px');
  const [avatarBounds, legsBounds] = await Promise.all([soloCard.locator('.profile-avatar').boundingBox(), legs.boundingBox()]);
  expect(legsBounds!.y - (avatarBounds!.y + avatarBounds!.height)).toBeGreaterThanOrEqual(10);
  await expect(page.getByText('Keine Kamera verbunden', { exact: true })).toBeVisible();
  await expect(boardTitle.getByRole('button', { name: 'Kameras', exact: true })).toBeVisible();
  await expect(page.getByText('Statistics', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/^(throwing|waiting)$/)).toHaveCount(0);
  await expect(page.locator('.visit-input__slot-number')).toHaveText(['Dart 1', 'Dart 2', 'Dart 3']);
  await clickT20(page); await clickT20(page); await clickT20(page);
  await expect(page.locator('[data-dart-value]').first()).toHaveCSS('font-weight', '800');
  await expect(page.getByTestId('visit-total')).toHaveText('180');
  await expect(page.getByRole('button', { name: 'Weiter' })).toHaveAttribute('data-countdown', 'true');
  if (process.env.E2E_CAPTURE_DASHBOARD) await page.screenshot({ path: testInfo.outputPath('match-portrait.png') });
  await expect(page.getByTestId('visit-total')).toHaveText('0', { timeout: 8000 });
  await expect(page.locator('[data-player="Ben"]').getByText('121', { exact: true })).toBeVisible();

  await page.setViewportSize({ width: 360, height: 800 });
  await expect.poll(() => heading.evaluate(element => element.firstElementChild!.getBoundingClientRect().width <= element.clientWidth + 1)).toBe(true);
  expect((await header.boundingBox())!.height).toBeCloseTo(52, 0);
  expect(await header.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await expect(header.getByText('DartBrain', { exact: true })).toBeVisible();
  if (process.env.E2E_CAPTURE_DASHBOARD) await header.screenshot({ path: testInfo.outputPath('match-header-mobile.png') });
  let game = await openCurrentGameOnHome(page);
  await game.getByRole('button', { name: 'Spiel beenden', exact: true }).click();
  const confirm = page.getByRole('dialog', { name: 'Spiel beenden?', exact: true });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Abbrechen', exact: true }).click();
  await expect(confirm).toBeHidden();
  await expect(game.getByRole('button', { name: 'Spiel fortsetzen', exact: true })).toBeEnabled();
  await game.getByRole('button', { name: 'Spiel fortsetzen', exact: true }).click();
  await expect(heading).toBeVisible();
  await expect(page.locator('[data-player="Ben"]').getByText('121', { exact: true })).toBeVisible();
  game = await openCurrentGameOnHome(page);
  await game.getByRole('button', { name: 'Spiel beenden', exact: true }).click();
  await confirm.getByRole('button', { name: 'Ja, Spiel beenden', exact: true }).click();
  await expect(game).toHaveCount(0);
  await expect(heading).toHaveCount(0);
});

test('publishes the chosen Home Assistant events, discovery and running state', async ({ page }) => {
  const broker = await startTestBroker();
  try {
    await page.goto('/');
    await page.getByRole('button', { name: 'Einstellungen', exact: true }).click();
    await page.getByRole('tab', { name: 'Home Assistant' }).click();
    await page.getByLabel('MQTT-Broker-URL').fill(`mqtt://127.0.0.1:${broker.port}`);
    await page.getByLabel('Benutzername', { exact: true }).fill('board');
    await page.getByLabel('Passwort', { exact: true }).fill('test-only');
    await page.getByLabel('Basis-Topic').fill('haus/dart');
    for (const name of ['MQTT aktivieren', 'Neues Match', 'Leg gewonnen', 'Satz gewonnen', 'Match gewonnen', 'Spielerwechsel', 'Laufender Spielstand', 'Home Assistant Discovery']) {
      await page.getByRole('switch', { name: new RegExp(`^${name}`) }).check();
    }
    await page.getByRole('button', { name: 'Speichern & anwenden' }).click();
    await expect(page.getByText('MQTT-Einstellungen gespeichert.')).toBeVisible();
    await expect.poll(() => broker.messages.some(message => /^homeassistant\/event\/.+\/config$/.test(message.topic))).toBe(true);
    await page.getByRole('button', { name: 'Zurück', exact: true }).click();

    await setupLocalMatch(page, ['Ben', 'Julia'], 301);
    await clickT20(page); await clickT20(page); await clickD20(page); await submitVisit(page);
    await submitVisit(page);
    await clickT20(page); await clickT19(page); await clickD12(page); await submitVisit(page);

    const payload = (message: typeof broker.messages[number]) => JSON.parse(message.payload.toString());
    await expect.poll(() => broker.messages.filter(message => message.topic === 'haus/dart/events').map(message => payload(message).event_type))
      .toEqual(expect.arrayContaining(['new_match', 'dart_hit', 'visit_finalized', 'player_changed', 'leg_won', 'set_won', 'match_won']));
    expect(broker.messages.some(message => message.topic === 'haus/dart/state' && payload(message).status === 'finished')).toBe(true);
    expect(broker.messages.some(message => message.topic === 'dartbrain/wurf')).toBe(true);
  } finally { await broker.close(); }
});
