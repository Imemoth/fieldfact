/**
 * V11-08/09 – szélső esetek és minőség: rövid esemény, hosszú név, óraátállítási hét, munkaidőn kívüli
 * blokk, üres állapot; öt képernyőméret, nagyítás (200%), kontraszt (axe-core), billentyűzetes fókusz.
 * Képernyőképek: artifacts/v1.1/screens/.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { db } from '../scripts/admin-env';
import { zonedMs } from '../shared/src/time';
import { USERS, login } from './helpers';
import { V11_SHOTS, openBoard, setTheme, todayIso } from './v11-helpers';

test.describe.configure({ mode: 'serial' });

const UNIT_H = 48;

async function dispatcherPage(browser: Browser, width = 1440, height = 900, extra: Record<string, unknown> = {}): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width, height }, locale: 'hu-HU', timezoneId: 'Europe/Budapest', ...extra });
  const page = await ctx.newPage();
  await login(page, USERS.dispatcher);
  return page;
}

/** Közvetlen demó-kiszállás a megjelenítési próbákhoz (a foglalási szabályokat a szerveroldali tesztek fedik). */
async function seedVisit(id: string, techId: string, techName: string, date: string, time: string, minutesLong: number, siteName: string) {
  const start = zonedMs(date, time);
  const snap = {
    customerName: 'Példa Üzletlánc Kft.', siteName, siteAddress: '7621 Pécs, Minta utca 1.', postalCode: '7621', accessNotes: '',
    serviceName: 'Tűzjelző rendszer éves karbantartása', durationMinutes: minutesLong, travelBufferMinutes: 30, requiredSkillIds: ['fire'],
    contactName: 'Kiss Katalin', contactEmail: 'kiss.katalin@pelda-uzletlanc.example.test', description: 'Megjelenítési próba.',
  };
  await db.collection('workOrders').doc(`wo-${id}`).set({
    number: `FF-T-${id.slice(-4)}`, status: 'scheduled', customerId: 'c-pelda', siteId: 's-pecs', serviceId: 'fire-maintenance', contactId: 'k-kiss', snapshot: snap,
    activeVisitId: id, activeVisitStart: new Date(start), activeTechnicianId: techId, activeTechnicianName: techName, accessTechnicianIds: [techId], visitCount: 1, createdBy: 'u-dispatcher',
  });
  await db.collection('visits').doc(id).set({
    workOrderId: `wo-${id}`, workOrderNumber: `FF-T-${id.slice(-4)}`, siteId: 's-pecs', customerId: 'c-pelda', postalCode: '7621',
    technicianId: techId, technicianName: techName, start: new Date(start), end: new Date(start + minutesLong * 60_000),
    travelBufferMinutes: 30, localDate: date, status: 'scheduled', outcome: null, startedAt: null, finishedAt: null, workDone: null,
    customerNote: null, internalNote: null, followupReason: null, snapshot: snap, previousVisits: [], createdAt: new Date(),
  });
}

test('Szélső esetek: rövid esemény, hosszú név, óraátállítási hét, munkaidőn kívüli blokk, üres állapot', async ({ browser }) => {
  await seedVisit('v-dst-0329', 'u-toth', 'Tóth Tamás', '2027-03-29', '10:30', 60, 'Példa Üzletlánc – Pécs, Belváros');
  await seedVisit('v-late-0330', 'u-toth', 'Tóth Tamás', '2027-03-30', '19:30', 60, 'Késői riasztás – Pécs, Belváros');
  const page = await dispatcherPage(browser);

  // rövid (15 perces) esemény: pontosan fél egység, a kártya kattintható
  const tomorrow = new Date(`${todayIso()}T12:00:00Z`);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  await openBoard(page, tomorrow.toISOString().slice(0, 10));
  const short = page.locator('[data-visit-id="v-v11-kovacs-4"]');
  await short.scrollIntoViewIfNeeded();
  expect(Math.round((await short.boundingBox())!.width)).toBe(UNIT_H / 2);
  await expect(short).toHaveAttribute('aria-label', /09:00–09:15/);
  await short.click();
  await expect(page.getByTestId('visit-detail')).toContainText('Riasztó gyorsellenőrzés');
  await page.keyboard.press('Escape');

  // hosszú objektumnév: a kártya levágja, a teljes név a címkében / részletpanelen
  await openBoard(page, todayIso());
  await page.screenshot({ path: `${V11_SHOTS}/szelso-rovid-hosszu-1440.png` });

  // óraátállítási hét (2027. március 22–28.): hétfői kezdés, a DST utáni hétfőn is 2 egység a 60 perc
  await openBoard(page, '2027-03-29');
  const dst = page.locator('[data-visit-id="v-dst-0329"]');
  await dst.scrollIntoViewIfNeeded();
  expect(Math.round((await dst.boundingBox())!.width)).toBe(2 * UNIT_H);
  await page.getByRole('button', { name: 'Hét', exact: true }).click();
  await page.getByLabel('Dátum').fill('2027-03-25');
  await expect(page.getByRole('heading', { name: '2027. 03. 22. – 2027. 03. 28.' })).toBeVisible();
  await expect(page.locator('.ff-week thead th').nth(7)).toContainText(/vasárnap/i);
  await page.screenshot({ path: `${V11_SHOTS}/szelso-dst-het-1440.png` });

  // munkaidőn kívüli (19:30–20:30) kiszállás: az ablak kibővül, a kártya látszik
  await page.getByRole('button', { name: 'Nap', exact: true }).click();
  await page.getByLabel('Dátum').fill('2027-03-30');
  const late = page.locator('[data-visit-id="v-late-0330"]');
  await late.scrollIntoViewIfNeeded();
  await expect(late).toBeVisible();
  await expect(page.locator('.ff-tl-tick-label', { hasText: '20:00' })).toHaveCount(1);
  expect(Math.round((await late.boundingBox())!.width)).toBe(2 * UNIT_H);
  await page.screenshot({ path: `${V11_SHOTS}/szelso-munkaidon-kivul-1440.png` });

  // üres állapot: szűrés, amelynek nincs technikusa
  await page.getByLabel('Terület', { exact: true }).selectOption({ label: 'Győr' });
  await page.getByLabel('Technikus', { exact: true }).selectOption({ label: 'Tóth Tamás' });
  await expect(page.getByText('Nincs a szűrésnek megfelelő technikus.')).toBeVisible();
  await page.getByRole('button', { name: 'Szűrők törlése' }).click();
  await page.context().close();
});

