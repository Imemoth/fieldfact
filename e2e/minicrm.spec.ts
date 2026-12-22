/**
 * MiniCRM szinkron a felületen (docs/MINICRM-SYNC.md): párosítás, kézi szinkron, a szinkronizált munkalap
 * megjelenése a munkaszervezőnél és a technikus mobil feladatlistájában. Hamis MiniCRM szerverrel.
 */
import type { Server } from 'node:http';
import { expect, test } from '@playwright/test';
import { demoState, startFakeMiniCrm } from '../scripts/fake-minicrm';
import { addDays, isoWeekday, localDateOf } from '../shared/src/time';
import { SHOTS, USERS, login, newContext } from './helpers';

test.describe.configure({ mode: 'serial' });

let server: Server;
function workday(n: number) {
  let d = localDateOf(Date.now());
  let c = 0;
  while (c < n) {
    d = addDays(d, 1);
    if (isoWeekday(d) <= 5) c++;
  }
  return d;
}
const day = workday(4);

test.beforeAll(async () => {
  server = await startFakeMiniCrm(demoState({ day }));
});
test.afterAll(async () => {
  await new Promise((r) => server.close(r));
});

test('MiniCRM: admin párosít, szinkronizál; a munkalap MiniCRM-jelöléssel, ügyféllevél-küldés nélkül jelenik meg', async ({ browser }) => {
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await login(page, USERS.admin);
  await page.getByRole('link', { name: 'MiniCRM szinkron' }).click();
  await expect(page.getByRole('heading', { name: 'MiniCRM szinkron' })).toBeVisible();
  await expect(page.getByText('Még nem futott szinkron.')).toBeVisible();

  await page.getByLabel('Kovács Kristóf MiniCRM azonosítója').fill('149663');
  await page.getByRole('listitem').filter({ hasText: 'Kovács Kristóf' }).getByRole('button', { name: 'Mentés' }).click();
  await expect(page.getByText('Kovács Kristóf párosítva: MiniCRM #149663')).toBeVisible();

  await page.getByRole('button', { name: 'Szinkron most' }).click();
  // 3: két terepi teendő + a teendő nélküli (Számlázandó típusú) munkalap kiosztatlanként (315ef15)
  await expect(page.getByText(/Szinkron kész: 3 új, 0 frissült, 0 visszavonva\./)).toBeVisible();
  await expect(page.locator('.ff-callout').filter({ hasText: 'Párosításra vár:' })).toContainText('#999999');
  await expect(page.locator('tbody tr').first()).toContainText('Kézi');
  await page.screenshot({ path: `${SHOTS}/minicrm-01-szinkron-oldal.png`, fullPage: true });
  await ctx.close();

  const d = await newContext(browser);
  const dp = await d.newPage();
  await login(dp, USERS.dispatcher);
  await dp.goto('/munkalapok');
  for (const q of ['900001', '#Project-71/900001']) {
    await dp.getByLabel('Keresés').fill(q);
    await expect(dp.locator('tbody tr')).toHaveCount(1);
  }
  await dp.getByLabel('Keresés').fill('Minta utca');
  await dp.getByRole('row').filter({ hasText: 'Belaz 170001' }).getByRole('link').click();
  await expect(dp.getByText('MiniCRM · #900001')).toBeVisible();
  await expect(dp.getByRole('link', { name: 'Megnyitás a MiniCRM-ben' })).toHaveAttribute('href', /#Project-71\/900001$/);
  await expect(dp.getByRole('button', { name: /Foglalási link küldése/ })).toHaveCount(0);
  await expect(dp.locator('ff-linked-text a')).toHaveAttribute('href', /#Project-71\/900001$/);
  await expect(dp.getByText('a kapcsolattartó adatai nem kerülnek át')).toBeVisible();
  await expect(dp.locator('body')).not.toContainText('+3630');
  await dp.screenshot({ path: `${SHOTS}/minicrm-02-munkalap.png`, fullPage: true });
  await d.close();
});
