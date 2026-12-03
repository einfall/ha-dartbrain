import { expect } from '@playwright/test';
import { test } from './dartbrain-fixtures';

test('uses whole-document native fullscreen on an iPad identity when the API is available', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'platform', { get: () => 'MacIntel' });
    Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 });
    const state = window as unknown as { __fullscreenRoot?: string; __fullscreenOptions?: FullscreenOptions; __videoFullscreenCalls: number };
    state.__videoFullscreenCalls = 0;
    let full: Element | null = null;
    Object.defineProperty(document, 'fullscreenElement', { get: () => full });
    Object.defineProperty(document, 'fullscreenEnabled', { get: () => true });
    Element.prototype.requestFullscreen = function (options) {
      state.__fullscreenRoot = this.tagName; state.__fullscreenOptions = options;
      full = this; document.dispatchEvent(new Event('fullscreenchange')); return Promise.resolve();
    };
    document.exitFullscreen = () => { full = null; document.dispatchEvent(new Event('fullscreenchange')); return Promise.resolve(); };
    (HTMLVideoElement.prototype as unknown as { webkitEnterFullscreen: () => void }).webkitEnterFullscreen = () => { state.__videoFullscreenCalls++; };
  });
  await page.goto('/'); await page.getByRole('button', { name: 'Spielen', exact: true }).click();
  const toggle = page.getByTestId('fullscreen'); await toggle.click();
  await expect(toggle).toHaveAttribute('data-fullscreen-mode', 'native');
  expect(await page.evaluate(() => (window as unknown as { __fullscreenRoot: string }).__fullscreenRoot)).toBe('HTML');
  expect(await page.evaluate(() => (window as unknown as { __fullscreenOptions: FullscreenOptions }).__fullscreenOptions)).toEqual({ navigationUI: 'hide' });
  expect(await page.evaluate(() => (window as unknown as { __videoFullscreenCalls: number }).__videoFullscreenCalls)).toBe(0);
  await expect(page.locator('html')).not.toHaveAttribute('data-dartbrain-fullscreen', 'inline');
  await toggle.click(); await expect(toggle).toHaveAttribute('data-fullscreen-mode', 'window');
});

test('toggles prefixed Safari element fullscreen and follows native browser exits', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Element.prototype, 'requestFullscreen', { value: undefined, configurable: true });
    const doc = document as Document & { webkitExitFullscreen: () => void };
    let full: Element | null = null;
    Object.defineProperty(doc, 'webkitFullscreenElement', { get: () => full });
    Object.defineProperty(doc, 'webkitFullscreenEnabled', { get: () => true });
    (Element.prototype as unknown as { webkitRequestFullscreen: () => void }).webkitRequestFullscreen = function (this: Element) {
      full = this; document.dispatchEvent(new Event('webkitfullscreenchange'));
    };
    doc.webkitExitFullscreen = () => { full = null; document.dispatchEvent(new Event('webkitfullscreenchange')); };
  });
  await page.goto('/'); await page.getByRole('button', { name: 'Spielen', exact: true }).click();
  const toggle = page.getByTestId('fullscreen'); await toggle.click();
  await expect(toggle).toHaveAttribute('data-fullscreen-mode', 'native');
  await toggle.click(); await expect(toggle).toHaveAttribute('data-fullscreen-mode', 'window');
  await toggle.click();
  await page.evaluate(() => (document as unknown as { webkitExitFullscreen: () => void }).webkitExitFullscreen());
  await expect(toggle).toHaveAttribute('aria-label', 'Full screen');
});

test('uses a reversible window-filling view if native fullscreen is unsupported', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Element.prototype, 'requestFullscreen', { value: undefined, configurable: true });
    Object.defineProperty(Element.prototype, 'webkitRequestFullscreen', { value: undefined, configurable: true });
    (HTMLVideoElement.prototype as unknown as { webkitEnterFullscreen: () => void }).webkitEnterFullscreen = () => { throw new Error('Must never open a native video player'); };
  });
  await page.goto('/'); await page.getByRole('button', { name: 'Spielen', exact: true }).click();
  const toggle = page.getByTestId('fullscreen'); await toggle.click();
  await expect(toggle).toHaveAttribute('data-fullscreen-mode', 'inline');
  await expect(toggle).toHaveAttribute('title', /Browserleisten können sichtbar bleiben/);
  await expect(page.getByRole('heading', { name: 'Spielen', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(toggle).toHaveAttribute('data-fullscreen-mode', 'window');
  await toggle.click(); await toggle.click();
  await expect(page.locator('html')).not.toHaveAttribute('data-dartbrain-fullscreen', 'inline');
});

test('falls back if the browser refuses native entry and does not report it as native fullscreen', async ({ page }) => {
  await page.addInitScript(() => { Element.prototype.requestFullscreen = () => Promise.reject(new Error('Refused')); });
  await page.goto('/'); await page.getByRole('button', { name: 'Spielen', exact: true }).click();
  const toggle = page.getByTestId('fullscreen'); await toggle.click();
  await expect(toggle).toHaveAttribute('data-fullscreen-mode', 'inline');
  await expect(page.getByRole('heading', { name: 'Spielen', exact: true })).toBeVisible();
  await toggle.click(); await expect(toggle).toHaveAttribute('data-fullscreen-mode', 'window');
});

test('handles a legacy asynchronous fullscreenerror without a Promise', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Element.prototype, 'requestFullscreen', { value: undefined, configurable: true });
    const doc = document as unknown as { webkitExitFullscreen: () => void };
    Object.defineProperty(document, 'webkitFullscreenEnabled', { get: () => true });
    doc.webkitExitFullscreen = () => {};
    (Element.prototype as unknown as { webkitRequestFullscreen: () => void }).webkitRequestFullscreen = () => { setTimeout(() => document.dispatchEvent(new Event('webkitfullscreenerror')), 0); };
  });
  await page.goto('/'); await page.getByRole('button', { name: 'Spielen', exact: true }).click();
  const toggle = page.getByTestId('fullscreen'); await toggle.click();
  await expect(toggle).toHaveAttribute('data-fullscreen-mode', 'inline');
  await toggle.click(); await expect(toggle).toHaveAttribute('data-fullscreen-mode', 'window');
});
