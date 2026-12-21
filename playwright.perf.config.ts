import { defineConfig, devices } from '@playwright/test';

/**
 * Terhelési mérés (npm run test:perf): a `seed:load` adathalmazon (36 technikus, ~200 kiszállás)
 * méri a napi és heti nézet megjelenését és a tengelyváltást. Eredmény: artifacts/v1.1/perf/perf.json.
 * A számok tájékoztató jellegűek (fejlesztői gép, helyi Supabase); a próba csak a működést és a teljes megjelenést követeli meg.
 */
const executablePath = process.env.CHROME_PATH || undefined;

export default defineConfig({
  testDir: 'e2e/perf',
  timeout: 180_000,
  expect: { timeout: 30_000 },
  workers: 1,
  retries: 0,
  reporter: [['list']],
  globalSetup: './e2e/perf/global-setup.ts',
  webServer: { command: 'npm run serve', url: 'http://localhost:5000', reuseExistingServer: true },
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5000',
    locale: 'hu-HU',
    timezoneId: 'Europe/Budapest',
    trace: 'off',
    viewport: { width: 1920, height: 1080 },
    launchOptions: { executablePath },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1920, height: 1080 }, launchOptions: { executablePath } } }],
});
