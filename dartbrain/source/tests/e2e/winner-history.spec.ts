import { openCameraMenu } from './cameraMenuHelpers';
import { expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { test } from './dartbrain-fixtures';
import { clickT20, clickT19, clickD12, clickS20, clickD20, setupLocalMatch, submitVisit } from './appHelpers';
import { installFakeCamera, showScene } from './fakeCamera';
import { readFileSync } from 'node:fs';
const avatars: {id:string;url:string}[] = JSON.parse(readFileSync(new URL('../../src/shared/assets/netflix_avatars.json', import.meta.url), 'utf8')).slice(0, 2).map((avatar:{id:number;url:string})=>({...avatar,id:String(avatar.id)}));

for (const viewport of [
  { width: 768, height: 1024, scheme: 'light', theme: 'studio' },
  { width: 393, height: 852, scheme: 'light', theme: 'studio' },
  { width: 768, height: 1024, scheme: 'dark', theme: 'classic' },
  { width: 393, height: 852, scheme: 'dark', theme: 'classic' },
] as const) {
  test(`winner tabs select each player's round and keep themed actions visible at ${viewport.width}px (${viewport.scheme})`, async ({ page }, info) => {
    await page.setViewportSize(viewport);
    await page.addInitScript(({ scheme, theme }) => {
      localStorage.setItem('dartbrain.play.advance', 'off'); localStorage.setItem('dartbrain.play.effects', 'off');
      localStorage.setItem('dartbrain_frontend_color_scheme_v1', scheme);
      localStorage.setItem('dartbrain_frontend_color_scheme_v1_theme', theme);
    }, viewport);
    for (const [name, avatar] of [['Ben', avatars[0]], ['Jan', avatars[1]]] as const) {
      await page.route(avatar.url, route => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="teal"/></svg>' }));
      await page.request.post('/api/dartbrain/profiles', { data: { name, avatarId: avatar.id } });
    }
    await setupLocalMatch(page, ['Ben', 'Jan'], 501);
    for (let i = 0; i < 2; i++) {
      await clickT20(page); await clickT20(page); await clickT20(page); await submitVisit(page);
      await clickS20(page); await clickD20(page); await clickT19(page); await submitVisit(page);
    }
    await clickT20(page); await clickT19(page); await clickD12(page);
    const dialog = page.getByRole('dialog', { name: '🏆 Ben ist der Gewinner!', exact: true });
    await expect(dialog).toBeVisible();
    const winner = dialog.getByTestId('checkout-round-winner');
    await expect(winner).toContainText('Ben ist der Gewinner!');
    await expect(winner).toContainText('Matchsieg · Runde 1');
    await expect(winner.locator('.profile-avatar img')).toBeVisible();
    await expect(winner.locator('svg')).toHaveCount(1);
    const colours = await dialog.evaluate(element => {
      const token = (name: string) => {
        const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
        const hex = /^#([a-f0-9]{6})$/i.exec(value)![1];
        return `rgb(${[0, 2, 4].map(offset => parseInt(hex.slice(offset, offset + 2), 16)).join(', ')})`;
      };
      return {
        header: getComputedStyle(element.querySelector('.checkout-round__header')!).backgroundColor,
        expectedHeader: token('--dartbrain-surface-header'),
        name: getComputedStyle(element.querySelector('.checkout-round__winner-name')!).color,
        expectedName: token('--dartbrain-accent'),
      };
    });
    expect(colours.header).toBe(colours.expectedHeader); expect(colours.name).toBe(colours.expectedName);
    await expect(dialog.getByRole('img', { name: 'Trefferverteilung nach Zahl' })).toHaveCount(0);
    const ben = dialog.getByRole('tab', { name: 'Ben 🏆 0 Restpunkte' });
    const jan = dialog.getByRole('tab', { name: 'Jan 267 Restpunkte' });
    await expect(ben).toHaveAttribute('aria-selected', 'true');
    await expect(ben.locator('img')).toBeVisible();
    await expect(jan.locator('img')).toBeVisible();
    await expect(dialog.getByRole('table', { name: 'Getroffene Felder von Ben' }).getByRole('row').filter({ hasText: 'T20' }).getByRole('cell').last()).toHaveText('7');
    await jan.click();
    await expect(jan).toHaveAttribute('aria-selected', 'true');
    const panel = dialog.getByRole('tabpanel');
    await expect(dialog.getByRole('table', { name: 'Getroffene Felder von Jan' }).getByRole('row').filter({ hasText: 'S20' }).getByRole('cell').last()).toHaveText('2');
    await expect(dialog.getByRole('table', { name: 'Getroffene Felder von Ben' })).toHaveCount(0);
    const end = dialog.getByRole('button', { name: 'Spiel beenden', exact: true });
    const next = dialog.getByRole('button', { name: 'Spiel abschließen', exact: true });
    const before = await next.boundingBox();
    expect(before!.y + before!.height).toBeLessThanOrEqual(viewport.height);
    await panel.evaluate(element => { element.scrollTop = element.scrollHeight; });
    expect(await panel.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    expect(await next.boundingBox()).toEqual(before);
    await expect(end).toBeInViewport(); await expect(next).toBeInViewport();
    await ben.click();
    expect(await dialog.getByRole('tabpanel').evaluate(element => element.scrollTop)).toBe(0);
    await expect(dialog.getByRole('table', { name: 'Getroffene Felder von Ben' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath('winner-tabs.png') });
    await next.click(); await expect(page.getByText(/Ben wins!/)).toBeVisible();
  });
}

test.use({ mediaEnabled: true });
test('previous-visit navigation retains camera photos without a training session', async ({ page, context }, info) => {
  await context.grantPermissions(['camera']);
  await page.addInitScript(() => { localStorage.setItem('dartbrain.play.advance', 'off'); localStorage.setItem('dartbrain.play.autoCamera', 'off'); sessionStorage.setItem('dartbrain_e2e', '1'); });
  await installFakeCamera(page, { empty: fileURLToPath(new URL('../media/board-empty.jpg', import.meta.url)), darts: fileURLToPath(new URL('../media/board-three-darts.jpg', import.meta.url)) }, { devices: [{ deviceId: 'usb', label: 'USB History' }] });
  await page.request.post('/api/dartbrain/profiles', { data: { name: 'Ben', avatarId: null } });
  await page.goto('/');
  const cameras = await openCameraMenu(page);
  await cameras.getByRole('button', { name: 'USB-Kamera auf diesem Gerät verwenden', exact: true }).click();
  await cameras.getByLabel('Kamera auf diesem Gerät', { exact: true }).selectOption({ label: 'USB History' });
  await expect(page.getByTestId('ipad-camera-preview')).toBeVisible();
  await cameras.getByRole('button', { name: 'Kameras schließen', exact: true }).click();
  await page.getByRole('button', { name: 'Spielen', exact: true }).click(); await page.getByRole('group', { name: 'Spieler auswählen' }).getByRole('button', { name: 'Ben', exact: true }).click(); await page.getByRole('button', { name:/^(?:Spiel erstellen|Start Match)$/ }).click(); await page.waitForURL('**/match/**');
  await showScene(page, 'darts');
  const images = page.locator('[data-testid="dart-evidence"] img');
  await expect(images).toHaveCount(3, { timeout: 30000 });
  const urls = await images.evaluateAll(nodes => nodes.map(node => (node as HTMLImageElement).src));
  expect(urls.every(url => url.startsWith('blob:'))).toBe(true);
  await showScene(page, 'empty');
  await submitVisit(page);
  await expect(images).toHaveCount(0);
  await page.getByRole('button', { name: 'Zurück', exact: true }).click();
  await expect(images).toHaveCount(3);
  expect(await images.evaluateAll(nodes => nodes.map(node => (node as HTMLImageElement).src))).toEqual(urls);
  await expect.poll(() => images.evaluateAll(nodes => nodes.every(node => (node as HTMLImageElement).naturalWidth > 0))).toBe(true);
  await page.screenshot({ path: info.outputPath('previous-visit-photos.png') });
  await page.getByRole('button', { name: 'Weiter', exact: true }).click(); await expect(images).toHaveCount(0);
  await page.getByRole('button', { name: 'Zurück', exact: true }).click(); await expect(images).toHaveCount(3);
});
