import { openCameraMenu } from './cameraMenuHelpers';
import { createOnlineLobby } from './onlineLobbyHelpers';
// UI capabilities introduced by the responsive-layout branch. These tests exercise our menu,
// persistence and layout-editor integration without asserting Mantine markup or canonical RGL
// coordinates.

import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import {
  APP_ZOOM_STORAGE_KEYS,
  MAX_APP_ZOOM,
  MIN_APP_ZOOM,
} from '../../src/client/layout/appZoom';
import { APP_COLOR_SCHEME_STORAGE_KEYS } from '../../src/client/layout/appColorScheme';
import { STRAIGHTEN_VIDEO_KEY } from '../../src/client/lib/mediaStorage';
import {
  LIVE_MATCH_LAYOUTS,
  MATCH_LAYOUT_STORAGE_KEY,
  SUMMARY_MATCH_LAYOUTS,
  type FrontendBreakpoint,
  type MatchLayoutProfile,
} from '../../src/client/layout/frontendLayout';
import {
  clickD12,
  prepareLocalProfiles,
  clickT19,
  clickT20,
  pairingCode,
  setSwitch,
  setupLocalMatch,
  skipOnboarding,
  submitVisit,
  selectLocalSetting,
} from './appHelpers';

const UI_STORAGE_KEYS = [
  APP_ZOOM_STORAGE_KEYS.frontend,
  APP_ZOOM_STORAGE_KEYS.scorer,
  APP_COLOR_SCHEME_STORAGE_KEYS.frontend,
  APP_COLOR_SCHEME_STORAGE_KEYS.scorer,
  MATCH_LAYOUT_STORAGE_KEY,
  STRAIGHTEN_VIDEO_KEY,
];

interface StoredGridItem {
  i: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

type StoredProfile = Partial<Record<FrontendBreakpoint, StoredGridItem[]>>;

async function clearUiPreferences(page: Page): Promise<void> {
  await page.addInitScript(({ keys, marker }: { keys: string[]; marker: string }) => {
    try {
      if (sessionStorage.getItem(marker)) return;
      for (const key of keys) localStorage.removeItem(key);
      sessionStorage.setItem(marker, '1');
    } catch {
      // about:blank has no storage; the script runs again on the app origin.
    }
  }, { keys: UI_STORAGE_KEYS, marker: 'dartbrain_e2e_ui_preferences_cleared' });
}

async function storedValue(page: Page, key: string): Promise<string | null> {
  return page.evaluate((storageKey) => localStorage.getItem(storageKey), key);
}

async function expectAppliedZoom(
  page: Page,
  target: 'frontend' | 'scorer',
  value: number,
): Promise<void> {
  const variable = `--dartbrain-${target}-zoom`;
  await expect.poll(() => page.evaluate((name) => (
    document.documentElement.style.getPropertyValue(name)
  ), variable)).toBe(`${value}%`);
  expect(await storedValue(page, APP_ZOOM_STORAGE_KEYS[target])).toBe(String(value));
}

/**
 * Where a floating element comes to rest, not where it is passing through.
 *
 * A dropdown repositions asynchronously, and the two halves of that do not land together: its width
 * reflows to the new viewport while its offset is still the old one, so for a frame it measures as
 * a narrow box sitting off the right edge. Polled for that reason, and the failure reports the box
 * it settled on, because "expected <= 361, received 1084" says nothing about which half was wrong.
 */
async function expectInsideViewport(page: Page, element: Locator): Promise<void> {
  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();

  await expect.poll(async () => {
    const box = await element.boundingBox();
    if (!box) return 'no bounding box';
    const inside = box.x >= 0 && box.y >= 0
      && box.x + box.width <= viewport!.width + 1
      && box.y + box.height <= viewport!.height + 1;
    return inside ? 'inside' : [
      `${Math.round(box.x)},${Math.round(box.y)}`,
      `${Math.round(box.width)}x${Math.round(box.height)}`,
      `outside ${viewport!.width}x${viewport!.height}`,
    ].join(' ');
  }).toBe('inside');
}

/** Dismiss whatever is floating above the page, so the next resize has nothing to reposition. */
async function closeOverlays(page: Page): Promise<void> {
  const dialog = page.getByRole('dialog');
  const menu = page.getByRole('menu');
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (!await dialog.first().isVisible().catch(() => false)
      && !await menu.first().isVisible().catch(() => false)) return;
    await page.keyboard.press('Escape');
  }
  await expect(dialog.first()).toBeHidden();
  await expect(menu.first()).toBeHidden();
}

async function expectGridItemsDoNotOverlap(page: Page): Promise<void> {
  const boxes = await page.locator('[data-grid-item]').evaluateAll((items) => items.map((item) => {
    const rect = item.getBoundingClientRect();
    return {
      id: item.getAttribute('data-grid-item'),
      left: rect.left,
      right: rect.right,
      top: rect.top,
      bottom: rect.bottom,
    };
  }));

  for (const [index, box] of boxes.entries()) {
    for (const other of boxes.slice(index + 1)) {
      const separated = box.right <= other.left + 1
        || other.right <= box.left + 1
        || box.bottom <= other.top + 1
        || other.bottom <= box.top + 1;
      expect(separated, `${box.id} overlaps ${other.id}`).toBe(true);
    }
  }
}

async function gridItemHeight(page: Page, id: string): Promise<number> {
  const box = await page.locator(`[data-grid-item="${id}"]`).boundingBox();
  if (!box) throw new Error(`grid item ${id} has no bounding box`);
  return box.height;
}

