import { defineConfig, devices } from '@playwright/test';

/**
 * Böngészős próbák a futó emulátorokon (npm run test:e2e).
 * Saját Chrome használatához: CHROME_PATH=/usr/bin/google-chrome npm run test:e2e
 * (alapból a `npx playwright install chromium` által telepített böngészőt használja).
 */
const executablePath = process.env.CHROME_PATH || undefined;

export default defineConfig({
  testDir: 'e2e',
  testIgnore: ['perf/**'], // terhelési mérés külön: npm run test:perf
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  globalSetup: './e2e/global-setup.ts',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5000',
    locale: 'hu-HU',
    timezoneId: 'Europe/Budapest',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: { executablePath },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], launchOptions: { executablePath } } }],
});
