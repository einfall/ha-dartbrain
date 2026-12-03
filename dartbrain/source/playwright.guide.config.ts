import { defineConfig } from '@playwright/test';

/** Explicit, isolated screenshot refresh for the illustrated game guide. */
export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: 'spielanleitung-capture.spec.ts',
  outputDir: 'test-results/spielanleitung',
  workers: 1,
  timeout: 240_000,
  use: {
    headless: true,
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : undefined,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
});