async function scrollableAncestor(element: Locator): Promise<{ clientHeight: number; scrollHeight: number } | null> {
  return element.evaluate((node) => {
    let parent = node.parentElement;
    while (parent) {
      const style = getComputedStyle(parent);
      if (parent.scrollHeight > parent.clientHeight + 1 && /(auto|scroll)/.test(style.overflowY)) {
        return { clientHeight: parent.clientHeight, scrollHeight: parent.scrollHeight };
      }
      parent = parent.parentElement;
    }
    return null;
  });
}

async function openFrontendSettings(page: Page): Promise<Locator> {
  if (new URL(page.url()).pathname !== '/settings') {
    await page.getByRole('button', { name: 'Settings', exact: true })
      .or(page.getByRole('button', { name: 'Einstellungen', exact: true })).first().click();
  }
  const settings = page.getByTestId('dartbrain-settings-page');
  await settings.getByRole('tab', { name: 'Darstellung', exact: true }).click();
  return settings;
}

async function closeFrontendSettings(settings: Locator): Promise<void> {
  await settings.getByRole('button', { name: 'Zurück', exact: true }).click();
  await expect(settings).toBeHidden();
}

/** Let the controlled Mantine input settle through its breakpoint-local editor rerender. */
async function setOptionalCard(menu: Locator, label: string, enabled: boolean): Promise<void> {
  const control = menu.getByRole('switch', { name: label });
  if (await control.isChecked() === enabled) return;
  await control.click();
  if (enabled) await expect(control).toBeChecked();
  else await expect(control).not.toBeChecked();
}

/** Start another mode while keeping this browser's saved layout preferences. */
async function startLocalMode(page: Page, mode: 'count-up' | 'x01'): Promise<void> {
  if (new URL(page.url()).pathname.startsWith('/match/')) {
    const id = new URL(page.url()).pathname.split('/').pop()!;
    await page.getByRole('button', { name: 'Startseite', exact: true }).click();
    const game = page.getByTestId('home-game-' + id);
    await game.getByRole('button', { name: 'Spiel beenden', exact: true }).click();
    await page.getByRole('dialog', { name: 'Spiel beenden?', exact: true })
      .getByRole('button', { name: 'Ja, Spiel beenden', exact: true }).click();
    await expect(game).toHaveCount(0);
  }
  await prepareLocalProfiles(page, ['Alice']);
  await selectLocalSetting(page, 'Spielmodus', mode === 'count-up' ? 'Count-Up' : 'x01');
  await page.getByRole('button', { name: 'Spiel erstellen', exact: true }).click();
  await page.waitForURL('**/match/**');
  await expect(page.locator('[data-grid-item="visit"]')).toBeVisible();
}

async function setEditMode(page: Page, editing: boolean): Promise<void> {
  const menu = await openFrontendSettings(page);
  await setSwitch(menu.getByRole('switch', { name: 'Edit Match Layout' }), editing);
  await closeFrontendSettings(menu);
}

async function setCardTitleBar(page: Page, id: string, visible: boolean): Promise<void> {
  const control = page.locator(`[data-grid-item="${id}"]`)
    .getByRole('switch', { name: 'Show title bar' });
  if (await control.isChecked() === visible) return;
  await control.click({ force: true });
  if (visible) await expect(control).toBeChecked();
  else await expect(control).not.toBeChecked();
}

async function requestPairingCode(page: Page): Promise<string> {
  const cameraMenu = await openCameraMenu(page);
  await cameraMenu.getByRole('button', { name: 'Gerät verbinden', exact: true }).click();
  const code = pairingCode(page);
  await expect(code).toBeVisible();
  return (await code.textContent() ?? '').trim();
}

async function openPairedScorer(browser: Browser, code: string) {
  const context = await browser.newContext({ viewport: { width: 360, height: 320 } });
  await skipOnboarding(context);
  const page = await context.newPage();
  await clearUiPreferences(page);
  await page.goto('/scorer');
  await page.getByPlaceholder('CODE').fill(code);
  await page.getByRole('button', { name: 'Pair' }).click();
  await expect(page.getByTestId('scorer-status')).toHaveText('Ready — no match running');
  return { context, page };
}

/** The attribute Mantine writes on the document, and what every themed rule keys off. */
async function expectColorScheme(page: Page, scheme: 'light' | 'dark'): Promise<void> {
  await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', scheme);
}

async function openScorerSettings(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Settings' }).click();
  const menu = page.getByRole('menu', { name: 'Settings' });
  await expect(menu).toBeVisible();
  return menu;
}

async function storedProfile(page: Page, profile: MatchLayoutProfile): Promise<StoredProfile | null> {
  return page.evaluate(({ key, wantedProfile }) => {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw)?.profiles?.[wantedProfile] ?? null;
  }, { key: MATCH_LAYOUT_STORAGE_KEY, wantedProfile: profile });
}

async function storedInactiveProfile(page: Page, profile: MatchLayoutProfile): Promise<StoredProfile | null> {
  return page.evaluate(({ key, wantedProfile }) => {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw)?.inactive?.[wantedProfile] ?? null;
  }, { key: MATCH_LAYOUT_STORAGE_KEY, wantedProfile: profile });
}

async function storedItem(
  page: Page,
  profile: MatchLayoutProfile,
  breakpoint: FrontendBreakpoint,
  id: string,
): Promise<StoredGridItem | undefined> {
  return (await storedProfile(page, profile))?.[breakpoint]?.find((item) => item.i === id);
}

async function storedInactiveItem(
  page: Page,
  profile: MatchLayoutProfile,
  breakpoint: FrontendBreakpoint,
  id: string,
): Promise<StoredGridItem | undefined> {
  return (await storedInactiveProfile(page, profile))?.[breakpoint]?.find((item) => item.i === id);
}