const SIZES: [number, number][] = [[1366, 768], [1920, 1080], [768, 1024], [390, 844], [360, 800]];

test('Öt képernyőméret mindkét témában: nincs oldalszintű vízszintes túlcsordulás; képernyőképek', async ({ browser }) => {
  for (const [w, h] of SIZES) {
    const mobile = w < 768;
    const page = await dispatcherPage(browser, w, h, mobile ? { isMobile: true, hasTouch: true } : {});
    await openBoard(page, todayIso());
    for (const theme of ['Sötét', 'Világos'] as const) {
      await setTheme(page, theme);
      await page.waitForTimeout(450);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${w}×${h} ${theme}`).toBeLessThanOrEqual(1);
      await page.screenshot({ path: `${V11_SHOTS}/meret-naptar-${theme === 'Sötét' ? 'sotet' : 'vilagos'}-${w}x${h}.png` });
    }
    await page.getByRole('button', { name: 'Függőleges' }).click();
    await page.screenshot({ path: `${V11_SHOTS}/meret-naptar-vilagos-fuggoleges-${w}x${h}.png` });
    await page.getByRole('button', { name: 'Hét', exact: true }).click();
    await page.screenshot({ path: `${V11_SHOTS}/meret-het-vilagos-${w}x${h}.png` });
    await page.getByRole('button', { name: 'Nap', exact: true }).click();
    await page.getByRole('button', { name: 'Vízszintes' }).click();
    await setTheme(page, 'Sötét');
    await page.context().close();
  }
});

test('Nagyítás 200% (1366×768 → 683×384 CSS px): a kezelőszervek elérhetők, nincs oldalszintű túlcsordulás', async ({ browser }) => {
  for (const zoom of [1.25, 2]) {
    const page = await dispatcherPage(browser, Math.round(1366 / zoom), Math.round(768 / zoom), { deviceScaleFactor: zoom });
    await openBoard(page, todayIso());
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `zoom ${zoom}`).toBeLessThanOrEqual(1);
    for (const name of ['Nap', 'Hét', 'Ma']) await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
    await expect(page.getByLabel('Dátum')).toBeVisible();
    await page.screenshot({ path: `${V11_SHOTS}/nagyitas-${Math.round(zoom * 100)}.png` });
    await page.context().close();
  }
});

test('Kontraszt és akadálymentesség (axe-core, WCAG 2 AA) mindkét témában; billentyűzetes fókusz látható', async ({ browser }) => {
  const page = await dispatcherPage(browser);
  const pages = ['/szervezes', '/munkalapok', '/technikusok'];
  const report: Record<string, unknown> = {};
  for (const theme of ['Sötét', 'Világos'] as const) {
    for (const url of pages) {
      await page.goto(url);
      await expect(page.locator('ff-header')).toBeVisible();
      await setTheme(page, theme);
      await page.waitForTimeout(500);
      const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
      const serious = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
      report[`${theme} ${url}`] = serious.map((v) => ({ id: v.id, nodes: v.nodes.slice(0, 3).map((n) => n.target.join(' ')) }));
      expect(serious.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`), `${theme} ${url}`).toEqual([]);
    }
  }
  // billentyűzet: Tab-bal elérhető kártya, látható fókuszjelzés
  await setTheme(page, 'Sötét');
  await openBoard(page, todayIso());
  const card = page.locator('[data-visit-id="v-v11-kovacs-2"]');
  await card.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(card).toBeFocused();
  const outline = await card.evaluate((el) => getComputedStyle(el).outlineStyle);
  expect(outline).not.toBe('none');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('visit-detail')).toBeVisible();
  await page.context().close();
});
