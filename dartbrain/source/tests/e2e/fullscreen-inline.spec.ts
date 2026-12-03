import { expect } from '@playwright/test';
import { test } from './dartbrain-fixtures';

test('uses whole-document native fullscreen on an iPad identity when the API is available', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'platform', { get: () => 'MacIntel' });
    Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 });
    const state = window as unknown as { __fullscreenRoot?: string; __fullscreenOptions?: FullscreenOptions; __fullscreenHadActivation?: boolean; __videoFullscreenCalls: number };
    state.__videoFullscreenCalls = 0;
    let full: Element | null = null;
    Object.defineProperty(document, 'fullscreenElement', { get: () => full });
    Object.defineProperty(document, 'fullscreenEnabled', { get: () => true });
    Element.prototype.requestFullscreen = function (options) {
      state.__fullscreenRoot = this.tagName; state.__fullscreenOptions = options;
      state.__fullscreenHadActivation = navigator.userActivation.isActive;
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
  expect(await page.evaluate(() => (window as unknown as { __fullscreenHadActivation: boolean }).__fullscreenHadActivation)).toBe(true);
  expect(await page.evaluate(() => (window as unknown as { __videoFullscreenCalls: number }).__videoFullscreenCalls)).toBe(0);
  await expect(page.locator('html')).not.toHaveAttribute('data-dartbrain-fullscreen', 'inline');
  await expect(page.getByRole('dialog', { name: 'Ohne Safari-Adressleiste' })).not.toBeVisible();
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

test('explains the Home Screen option and labels the reversible expanded view honestly', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    Object.defineProperty(Element.prototype, 'requestFullscreen', { value: undefined, configurable: true });
    Object.defineProperty(Element.prototype, 'webkitRequestFullscreen', { value: undefined, configurable: true });
    (HTMLVideoElement.prototype as unknown as { webkitEnterFullscreen: () => void }).webkitEnterFullscreen = () => { throw new Error('Must never open a native video player'); };
  });
  await page.goto('/'); await page.getByRole('button', { name: 'Spielen', exact: true }).click();
  await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute('content', 'yes');
  await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute('content', 'DartBrain');
  const toggle = page.getByTestId('fullscreen');
  await expect(toggle).toHaveAttribute('aria-label', 'Spielansicht vergrößern');
  await toggle.click();
  await expect(toggle).toHaveAttribute('data-fullscreen-mode', 'inline');
  await expect(toggle).toHaveAttribute('aria-label', 'Spielansicht verkleinern');
  await expect(toggle).toHaveAttribute('title', /Browserleisten können sichtbar bleiben/);
  const help = page.getByRole('dialog', { name: 'Ohne Safari-Adressleiste' });
  await expect(help).toBeVisible();
  await expect(help).toContainText('direkten DartBrain-Link');
  await expect(help).toContainText('Home Assistant eingebettet');
  await expect(help).toContainText('Als Web-App öffnen');
  await expect(help).toHaveCSS('opacity', '1');
  await page.screenshot({ path: testInfo.outputPath('safari-fullscreen-help-mobile.png'), fullPage: true, animations: 'disabled' });
  await help.getByRole('button', { name: 'Spielansicht verwenden' }).click();
  await expect(page.getByRole('heading', { name: 'Spielen', exact: true })).toBeVisible();
  await toggle.click();
  await expect(toggle).toHaveAttribute('data-fullscreen-mode', 'window');
  await toggle.click();
  await expect(help).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(toggle).toHaveAttribute('data-fullscreen-mode', 'window');
  await expect(help).not.toBeVisible();
  await expect(page.locator('html')).not.toHaveAttribute('data-dartbrain-fullscreen', 'inline');
});

test('falls back if the browser refuses native entry and does not report it as native fullscreen', async ({ page }) => {
  await page.addInitScript(() => { Element.prototype.requestFullscreen = () => Promise.reject(new Error('Refused')); });
  await page.goto('/'); await page.getByRole('button', { name: 'Spielen', exact: true }).click();
  const toggle = page.getByTestId('fullscreen'); await toggle.click();
  await expect(toggle).toHaveAttribute('data-fullscreen-mode', 'inline');
  const help = page.getByRole('dialog', { name: 'Ohne Safari-Adressleiste' });
  await expect(help).toBeVisible();
  await help.getByRole('button', { name: 'Spielansicht verwenden' }).click();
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
  await page.getByRole('dialog', { name: 'Ohne Safari-Adressleiste' }).getByRole('button', { name: 'Spielansicht verwenden' }).click();
  await toggle.click(); await expect(toggle).toHaveAttribute('data-fullscreen-mode', 'window');
});