async function resizeGridItemUp(page: Page, id: string, pixels: number): Promise<void> {
  const item = page.locator(`[data-grid-item="${id}"]`);
  await item.scrollIntoViewIfNeeded();
  const handle = item.locator('.react-resizable-handle-se');
  await expect(handle).toBeVisible();
  const box = await handle.boundingBox();
  if (!box) throw new Error(`resize handle for ${id} has no bounding box`);

  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - pixels, { steps: 6 });
  await page.mouse.up();
}

async function dragGridItem(page: Page, id: string, deltaX: number, deltaY: number): Promise<void> {
  const item = page.locator(`[data-grid-item="${id}"]`);
  await item.scrollIntoViewIfNeeded();
  const handle = item.getByLabel('Drag box', { exact: true });
  await expect(handle).toBeVisible();
  const box = await handle.boundingBox();
  if (!box) throw new Error(`drag handle for ${id} has no bounding box`);

  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + deltaX, y + deltaY, { steps: 10 });
  await page.mouse.up();
}

async function finishSinglePlayerMatch(page: Page): Promise<void> {
  await clickT20(page); await clickT20(page); await clickT20(page);
  await submitVisit(page);
  await clickT20(page); await clickT20(page); await clickT20(page);
  await submitVisit(page);
  await clickT20(page); await clickT19(page); await clickD12(page);
  await submitVisit(page);
  await expect(page.getByText('Alice wins!', { exact: false })).toBeVisible();
}

