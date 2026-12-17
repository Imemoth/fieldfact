import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { USERS, login } from '../helpers';

const OUT = 'artifacts/v1.1/perf';
const SHOTS = 'artifacts/v1.1/screens';
const RUNS = 3;

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

async function timed(page: Page, action: () => Promise<unknown>, ready: () => Promise<unknown>): Promise<number> {
  const t0 = Date.now();
  await action();
  await ready();
  return Date.now() - t0;
}

test('terhelt pult: 36 technikus, ~200 kiszállás – napi/heti megjelenés és tengelyváltás', async ({ page }) => {
  mkdirSync(OUT, { recursive: true });
  await login(page, USERS.dispatcher);

  const rows = page.locator('ff-day-timeline [data-row-tech]');
  const dayReady = async () => {
    await expect(page.locator('ff-day-timeline')).toBeVisible();
    await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(36);
    await expect(page.locator('ff-day-timeline [data-visit-id]').first()).toBeVisible();
  };

  const day: number[] = [];
  const week: number[] = [];
  const axis: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    day.push(await timed(page, () => page.goto('/szervezes'), dayReady));
    week.push(await timed(page, () => page.getByRole('button', { name: 'Hét', exact: true }).click(), async () => {
      await expect(page.locator('ff-week-view')).toBeVisible();
      await expect(page.locator('ff-week-view a[href*="/munkalapok/"]').first()).toBeVisible();
    }));
    await page.getByRole('button', { name: 'Nap', exact: true }).click();
    await dayReady();
    const toggle = page.getByTestId('axis-toggle');
    axis.push(await timed(page, () => toggle.click(), async () => {
      await expect(page.locator('ff-day-timeline.ff-tl-v, ff-day-timeline.ff-tl-h').first()).toBeVisible();
      await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(36);
    }));
    await toggle.click(); // vissza az eredeti tengelyre
    await dayReady();
  }

  const technicians = await rows.count();
  const visitsToday = await page.locator('ff-day-timeline [data-visit-id]').count();
  await page.screenshot({ path: `${SHOTS}/terhelt-pult-1920.png` });

  await page.getByRole('button', { name: 'Hét', exact: true }).click();
  await expect(page.locator('ff-week-view a[href*="/munkalapok/"]').first()).toBeVisible();
  const visitsWeek = await page.locator('ff-week-view a[href*="/munkalapok/"]').count();
  await page.screenshot({ path: `${SHOTS}/terhelt-het-1920.png` });

  const result = {
    measuredAt: new Date().toISOString(),
    viewport: '1920x1080',
    runs: RUNS,
    technicians,
    visitsToday,
    visitsWeek,
    ms: {
      dayLoad: { values: day, median: median(day) },
      weekSwitch: { values: week, median: median(week) },
      axisSwitch: { values: axis, median: median(axis) },
    },
    note: 'Fejlesztői konténer, Firebase emulátor, headless Chrome. A dayLoad a teljes oldalbetöltést (goto) is tartalmazza.',
  };
  writeFileSync(`${OUT}/perf.json`, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
  expect(technicians).toBeGreaterThanOrEqual(36);
  // regresszió: a heti nézet nem maradhat a napi (gyorsítótárazott) részhalmazon
  expect(visitsWeek).toBeGreaterThan(visitsToday);
});
