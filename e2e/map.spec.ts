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
  const markers = page.locator('.ff-map path.leaflet-interactive');
  await expect.poll(() => markers.count()).toBeGreaterThan(0);
  await expect(page.locator('.leaflet-control-attribution')).toContainText('OpenStreetMap');
  await page.screenshot({ path: `${SHOTS}/map-02-aktiv-munkak.png`, fullPage: true });

  // szűrés állapotra: az „Ütemezésre vár” kikapcsolása csökkenti (vagy nem növeli) a jelölők számát
  const before = await markers.count();
  await page.getByTestId('map-st-unscheduled').uncheck();
  await expect.poll(() => markers.count()).toBeLessThanOrEqual(before);

  await markers.first().click({ force: true });
  await expect(page.locator('.leaflet-popup-content a')).toBeVisible();

  await page.getByRole('button', { name: 'Ma', exact: true }).click();
  await expect(page.getByTestId('map-routes')).toBeVisible();
  await expect(page.locator('.ff-map .ff-map-num').first()).toBeVisible();
  await page.waitForTimeout(800); // a térkép illesztése animált
  await page.screenshot({ path: `${SHOTS}/map-03-napi-utvonal.png`, fullPage: true });
  await ctx.close();
});