test.describe('responsive UI branch features', () => {
  test('visit card fills roomy heights and keeps both ends reachable when short', async ({ page }) => {
    await clearUiPreferences(page);
    await page.setViewportSize({ width: 1360, height: 1200 });
    await setupLocalMatch(page, ['Alice'], 501);

    const visit = page.locator('[data-grid-item="visit"]');
    const body = visit.locator('.frontend-grid-box__body');
    const content = visit.locator('[data-grid-box-content]');
    const slots = visit.locator('[data-visit-slot]').first();
    const footer = visit.getByTestId('visit-footer');
    await setEditMode(page, true);
    await resizeGridItemUp(page, 'visit', -300);

    await expect.poll(() => body.evaluate((element) => element.scrollHeight <= element.clientHeight))
      .toBe(true);
    const roomy = {
      content: (await content.boundingBox())!,
      slots: (await slots.boundingBox())!,
      footer: (await footer.boundingBox())!,
    };
    expect(Math.abs(roomy.slots.y - roomy.content.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(
      roomy.footer.y + roomy.footer.height - roomy.content.y - roomy.content.height,
    )).toBeLessThanOrEqual(1);

    await setEditMode(page, true);
    await resizeGridItemUp(page, 'visit', 800);
    await expect.poll(() => body.evaluate((element) => element.scrollHeight > element.clientHeight))
      .toBe(true);

    await body.evaluate((element) => { element.scrollTop = 0; });
    const shortBody = (await body.boundingBox())!;
    const shortSlots = (await slots.boundingBox())!;
    expect(shortSlots.y).toBeGreaterThanOrEqual(shortBody.y);
    expect(shortSlots.y + shortSlots.height).toBeLessThanOrEqual(shortBody.y + shortBody.height + 1);

    // A minimum-height card need not fit the entire summary and action stack at once.
    // Its meaningful controls must each scroll fully into view.
    for (const control of [visit.getByTestId('visit-total'), visit.getByRole('button', { name: 'Weiter', exact: true })]) {
      await control.scrollIntoViewIfNeeded();
      await expect.poll(async () => {
        const visible = (await body.boundingBox())!;
        const box = (await control.boundingBox())!;
        return box.y >= visible.y && box.y + box.height <= visible.y + visible.height + 1;
      }).toBe(true);
    }
  });

  test('document grids remeasure growing and shrinking lobby content at the active breakpoint', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 900 });
    await createOnlineLobby(page);
    await expect(page.locator('[data-grid-item="players"]')).toBeVisible();

    const emptyHeight = await gridItemHeight(page, 'players');

    for (const name of ['Alice', 'Bob', 'Carol', 'Dave']) {
      await page.getByRole('textbox', { name: 'New player', exact: true }).fill(name);
      await page.getByRole('button', { name: 'Add', exact: true }).click();
      await expect(page.getByText(name, { exact: true })).toBeVisible();
    }

    await expect.poll(() => gridItemHeight(page, 'players'))
      .toBeGreaterThan(emptyHeight);
    const grownHeight = await gridItemHeight(page, 'players');
    await expectGridItemsDoNotOverlap(page);

    const players = page.locator('[data-grid-item="players"]');
    const playerCard = players.locator('.frontend-grid-box');
    const [itemBox, cardBox] = await Promise.all([players.boundingBox(), playerCard.boundingBox()]);
    expect(itemBox).not.toBeNull();
    expect(cardBox).not.toBeNull();
    expect(cardBox!.y + cardBox!.height).toBeLessThanOrEqual(itemBox!.y + itemBox!.height + 1);

    for (let remaining = 3; remaining >= 1; remaining -= 1) {
      await page.getByTitle('Remove player').first().click();
      await expect(page.getByTitle('Remove player')).toHaveCount(remaining);
    }

    await expect.poll(() => gridItemHeight(page, 'players'))
      .toBeLessThan(grownHeight);
    await expectGridItemsDoNotOverlap(page);
  });

  test('global menus remain usable on narrow screens and frontend zoom persists within its bounds', async ({ page }) => {
    await clearUiPreferences(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await prepareLocalProfiles(page, ['Alice']);

    const status = page.getByRole('status', { name: 'Connected' });
    await expect(status.getByText('Connected', { exact: true })).toBeVisible();

    let menu = await openFrontendSettings(page);
    await expect(menu.getByRole('link', { name: 'Source code' }))
      .toHaveAttribute('href', 'https://github.com/einfall/ha-dartbrain/tree/main/dartbrain/source');
    await expect(menu.getByRole('link', { name: 'Third-party notices' })).toHaveCount(0);
    await expect(menu.getByRole('switch', { name: 'Edit Match Layout' })).toHaveCount(0);
    await expect(menu.getByText('Reset layout', { exact: true })).toHaveCount(0);
    await expect(menu.getByText('100%', { exact: true })).toBeVisible();

    await menu.getByRole('button', { name: 'Decrease zoom' }).click();
    await expect(menu.getByText('95%', { exact: true })).toBeVisible();
    await expectAppliedZoom(page, 'frontend', 95);

    // Zoom is one frontend preference, not a value attached to the current RGL breakpoint.
    await page.setViewportSize({ width: 360, height: 240 });
    await page.reload();
    await expect(status).toHaveCount(1);
    await expect(status.getByText('Connected', { exact: true })).toBeHidden();
    menu = await openFrontendSettings(page);
    await expect(menu.getByText('95%', { exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

    // Seed one step below each edge so the UI, persistence and disabled states all take part in the
    // bounds check without clicking through twenty intermediate values.
    await page.evaluate(({ key, value }) => localStorage.setItem(key, value), {
      key: APP_ZOOM_STORAGE_KEYS.frontend,
      value: String(MAX_APP_ZOOM - 5),
    });
    await page.reload();
    menu = await openFrontendSettings(page);
    await menu.getByRole('button', { name: 'Increase zoom' }).click();
    await expect(menu.getByText(`${MAX_APP_ZOOM}%`, { exact: true })).toBeVisible();
    await expect(menu.getByRole('button', { name: 'Increase zoom' })).toBeDisabled();
    await expectAppliedZoom(page, 'frontend', MAX_APP_ZOOM);

    await page.evaluate(({ key, value }) => localStorage.setItem(key, value), {
      key: APP_ZOOM_STORAGE_KEYS.frontend,
      value: String(MIN_APP_ZOOM + 5),
    });
    await page.reload();
    menu = await openFrontendSettings(page);
    await menu.getByRole('button', { name: 'Decrease zoom' }).click();
    await expect(menu.getByText(`${MIN_APP_ZOOM}%`, { exact: true })).toBeVisible();
    await expect(menu.getByRole('button', { name: 'Decrease zoom' })).toBeDisabled();
    await expectAppliedZoom(page, 'frontend', MIN_APP_ZOOM);

    await closeFrontendSettings(menu);
    const cameras = await openCameraMenu(page);
    await expect(cameras.getByRole('button', { name: 'Gerät verbinden', exact: true })).toBeVisible();
    await expect(cameras.getByRole('switch', { name: 'Kamerabilder im Spiel teilen' })).toBeVisible();
    await expectInsideViewport(page, cameras);
  });

  test('explains device approval for MQTT and retries a temporary failure', async ({ page }) => {
    let responseStatus = 503;
    await page.route('**/api/dartbrain/mqtt', route => route.fulfill({
      status: responseStatus,
      json: { error: 'MQTT-Einstellungen nicht verfügbar.' },
    }));
    await page.goto('/settings');
    const settings = page.getByTestId('dartbrain-settings-page');
    await settings.getByRole('tab', { name: 'Home Assistant', exact: true }).click();
    const retry = settings.getByRole('button', { name: 'Erneut versuchen', exact: true });
    await expect(settings.getByRole('alert')).toContainText('MQTT-Einstellungen nicht verfügbar.');
    await expect(retry).toBeVisible();

    responseStatus = 401;
    await retry.click();
    const approval = settings.getByRole('alert');
    await expect(approval).toContainText('Gerätefreigabe für MQTT erforderlich');
    await expect(approval).toContainText('settings_clients');
    await expect(approval).toContainText('direkte HTTPS-Adresse');
    await expect(retry).toHaveCount(0);
    await expect(settings.getByRole('switch', { name: 'MQTT aktivieren' })).toHaveCount(0);
  });

  test('the compact Home brand remains within its header on desktop and phones', async ({ page }) => {
    await clearUiPreferences(page);
    for (const width of [1100, 420, 330]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/');
      const header = page.getByRole('banner');
      const brand = header.getByLabel('DartBrain', { exact: true });
      await expect(brand).toBeVisible();
      const [head, mark] = await Promise.all([header.boundingBox(), brand.boundingBox()]);
      expect(head!.height).toBe(52);
      expect(mark!.x).toBeGreaterThanOrEqual(head!.x);
      expect(mark!.x + mark!.width).toBeLessThanOrEqual(width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
  });

  test('appearance is a per-application preference, applied before the first paint', async ({ browser }) => {
    const frontendContext = await browser.newContext();
    const frontend = await frontendContext.newPage();
    await clearUiPreferences(frontend);
    await frontend.goto('/');
    const code = await requestPairingCode(frontend);
    const scorer = await openPairedScorer(browser, code);
    await closeOverlays(frontend);

    // A fresh device starts in Hell Studio; choices persist independently on each application.
    await expectColorScheme(frontend, 'light');
    expect(await storedValue(frontend, APP_COLOR_SCHEME_STORAGE_KEYS.frontend)).toBeNull();

    let menu = await openFrontendSettings(frontend);
    await menu.getByRole('button', { name: 'Hell · Studio', exact: true }).click();
    await expectColorScheme(frontend, 'light');
    expect(await storedValue(frontend, APP_COLOR_SCHEME_STORAGE_KEYS.frontend)).toBe('light');

    // index.html applies the stored scheme before the deferred bundle runs, so a reload comes back
    // bright rather than painting dark first.
    await frontend.reload();
    await expectColorScheme(frontend, 'light');

    menu = await openFrontendSettings(frontend);
    await menu.getByRole('button', { name: 'Dunkel', exact: true }).click();
    await expectColorScheme(frontend, 'dark');

    // The paired device keeps its own answer. A phone propped at the board and the television
    // across the room are two applications, and one of them wants to stay dark.
    await expectColorScheme(scorer.page, 'light');
    const scorerMenu = await openScorerSettings(scorer.page);
    await scorerMenu.getByRole('button', { name: 'Switch to dark appearance' }).click();
    await expectColorScheme(scorer.page, 'dark');
    expect(await storedValue(scorer.page, APP_COLOR_SCHEME_STORAGE_KEYS.frontend)).toBeNull();

    await scorer.page.reload();
    await expectColorScheme(scorer.page, 'dark');

    await frontendContext.close();
    await scorer.context.close();
  });

  test('the narrow match header keeps the brand compact and the game title beneath BOARD', async ({ page }) => {
    await clearUiPreferences(page);
    await page.setViewportSize({ width: 360, height: 800 });
    await setupLocalMatch(page, ['Alice'], 501);
    const header = page.getByRole('banner');
    await expect(header.getByLabel('DartBrain', { exact: true })).toBeVisible();
    await expect(header.getByRole('button', { name: 'Spiel beenden', exact: true })).toHaveCount(0);
    const board = page.locator('[data-grid-item="board"]');
    await expect(board.getByText('501 — Double Out', { exact: true })).toBeVisible();
    expect((await header.boundingBox())!.height).toBe(52);
    for (const width of [360, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
  });

  test('the narrow scorer settings scroll, and scorer zoom survives reload and device setup reset', async ({ browser }) => {
    const frontendContext = await browser.newContext();
    const frontend = await frontendContext.newPage();
    await clearUiPreferences(frontend);
    await frontend.goto('/');
    const code = await requestPairingCode(frontend);
    const scorer = await openPairedScorer(browser, code);

    // Reading the pairing code left the camera menu and its dialog open at the default width, and
    // `openCameraMenu` reuses a menu that is already showing. Resizing under it would measure a
    // dropdown mid-reposition rather than the narrow layout this test is about — and a person on a
    // phone opens the menu at phone size, they do not open it on a desktop and shrink the window.
    await closeOverlays(frontend);
    await frontend.setViewportSize({ width: 360, height: 240 });
    const cameras = await openCameraMenu(frontend);
    await expectInsideViewport(frontend, cameras);
    await cameras.getByRole('tab', { name: 'Camera 1', exact: true }).click();
    const device = cameras.getByRole('group', { name: /^Scoring device:/ });
    await device.scrollIntoViewIfNeeded();
    await expect(device).toBeVisible();
    const cameraScrollHost = await scrollableAncestor(device);
    expect(cameraScrollHost).not.toBeNull();
    expect(cameraScrollHost!.scrollHeight).toBeGreaterThan(cameraScrollHost!.clientHeight);

    let menu = await openScorerSettings(scorer.page);
    await expectInsideViewport(scorer.page, menu);
    await expect(menu.getByText('100%', { exact: true })).toBeVisible();
    await menu.getByRole('button', { name: 'Decrease zoom' }).click();
    await expectAppliedZoom(scorer.page, 'scorer', 95);
    expect(await storedValue(scorer.page, APP_ZOOM_STORAGE_KEYS.frontend)).toBeNull();

    await scorer.page.reload();
    menu = await openScorerSettings(scorer.page);
    await expect(menu.getByText('95%', { exact: true })).toBeVisible();

    // The action at the bottom is reachable inside the height-limited dropdown, rather than making
    // the document or header grow beyond the short phone viewport.
    const setUp = menu.getByRole('button', { name: 'Set up' });
    await setUp.scrollIntoViewIfNeeded();
    await expect(setUp).toBeVisible();
    const scrollHost = await scrollableAncestor(setUp);
    expect(scrollHost).not.toBeNull();
    expect(scrollHost!.scrollHeight).toBeGreaterThan(scrollHost!.clientHeight);

    // Setting the device up again resets vision choices, but app-level presentation remains a
    // separate preference and is applied on the onboarding reload too.
    await setUp.click();
    const confirmSetUp = menu.getByRole('button', { name: 'Set up' });
    await expect(menu.getByText('Re-measures this device.', { exact: false })).toBeVisible();
    await confirmSetUp.click();
    await expect(scorer.page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
    await expectAppliedZoom(scorer.page, 'scorer', 95);

    await frontendContext.close();
    await scorer.context.close();
  });

  test('match edit mode persists handle drags while board and visit controls remain interactive', async ({ page }) => {
    await clearUiPreferences(page);
    await page.setViewportSize({ width: 1360, height: 900 });
    await setupLocalMatch(page, ['Alice'], 501);

    let menu = await openFrontendSettings(page);
    await setSwitch(menu.getByRole('switch', { name: 'Edit Match Layout' }), true);
    await closeFrontendSettings(menu);

    await expect(page.locator('[data-grid-item="visit"] .frontend-grid-box'))
      .not.toHaveClass(/frontend-grid-box--edit-header-overlay/);

    const canonicalVisit = LIVE_MATCH_LAYOUTS.lg!.find((item) => item.i === 'visit')!;
    const before = await storedItem(page, 'match-live', 'lg', 'visit') ?? canonicalVisit;
    const beforePosition = `${before.x},${before.y}`;
    // Match layouts deliberately allow overlap. Move the card one column sideways so the drag is
    // real without covering the bottom-anchored visit controls this test exercises afterwards.
    await dragGridItem(page, 'visit', 110, 0);
    await expect.poll(async () => {
      const item = await storedItem(page, 'match-live', 'lg', 'visit');
      return item ? `${item.x},${item.y}` : beforePosition;
    }).not.toBe(beforePosition);
    const dragged = await storedItem(page, 'match-live', 'lg', 'visit');

    await page.reload();
    expect(await storedItem(page, 'match-live', 'lg', 'visit')).toMatchObject({
      x: dragged!.x,
      y: dragged!.y,
    });

    menu = await openFrontendSettings(page);
    await expect(menu.getByRole('switch', { name: 'Edit Match Layout' })).not.toBeChecked();
    await setSwitch(menu.getByRole('switch', { name: 'Edit Match Layout' }), true);
    await closeFrontendSettings(menu);

    const boardBefore = await storedItem(page, 'match-live', 'lg', 'board');
    await clickT20(page);
    await expect(page.getByTestId('visit-total')).toHaveText('60');
    await submitVisit(page);
    await expect(page.locator('[data-player="Alice"]').getByText('441', { exact: true })).toBeVisible();
    expect(await storedItem(page, 'match-live', 'lg', 'board')).toMatchObject({
      x: boardBefore!.x,
      y: boardBefore!.y,
    });
  });

  test('card title bars persist independently by breakpoint and reset to card defaults', async ({ page }) => {
    await clearUiPreferences(page);
    await page.setViewportSize({ width: 1360, height: 900 });
    await setupLocalMatch(page, ['Alice'], 501);

    const scores = page.locator('[data-grid-item="scores"]');
    const board = page.locator('[data-grid-item="board"]');
    await expect(scores.locator('.frontend-grid-box__header')).toContainText('Scores');
    await expect(board.locator('.frontend-grid-box__header')).toContainText('Board');

    let menu = await openFrontendSettings(page);
    await setSwitch(menu.getByRole('switch', { name: 'Edit Match Layout' }), true);
    await closeFrontendSettings(menu);

    await expect(scores.getByRole('switch', { name: 'Show title bar' })).toBeChecked();
    await expect(board.getByRole('switch', { name: 'Show title bar' })).toBeChecked();
    await expect(page.locator('[data-grid-item="visit"]')
      .getByRole('switch', { name: 'Show title bar' })).toBeChecked();
    await setCardTitleBar(page, 'board', false);
    await expect(scores.locator('.frontend-grid-box__header')).toContainText('Scores');
    await expect(board.locator('.frontend-grid-box')).toHaveClass(/frontend-grid-box--edit-header-overlay/);

    menu = await openFrontendSettings(page);
    await setSwitch(menu.getByRole('switch', { name: 'Edit Match Layout' }), false);
    await closeFrontendSettings(menu);
    await expect(scores.locator('.frontend-grid-box__header')).toContainText('Scores');
    await expect(board.locator('.frontend-grid-box__header')).toHaveCount(0);

    await page.reload();
    await expect(scores.locator('.frontend-grid-box__header')).toContainText('Scores');
    await expect(board.locator('.frontend-grid-box__header')).toHaveCount(0);

    await page.setViewportSize({ width: 900, height: 900 });
    await expect(scores.locator('.frontend-grid-box__header')).toContainText('Scores');
    await expect(board.locator('.frontend-grid-box__header')).toContainText('Board');

    await page.setViewportSize({ width: 1360, height: 900 });
    await expect(scores.locator('.frontend-grid-box__header')).toContainText('Scores');
    await expect(board.locator('.frontend-grid-box__header')).toHaveCount(0);

    menu = await openFrontendSettings(page);
    await menu.getByText('Reset layout', { exact: true }).click();
    await closeFrontendSettings(menu);
    await expect(scores.locator('.frontend-grid-box__header')).toContainText('Scores');
    await expect(board.locator('.frontend-grid-box__header')).toContainText('Board');
  });

  test('the edit-mode title bar overlay swallows clicks aimed at the body beneath it', async ({ page }) => {
    await clearUiPreferences(page);
    await page.setViewportSize({ width: 1360, height: 900 });
    await setupLocalMatch(page, ['Alice'], 501);
    await setEditMode(page, true);
    await setCardTitleBar(page, 'scores', false);
    const scores = page.locator('[data-grid-item="scores"]');
    await expect(scores.locator('.frontend-grid-box'))
      .toHaveClass(/frontend-grid-box--edit-header-overlay/);

    const profileButton = scores.getByRole('button', { name: 'Statistik von Alice', exact: true });
    const point = await profileButton.evaluate((button) => {
      const box = button.closest('[data-grid-item="scores"]')!;
      const header = box.querySelector('.frontend-grid-box__header')!.getBoundingClientRect();
      // Exercise an overlap regardless of the natural spacing in the current score card.
      button.style.top = `${Math.min(0, header.bottom - button.getBoundingClientRect().top - 8)}px`;
      button.style.position = 'relative';
      const profile = button.getBoundingClientRect();
      const overlap = Math.min(header.bottom, profile.bottom) - Math.max(header.top, profile.top);
      return {
        overlap,
        x: profile.left + profile.width / 2,
        y: (Math.max(header.top, profile.top) + Math.min(header.bottom, profile.bottom)) / 2,
      };
    });
    expect(point.overlap).toBeGreaterThan(0);

    await page.mouse.click(point.x, point.y);
    const profileDialog = page.getByRole('dialog', { name: 'Spielerstatistik' });
    await expect(profileDialog).toHaveCount(0);
    await profileButton.evaluate(button => {
      button.style.removeProperty('top');
      button.style.removeProperty('position');
    });
    await setEditMode(page, false);
    await profileButton.click();
    await expect(profileDialog).toBeVisible();
  });

  test('optional cards persist their enabled state and geometry independently by breakpoint', async ({ page }) => {
    await clearUiPreferences(page);
    await page.setViewportSize({ width: 1360, height: 900 });
    await setupLocalMatch(page, ['Alice'], 501);

    const history = page.locator('[data-grid-item="history"]');
    await expect(history).toHaveCount(0);

    let menu = await openFrontendSettings(page);
    await expect(menu.getByRole('switch', { name: 'Visit history' })).toHaveCount(0);
    await setSwitch(menu.getByRole('switch', { name: 'Edit Match Layout' }), true);
    const historySwitch = menu.getByRole('switch', { name: 'Visit history' });
    await expect(historySwitch).not.toBeChecked();
    await setOptionalCard(menu, 'Visit history', true);
    await closeFrontendSettings(menu);
    await expect(history).toBeVisible();

    await clickT20(page);
    await submitVisit(page);
    await expect(history.getByText(/Alice/)).toBeVisible();

    menu = await openFrontendSettings(page);
    await setSwitch(menu.getByRole('switch', { name: 'Edit Match Layout' }), false);
    await expect(menu.getByRole('switch', { name: 'Visit history' })).toHaveCount(0);
    await closeFrontendSettings(menu);
    await expect(history).toBeVisible();

    await page.reload();
    await expect(history).toBeVisible();
    menu = await openFrontendSettings(page);
    await setSwitch(menu.getByRole('switch', { name: 'Edit Match Layout' }), true);
    await expect(menu.getByRole('switch', { name: 'Visit history' })).toBeChecked();
    await closeFrontendSettings(menu);

    await resizeGridItemUp(page, 'history', 40);
    await expect.poll(async () => (await storedItem(page, 'match-live', 'lg', 'history'))?.h)
      .toBeLessThan(LIVE_MATCH_LAYOUTS.lg!.find((item) => item.i === 'history')!.h);
    const customLgHistory = await storedItem(page, 'match-live', 'lg', 'history');

    menu = await openFrontendSettings(page);
    await setOptionalCard(menu, 'Visit history', false);
    await expect(history).toHaveCount(0);
    expect(await storedInactiveItem(page, 'match-live', 'lg', 'history')).toEqual(customLgHistory);
    await setOptionalCard(menu, 'Visit history', true);
    await closeFrontendSettings(menu);
    await expect(history).toBeVisible();
    expect(await storedItem(page, 'match-live', 'lg', 'history')).toEqual(customLgHistory);

    await page.setViewportSize({ width: 900, height: 700 });
    await expect(history).toHaveCount(0);
    menu = await openFrontendSettings(page);
    await expect(menu.getByText('sm', { exact: true })).toBeVisible();
    await expect(menu.getByRole('switch', { name: 'Visit history' })).not.toBeChecked();
    await setOptionalCard(menu, 'Visit history', true);
    await closeFrontendSettings(menu);
    await expect(history).toBeVisible();

    await page.setViewportSize({ width: 1360, height: 900 });
    await expect(history).toBeVisible();
    expect(await storedItem(page, 'match-live', 'lg', 'history')).toEqual(customLgHistory);

    menu = await openFrontendSettings(page);
    await menu.getByText('Reset layout', { exact: true }).click();
    await closeFrontendSettings(menu);
    await expect(history).toHaveCount(0);
    await page.setViewportSize({ width: 900, height: 700 });
    await expect(history).toHaveCount(0);
  });

  test('a card that leaves the roster keeps its geometry and title bar for its return', async ({ page }) => {
    await clearUiPreferences(page);
    await page.setViewportSize({ width: 1360, height: 900 });
    await startLocalMode(page, 'count-up');

    const panel = page.locator('[data-grid-item="mode-panel"]');
    await expect(panel.locator('.frontend-grid-box__header')).toBeVisible();

    await setEditMode(page, true);
    await setCardTitleBar(page, 'mode-panel', false);
    await resizeGridItemUp(page, 'mode-panel', 40);
    await expect.poll(async () => (await storedItem(page, 'match-live', 'lg', 'mode-panel'))?.h)
      .toBeLessThan(LIVE_MATCH_LAYOUTS.lg!.find((item) => item.i === 'mode-panel')!.h);
    const customPanel = await storedItem(page, 'match-live', 'lg', 'mode-panel');
    await setEditMode(page, false);

    // The mode now draws no panel, so the card is not in this match's roster at all — and the
    // layout is saved again while it is away, which is the write that used to discard its entry.
    await startLocalMode(page, 'x01');
    await expect(panel).toHaveCount(0);
    await setEditMode(page, true);
    await resizeGridItemUp(page, 'visit', 40);
    await expect.poll(async () => (await storedItem(page, 'match-live', 'lg', 'visit'))?.h)
      .toBeLessThan(LIVE_MATCH_LAYOUTS.lg!.find((item) => item.i === 'visit')!.h);
    await setEditMode(page, false);
    // Missing roster cards remain dormant in the original profile pool; only an explicitly
    // disabled optional card moves to the separate inactive pool (saveMatchLayoutState).
    await expect.poll(() => storedItem(page, 'match-live', 'lg', 'mode-panel')).toEqual(customPanel);

    await startLocalMode(page, 'count-up');
    await expect(panel).toBeVisible();
    expect(await storedItem(page, 'match-live', 'lg', 'mode-panel')).toEqual(customPanel);
    await expect(panel.locator('.frontend-grid-box__header')).toHaveCount(0);
  });

  test('match layouts persist by breakpoint and reset only the active live or summary profile', async ({ page }) => {
    await clearUiPreferences(page);
    await page.setViewportSize({ width: 1360, height: 900 });
    await setupLocalMatch(page, ['Alice'], 501);

    let menu = await openFrontendSettings(page);
    const edit = menu.getByRole('switch', { name: 'Edit Match Layout' });
    await expect(edit).not.toBeChecked();
    await expect(menu.getByText('lg', { exact: true })).toBeVisible();
    await setSwitch(edit, true);
    await closeFrontendSettings(menu);
    await expect(page.getByLabel('Drag box', { exact: true })).not.toHaveCount(0);

    const lgBefore = await storedItem(page, 'match-live', 'lg', 'visit')
      ?? LIVE_MATCH_LAYOUTS.lg!.find((item) => item.i === 'visit')!;
    await resizeGridItemUp(page, 'visit', 60);
    await expect.poll(async () => (await storedItem(page, 'match-live', 'lg', 'visit'))?.h)
      .toBeLessThan(lgBefore!.h);
    const liveLgHeight = (await storedItem(page, 'match-live', 'lg', 'visit'))!.h;

    // Edit mode follows the live profile across breakpoints, while RGL reports and stores a distinct
    // arrangement for the newly active breakpoint.
    await page.setViewportSize({ width: 900, height: 700 });
    menu = await openFrontendSettings(page);
    await expect(menu.getByText('sm', { exact: true })).toBeVisible();
    await expect(menu.getByRole('switch', { name: 'Edit Match Layout' })).toBeChecked();
    await closeFrontendSettings(menu);
    const smBefore = await storedItem(page, 'match-live', 'sm', 'visit')
      ?? LIVE_MATCH_LAYOUTS.sm!.find((item) => item.i === 'visit')!;
    await resizeGridItemUp(page, 'visit', 40);
    await expect.poll(async () => (await storedItem(page, 'match-live', 'sm', 'visit'))?.h)
      .toBeLessThan(smBefore!.h);
    expect((await storedItem(page, 'match-live', 'lg', 'visit'))?.h).toBe(liveLgHeight);

    await page.setViewportSize({ width: 1360, height: 900 });
    await page.reload();
    menu = await openFrontendSettings(page);
    await expect(menu.getByText('lg', { exact: true })).toBeVisible();
    await expect(menu.getByRole('switch', { name: 'Edit Match Layout' })).not.toBeChecked();
    await closeFrontendSettings(menu);
    const liveBeforeSummary = await storedProfile(page, 'match-live');
    await finishSinglePlayerMatch(page);

    // Moving from live to summary selects a distinct profile and makes edit mode transient again.
    menu = await openFrontendSettings(page);
    await expect(menu.getByText('lg', { exact: true })).toBeVisible();
    const summaryEdit = menu.getByRole('switch', { name: 'Edit Match Layout' });
    await expect(summaryEdit).not.toBeChecked();
    expect(await storedProfile(page, 'match-live')).toEqual(liveBeforeSummary);
    await setSwitch(summaryEdit, true);
    await closeFrontendSettings(menu);

    const summaryBefore = await storedItem(page, 'match-summary', 'lg', 'result')
      ?? SUMMARY_MATCH_LAYOUTS.lg!.find((item) => item.i === 'result')!;
    await resizeGridItemUp(page, 'result', 40);
    await expect.poll(async () => (await storedItem(page, 'match-summary', 'lg', 'result'))?.h)
      .toBeLessThan(summaryBefore!.h);
    const customSummaryHeight = (await storedItem(page, 'match-summary', 'lg', 'result'))!.h;
    expect(await storedProfile(page, 'match-live')).toEqual(liveBeforeSummary);

    menu = await openFrontendSettings(page);
    await menu.getByText('Reset layout', { exact: true }).click();
    await closeFrontendSettings(menu);
    await expect(page.getByLabel('Drag box', { exact: true })).toHaveCount(0);
    expect(await storedProfile(page, 'match-live')).toEqual(liveBeforeSummary);

    const canonicalSummaryHeight = SUMMARY_MATCH_LAYOUTS.lg!
      .find((item) => item.i === 'result')!.h;
    await expect.poll(async () => (
      (await storedItem(page, 'match-summary', 'lg', 'result'))?.h ?? canonicalSummaryHeight
    )).toBe(canonicalSummaryHeight);
    expect(canonicalSummaryHeight).not.toBe(customSummaryHeight);
  });

  test('straightening a received board is this browser\'s own answer, kept across reloads', async ({ page }) => {
    await clearUiPreferences(page);
    await prepareLocalProfiles(page, ['Alice']);

    // Off until asked, and stored only once asked — a browser that has never opened this menu keeps
    // the picture it has always had, and says nothing about it.
    let menu = await openFrontendSettings(page);
    const control = menu.getByRole('switch', { name: 'Straighten board video' });
    await expect(control).not.toBeChecked();
    expect(await storedValue(page, STRAIGHTEN_VIDEO_KEY)).toBeNull();

    await setSwitch(control, true);
    await expect.poll(() => storedValue(page, STRAIGHTEN_VIDEO_KEY)).toBe('1');

    // It is a preference about this browser rather than about a match, so it is on the home page and
    // survives a reload — the same character as the appearance and zoom controls beside it.
    await page.reload();
    menu = await openFrontendSettings(page);
    await expect(menu.getByRole('switch', { name: 'Straighten board video' })).toBeChecked();

    await setSwitch(menu.getByRole('switch', { name: 'Straighten board video' }), false);
    await expect.poll(() => storedValue(page, STRAIGHTEN_VIDEO_KEY)).toBe('0');
  });
});
