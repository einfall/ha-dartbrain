// What the e2e specs do to the app, rather than what they assert about it.
//
// Board clicks are here because a dart is a position, not a button: every spec that scores has to
// know where T20 is. The rest is the setup each spec would otherwise repeat — a local match with
// two players, a leg played to a win, a visit submitted and waited for.
//
// Not a spec file: Playwright only collects `*.spec.ts`, so this is imported, never run.

import { expect, type BrowserContext, type Locator, type Page } from '@playwright/test';

/**
 * Tell a scoring device it has already been set up, before it loads.
 *
 * A freshly paired phone opens on onboarding rather than on the scoring screen, which is right for
 * a person and wrong for the six specs that pair one to test something else entirely.
 *
 * Seeded into storage rather than clicked through, for two reasons. It costs no page reload — the
 * Skip button leaves by reloading, which every one of those specs would then have to wait out. And
 * it keeps specs about power management or media links from failing the day somebody renames a
 * button on a screen they do not care about. The real Skip button is covered by
 * `scorer-onboarding.spec.ts`, where it is the thing under test.
 *
 * Merged rather than assigned: a spec that seeds its own settings must not have them thrown away.
 */
export async function skipOnboarding(context: BrowserContext) {
  await context.addInitScript(() => {
    const KEY = 'dartbrain_scorer_settings';
    try {
      const stored = JSON.parse(localStorage.getItem(KEY) ?? '{}');
      localStorage.setItem(KEY, JSON.stringify({ ...stored, didOnboard: true }));
    } catch {
      // An opaque origin (about:blank) has no storage to seed. The next navigation has.
    }
  });
}

