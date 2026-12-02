import { expect, type BrowserContext } from '@playwright/test';
import { test } from './dartbrain-fixtures';
import { openScorerSettings, skipOnboarding } from './appHelpers';

test('compact home cards pair three separate camera-only phones and retain the other devices', async ({ page, browser, baseURL }, testInfo) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const connect = page.getByRole('button', { name: 'Gerät verbinden', exact: true });
  await expect(connect).toBeEnabled();
  const cards = page.locator('nav[aria-label="Hauptmenü"] .home-action');
  await expect(cards).toHaveCount(5);
  for (const card of await cards.all()) {
    const rect = await card.boundingBox();
    const icon = await card.locator('.home-action__icon').boundingBox();
    const text = await card.locator('span').nth(1).boundingBox();
    expect(rect!.height).toBeLessThan(110);
    expect(icon!.x + icon!.width).toBeLessThan(text!.x);
  }
  await page.screenshot({ path: testInfo.outputPath('compact-home.png'), fullPage: true });

  const contexts: BrowserContext[] = [];
  try {
    for (let index = 0; index < 3; index++) {
      await connect.click();
      const dialog = page.getByRole('dialog', { name: 'Gerät verbinden' });
      await expect(dialog.getByRole('img', { name: 'Pairing code, as a QR code' })).toBeVisible();
      await expect(dialog.getByText(`Bereits gekoppelt: ${index}.`, { exact: false })).toBeVisible();
      const codeText = dialog.getByText(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
      await expect(codeText).toBeVisible();
      if (index === 0) {
        const before = await codeText.textContent();
        await dialog.getByRole('button', { name: 'Neuer Code', exact: true }).click();
        await expect(codeText).not.toHaveText(before!);
        await page.screenshot({ path: testInfo.outputPath('device-qr.png'), fullPage: true });
      }
      const code = (await codeText.textContent())!.trim();
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      contexts.push(context);
      // The first phone exercises the actual first-run entry. No phone accesses a physical camera.
      if (index > 0) await skipOnboarding(context);
      const phone = await context.newPage();
      await phone.goto(`${baseURL}/scorer?code=${code}`);
      if (index === 0) {
        await expect(phone.getByRole('heading', { name: 'Setting up this camera' })).toBeVisible();
        await expect(phone.getByTestId('onboarding-name')).toBeVisible();
        await phone.getByRole('button', { name: 'Skip', exact: true }).click();
      }
      await expect(phone.getByTestId('scorer-status')).toHaveText('Ready — no match running');
      await expect(phone.getByRole('switch', { name: /Start camera|Loading model/ })).toBeVisible();
      await expect(phone.getByRole('navigation', { name: 'Hauptmenü' })).toHaveCount(0);
      await expect(phone.getByRole('button', { name: 'Spielerprofile', exact: true })).toHaveCount(0);
      await openScorerSettings(phone);
      await expect(phone.getByRole('button', { name: 'Calibrate lens', exact: true })).toBeVisible();
      await expect(dialog).toHaveCount(0);
      expect(new URL(phone.url()).searchParams.has('code')).toBe(false);
    }
    await connect.click();
    await expect(page.getByRole('dialog', { name: 'Gerät verbinden' })).toContainText('Bereits gekoppelt: 3.');
    for (const context of contexts) {
      await expect(context.pages()[0].getByTestId('scorer-status')).toHaveText('Ready — no match running');
    }
  } finally {
    for (const context of contexts) await context.close();
  }
});