for (const mode of ['apple-flag', 'display-mode'] as const) {
  test(`does not repeat installation guidance in a simulated standalone web app (${mode})`, async ({ page }) => {
    await page.addInitScript((standaloneMode) => {
      Object.defineProperty(Element.prototype, 'requestFullscreen', { value: undefined, configurable: true });
      Object.defineProperty(Element.prototype, 'webkitRequestFullscreen', { value: undefined, configurable: true });
      if (standaloneMode === 'apple-flag') Object.defineProperty(navigator, 'standalone', { value: true });
      else {
        const matchMedia = window.matchMedia.bind(window);
        window.matchMedia = (query) => {
          const result = matchMedia(query);
          if (query === '(display-mode: standalone)') Object.defineProperty(result, 'matches', { value: true });
          return result;
        };
      }
    }, mode);
    await page.goto('/'); await page.getByRole('button', { name: 'Spielen', exact: true }).click();
    const toggle = page.getByTestId('fullscreen'); await toggle.click();
    await expect(toggle).toHaveAttribute('data-fullscreen-mode', 'inline');
    await expect(toggle).toHaveAttribute('aria-label', 'Spielansicht verkleinern');
    await expect(page.getByRole('dialog', { name: 'Ohne Safari-Adressleiste' })).not.toBeVisible();
    await toggle.click(); await expect(toggle).toHaveAttribute('data-fullscreen-mode', 'window');
  });
}

for (const mode of ['apple-flag', 'display-mode'] as const) {
  test(`avoids native exit chrome when a standalone web app offers native fullscreen (${mode})`, async ({ page }) => {
    await page.addInitScript(standaloneMode => {
      if (standaloneMode === 'apple-flag') Object.defineProperty(navigator, 'standalone', { value: true });
      else {
        const original = window.matchMedia.bind(window);
        window.matchMedia = query => {
          const result = original(query);
          if (query === '(display-mode: standalone)') Object.defineProperty(result, 'matches', { value: true });
          return result;
        };
      }
      Object.defineProperty(document, 'fullscreenEnabled', { value: true });
      Element.prototype.requestFullscreen = () => { throw new Error('Already standalone: native fullscreen would add browser exit chrome'); };
    }, mode);
    await page.goto('/');
    const toggle = page.getByTestId('fullscreen');
    await expect(toggle).toHaveAttribute('aria-label', 'Spielansicht vergrößern');
    await toggle.click();
    await expect(toggle).toHaveAttribute('data-fullscreen-mode', 'inline');
    await expect(page.getByRole('dialog', { name: 'Ohne Safari-Adressleiste' })).not.toBeVisible();
    await toggle.click(); await expect(toggle).toHaveAttribute('data-fullscreen-mode', 'window');
  });
}

test('can leave an existing native fullscreen session in a standalone app', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'standalone', { value: true });
    let active = true;
    Object.defineProperty(document, 'fullscreenElement', { get: () => active ? document.documentElement : null });
    document.exitFullscreen = () => { active = false; document.dispatchEvent(new Event('fullscreenchange')); return Promise.resolve(); };
    Element.prototype.requestFullscreen = () => { throw new Error('Must not reenter native mode'); };
  });
  await page.goto('/');
  const toggle = page.getByTestId('fullscreen');
  await expect(toggle).toHaveAttribute('aria-label', 'Leave full screen');
  await toggle.click(); await expect(toggle).toHaveAttribute('data-fullscreen-mode', 'window');
  await toggle.click(); await expect(toggle).toHaveAttribute('data-fullscreen-mode', 'inline');
});

test('retains the native fullscreen route inside an installed parent application frame', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'standalone', { value: true });
    let full: Element | null = null;
    Object.defineProperty(document, 'fullscreenElement', { get: () => full });
    Object.defineProperty(document, 'fullscreenEnabled', { value: true });
    Element.prototype.requestFullscreen = function () { full = this; document.dispatchEvent(new Event('fullscreenchange')); return Promise.resolve(); };
    document.exitFullscreen = () => { full = null; document.dispatchEvent(new Event('fullscreenchange')); return Promise.resolve(); };
  });
  await page.route('**/standalone-host', route => route.fulfill({ contentType: 'text/html', body: '<iframe src="/" allow="fullscreen" allowfullscreen style="width:100%;height:800px"></iframe>' }));
  await page.goto('/standalone-host');
  const toggle = page.frameLocator('iframe').getByTestId('fullscreen');
  await expect(toggle).toHaveAttribute('aria-label', 'Full screen');
  await toggle.click(); await expect(toggle).toHaveAttribute('data-fullscreen-mode', 'native');
});