/** The short code shown inside the frontend's scoring-device pairing dialog. */
export function pairingCode(page: Page): Locator {
  return page
    .getByRole('dialog', { name: /^(Pair scoring device|Gerät verbinden)$/ })
    .getByText(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
}

/** The device-name field inside the paired scorer's settings menu. */
export function scorerDeviceName(page: Page): Locator {
  return page.getByRole('textbox', { name: 'Device name' });
}

/** Open the paired scorer's settings menu and return its device-name field. */
export async function openScorerSettings(page: Page): Promise<Locator> {
  const name = scorerDeviceName(page);
  if (await name.isVisible().catch(() => false)) return name;
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(name).toBeVisible();
  return name;
}

/** Close the paired scorer's settings menu when it is open. */
export async function closeScorerSettings(page: Page): Promise<void> {
  const name = scorerDeviceName(page);
  if (!await name.isVisible().catch(() => false)) return;
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(name).toHaveCount(0);
}

/** Browser-resolved geometry and presentation of one square camera preview. */
export async function cameraPreviewPresentation(video: Locator) {
  return video.evaluate((element: HTMLVideoElement) => {
    const viewport = element.parentElement;
    if (!viewport) throw new Error('camera preview has no viewport');
    const videoRect = element.getBoundingClientRect();
    const viewportRect = viewport.getBoundingClientRect();
    const style = getComputedStyle(element);
    const viewportStyle = getComputedStyle(viewport);
    const viewportBorderWidth = Number.parseFloat(viewportStyle.borderLeftWidth)
      + Number.parseFloat(viewportStyle.borderRightWidth);
    const viewportBorderHeight = Number.parseFloat(viewportStyle.borderTopWidth)
      + Number.parseFloat(viewportStyle.borderBottomWidth);
    return {
      sourceWidth: element.videoWidth,
      sourceHeight: element.videoHeight,
      viewportWidth: viewportRect.width,
      viewportHeight: viewportRect.height,
      viewportInnerWidth: viewportRect.width - viewportBorderWidth,
      viewportInnerHeight: viewportRect.height - viewportBorderHeight,
      videoWidth: videoRect.width,
      videoHeight: videoRect.height,
      objectFit: style.objectFit,
      objectPosition: style.objectPosition,
      position: style.position,
    };
  });
}

/** Rename a paired scorer through its settings menu, then return to the scoring view. */
export async function renameScorerDevice(page: Page, value: string): Promise<void> {
  const name = await openScorerSettings(page);
  await name.fill(value);
  await name.blur();
  await expect(name).toHaveValue(value);
  await closeScorerSettings(page);
}

/** Frontend controls for one named scoring device in the camera menu. Exact, since "Phone" is in "Phone (2)". */
export function scoringDeviceControls(page: Page, name: string): Locator {
  return page.getByRole('group', { name: `Scoring device: ${name}`, exact: true });
}

/** Put either a native or ARIA `role="switch"` control into a given state. */
export async function setSwitch(target: Locator, on: boolean): Promise<void> {
  const native = await target.evaluate((element) => (
    element instanceof HTMLInputElement && ['checkbox', 'radio'].includes(element.type)
  ));
  if (native) {
    await target.setChecked(on, { force: true });
    if (on) await expect(target).toBeChecked();
    else await expect(target).not.toBeChecked();
    return;
  }

  if ((await target.getAttribute('aria-checked')) === String(on)) return;
  await target.click();
  await expect(target).toHaveAttribute('aria-checked', String(on));
}

/** Start the scorer camera through its header switch and wait until inference can run. */
export async function startScorerCamera(
  page: Page,
  { disarmMotion = true }: { disarmMotion?: boolean } = {},
): Promise<void> {
  const toggle = page.getByRole('switch', {
    name: /^(?:Start camera|Resume camera|Turn camera off)$/,
  });
  await expect(toggle).toBeEnabled({ timeout: 90_000 });
  // A match can automatically turn the camera on between two Playwright calls.
  await toggle.evaluate((element) => {
    const input = element as HTMLInputElement;
    if (!input.checked) input.click();
  });
  await expect(toggle).toBeChecked({ timeout: 90_000 });

  // The switch reflects the camera request before startup has finished warming its JPEG path.
  // Disarming during that await races the runtime's final arm(); cameraResolution is published
  // after that arm and cleared on stop, so wait for the real startup before selecting manual scans.
  await expect.poll(()=>page.evaluate(()=>{
    const runtime=(window as unknown as {__scorer?:{camera:{active:boolean};cameraResolution:string|null}}).__scorer;
    return Boolean(runtime?.camera.active&&runtime.cameraResolution);
  }),{timeout:90_000}).toBe(true);

  if (disarmMotion) {
    await page.evaluate(() => (
      window as unknown as { __scorer: { motion: { disarm: () => void } } }
    ).__scorer.motion.disarm());
    await expect(page.getByRole('button', { name: 'Scan now' })).toBeEnabled({ timeout: 90_000 });
  } else {
    await expect(page.getByRole('button', { name: 'Stop scanning' })).toBeEnabled({ timeout: 90_000 });
  }
}

/**
 * Enough of the visit to tell one state of it from the next.
 *
 * Deliberately not a dart count. A mode declares its own slot row and Whac-A-Mole's is always a
 * full row whatever has been thrown, so counting slots counts the mode's opinion rather than the
 * visit. What the row *says*, who is throwing, and whether there is a visit on screen at all covers
 * a dart landing, a turn passing, a leg ending and a match finishing alike.
 */
const visitState = (page: Page) => page.evaluate(() => [
  document.querySelector('[data-visit-slots]') ? 'live' : 'gone',
  document.querySelector('[data-player][aria-current="true"]')?.getAttribute('data-player') ?? '-',
  [...document.querySelectorAll('[data-visit-slot]')]
    .map((slot) => slot.textContent?.trim() ?? '')
    .join(','),
].join(' '));

/**
 * Click a position on the dartboard SVG.
 * Board coords: [0, 1_000_000], y-up, center [500_000, 500_000].
 * SVG is y-down, so we flip: svgY = 1_000_000 - boardY.
 */
export async function clickBoard(page: Page, boardX: number, boardY: number) {
  // Named, not "the first svg on the page": that used to be the board, and then an icon appeared
  // above it in the top bar and every dart in the suite landed on a button instead.
  const svg = page.getByTestId('dartboard');

  // A board that will not take a dart drops the press in silence — `handlePointerDown` returns and
  // there is no dart, no error, and nothing on screen to notice. Whether it will take one is the
  // server's answer arriving over the socket, so wait for that rather than for the board to be
  // visible: measured over eight runs, a board that was not ready is where darts were being lost.
  await expect(svg).toHaveAttribute('data-can-throw', 'true');

  const box = await svg.boundingBox();
  if (!box) throw new Error('dartboard bounding box not found');

  const px = box.width * (boardX / 1_000_000);
  const py = box.height * (1 - boardY / 1_000_000);

  const before = await visitState(page);
  await svg.click({ position: { x: px, y: py } });
  // And wait for it to come back, so a dart that does go missing fails here rather than surfacing
  // three assertions later as a score nobody can account for.
  await expect
    .poll(() => visitState(page), { message: 'the board took the press but no dart came back' })
    .not.toBe(before);
}

/** Click T20 (triple ring at top). */
export async function clickT20(page: Page) {
  await clickBoard(page, 500_000, 726_000);
}

/** Click S20 (single area at top). */
export async function clickS20(page: Page) {
  await clickBoard(page, 500_000, 600_000);
}

/** Click D20 (double ring at top). */
export async function clickD20(page: Page) {
  await clickBoard(page, 500_000, 866_000);
}

/** Click T19 (triple 19, slightly clockwise from top). */
export async function clickT19(page: Page) {
  // 19 is at 162° from top? Actually sector order: 20(0°),1(18°),18(36°),4(54°),13(72°),6(90°),10(108°),15(126°),2(144°),17(162°),3(180°),19(198°)
  // 19 is index 11: 11*18 = 198° from top.
  // x = r * sin(198°), y = C + r * cos(198°)
  const r = 226_000; // triple ring midpoint
  const angle = 198 * Math.PI / 180;
  await clickBoard(page, Math.round(500_000 + r * Math.sin(angle)), Math.round(500_000 + r * Math.cos(angle)));
}

/** Click D12 (double 12). */
export async function clickD12(page: Page) {
  // 12 is index 18: 18*18 = 324° from top → or -36°
  const r = 366_000; // double ring midpoint
  const angle = 324 * Math.PI / 180;
  await clickBoard(page, Math.round(500_000 + r * Math.sin(angle)), Math.round(500_000 + r * Math.cos(angle)));
}

/** Submit the current visit. */
export async function submitVisit(page: Page) {
  const before = await visitState(page);
  if (await page.locator('[data-pending-checkout="true"]').count()) {
    const round = page.getByRole('dialog', { name: /🏆 .* ist der Gewinner!/ });
    await expect(round).toBeVisible({ timeout: 15000 });
    await round.getByRole('button', { name: /^(Weiter|Spiel abschließen)$/ }).click();
  } else {
    const submit = page.getByRole('button', { name: 'Weiter', exact: true });
    await expect(submit).toBeEnabled({ timeout: 5000 });
    await submit.click();
  }
  await expect.poll(() => visitState(page), { message: 'the visit was submitted but nothing moved on' }).not.toBe(before);
}

/** Verify a dart label is visible in the current darts row. */
export async function expectDartLabel(page: Page, label: string) {
  await expect(page.locator(`text=${label}`).first()).toBeVisible();
}

/** Hand the board to Alice if it is not already hers. The rota decides who starts each leg. */
export async function ensureAliceThrows(alice: Page, bob: Page) {
  const card = alice.locator('[data-player="Alice"]');
  await expect(card).toBeVisible();
  if ((await card.getAttribute('aria-current')) !== 'true') await submitVisit(bob);
}

/**
 * Alice wins one leg at 501 — 180, 180, then a 141 checkout — while Bob passes.
 *
 * `bob` is the page playing Bob: the same one in a local match, the opponent's in an online one.
 */
export async function winLegAt501(alice: Page, bob: Page = alice) {
  await ensureAliceThrows(alice, bob);
  await clickT20(alice); await clickT20(alice); await clickT20(alice);   // 180 → 321
  await submitVisit(alice);
  await submitVisit(bob);
  await clickT20(alice); await clickT20(alice); await clickT20(alice);   // 180 → 141
  await submitVisit(alice);
  await submitVisit(bob);
  await clickT20(alice); await clickT19(alice); await clickD12(alice);   // 141 → checkout
  await submitVisit(alice);
}

/** Seed real profiles, then select them through today's local-game preparation UI. */
export async function prepareLocalProfiles(page: Page, players: string[]) {
  const profiles = '/api/dartbrain/profiles';
  const stored = await page.request.get(profiles);
  expect(stored.ok()).toBe(true);
  const existing: { name: string }[] = await stored.json();
  for (const name of players) {
    if (existing.some(profile => profile.name === name)) continue;
    const storedProfile = await page.request.post(profiles, { data: { name, avatarId: null } });
    // Tests sharing the same server may seed the same player at the same time.
    expect(storedProfile.ok() || storedProfile.status() === 409).toBe(true);
  }
  await page.goto('/');
  await page.click('text=Spielen');

  // Add players
  for (const name of players) {
    const tile = page.getByRole('group', { name: 'Spieler auswählen' }).getByRole('button', { name, exact: true });
    await tile.click();
    await expect(tile).toHaveAttribute('aria-pressed', 'true');
  }
}

/** Start a single-leg local match with given player names and starting score. */
export async function setupLocalMatch(page: Page, players: string[], startScore = 501) {
  await prepareLocalProfiles(page, players);
  await selectLocalSetting(page, 'Legs zum Sieg', '1');
  await fillLocalSetting(page, 'Gewinnsätze', '1');
  await selectLocalSetting(page, 'Startpunktzahl', String(startScore));
  await selectLocalSetting(page, 'Startregel', 'Straight In');
  await selectLocalSetting(page, 'Abschlussregel', 'Double Out');

  // Start match
  await page.getByRole('button', { name: 'Spiel erstellen', exact: true }).click();
  await page.waitForURL('**/match/**');
  await expect(page.locator(`text=${startScore}`).first()).toBeVisible();
}

export function localSetting(page: Page, label: string) {
  return page.getByTestId('local-match-settings').getByRole('button', { name: label, exact: true });
}

export async function openLocalSetting(page: Page, label: string) {
  await localSetting(page, label).click();
  const dialog = page.getByRole('dialog', { name: label, exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

export async function selectLocalSetting(page: Page, label: string, choice: string) {
  const setting = localSetting(page, label);
  if ((await setting.innerText()).trim() === choice) return;
  const dialog = await openLocalSetting(page, label);
  await dialog.getByRole('radio', { name: choice, exact: true }).check();
  await dialog.getByRole('button', { name: 'Übernehmen', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(setting).toHaveText(choice);
}

export async function fillLocalSetting(page: Page, label: string, value: string) {
  const setting = localSetting(page, label);
  if ((await setting.innerText()).trim() === value) return;
  const dialog = await openLocalSetting(page, label);
  await dialog.getByRole('textbox', { name: label, exact: true }).fill(value);
  await dialog.getByRole('button', { name: 'Übernehmen', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(setting).toHaveText(value);
}

// ============================================================
// Tests
// ============================================================
