/**
 * Menetidős segéd és térkép (travel-assist terv): helyszínek koordinátázása a MiniCRM oldalon,
 * majd a Térkép nézet aktív munkákkal és napi útvonallal. Hamis ORS (scripts/fake-minicrm.ts).
 */
import type { Server } from 'node:http';
import { expect, test } from '@playwright/test';
import { demoState, startFakeMiniCrm } from '../scripts/fake-minicrm';
import { localDateOf } from '../shared/src/time';
import { SHOTS, USERS, login, newContext } from './helpers';

test.describe.configure({ mode: 'serial' });
let server: Server;
test.beforeAll(async () => {
  server = await startFakeMiniCrm(demoState({ day: localDateOf(Date.now()) }));
});
test.afterAll(async () => {
  await new Promise((r) => server.close(r));
});

test('Térkép: koordinátázás után az aktív munkák jelölőként, napot választva útvonallal jelennek meg', async ({ browser }) => {
  test.setTimeout(120_000);
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  // a konténerből az OSM-csempék nem érhetők el: ne várjon rájuk a teszt
  await page.route('https://tile.openstreetmap.org/**', (r) => r.abort());
  await login(page, USERS.dispatcher);

  await page.goto('/admin/minicrm');
  const card = page.getByTestId('geo-status');
  await expect(card.getByText('Összes helyszín:')).toBeVisible();
  await card.getByTestId('geo-run').click();
  await expect(page.getByText(/Feldolgozva: \d+ megtalálva/)).toBeVisible({ timeout: 60_000 });
  await card.screenshot({ path: `${SHOTS}/map-01-koordinatak.png` });

  await page.getByRole('link', { name: 'Térkép' }).click();
  await expect(page.getByRole('heading', { name: 'Térkép' })).toBeVisible();
  await page.getByTestId('map-refresh').click();
  await expect(page.getByTestId('map-summary')).toContainText(/\d+ munka a térképen/);
  // a jelölők egy közös vászonra (canvas) rajzolódnak: a darabszámot az összesítő mutatja
  const count = async () => Number((await page.getByTestId('map-summary').locator('strong').innerText()).trim());
  await expect.poll(count).toBeGreaterThan(0);
  await expect(page.locator('.ff-map canvas.leaflet-zoom-animated')).toBeVisible();
  await expect(page.locator('.leaflet-control-attribution')).toContainText('OpenStreetMap');
  await page.screenshot({ path: `${SHOTS}/map-02-aktiv-munkak.png`, fullPage: true });

  // szűrés állapotra: az „Ütemezésre vár” kikapcsolása csökkenti (vagy nem növeli) a jelölők számát
  const before = await count();
  await page.getByTestId('map-st-unscheduled').uncheck();
  await expect.poll(count).toBeLessThanOrEqual(before);

  // egy jelölő belseje a vásznon
  await page.waitForTimeout(800);
  const at = await page.locator('.ff-map canvas').evaluate((c: HTMLCanvasElement) => {
    const { data, width, height } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
    const hit = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && data[(y * width + x) * 4 + 3] > 200;
    const r = c.getBoundingClientRect();
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (hit(x, y) && hit(x - 4, y) && hit(x + 4, y) && hit(x, y - 4) && hit(x, y + 4)) return { x: r.left + (x * r.width) / width, y: r.top + (y * r.height) / height };
    return null;
  });
  expect(at).not.toBeNull();
  await page.mouse.click(at!.x, at!.y);
  await expect(page.locator('.leaflet-popup-content a')).toBeVisible();

  await page.getByRole('button', { name: 'Ma', exact: true }).click();
  await expect(page.getByTestId('map-routes')).toBeVisible();
  await expect(page.locator('.ff-map .ff-map-num').first()).toBeVisible();
  await page.waitForTimeout(800); // a térkép illesztése animált
  await page.screenshot({ path: `${SHOTS}/map-03-napi-utvonal.png`, fullPage: true });

  // egy technikus kiválasztva: a címei sorrendben a neve alatt; kattintásra a térkép megmutatja
  await expect(page.getByTestId('map-stop')).toHaveCount(0);
  await page.getByTestId('map-routes').getByRole('button').first().click();
  await expect(page.getByTestId('map-stop').first()).toBeVisible();
  if ((await page.getByTestId('map-stop').count()) > 1) {
    await expect(page.getByTestId('map-leg').first()).toContainText('perc út');
    await expect(page.locator('.ff-map-leg-label').first()).toContainText('perc');
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${SHOTS}/map-05-menetido.png`, fullPage: true });
  }
  await page.getByTestId('map-stop').getByRole('button').first().click();
  await expect(page.locator('.leaflet-popup-content a')).toBeVisible();
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${SHOTS}/map-04-cimlista.png`, fullPage: true });
  await ctx.close();
});
