/**
 * V11-07 – kapcsolódó képernyők: munkalap-adatlap, időpontajánlás, technikus két lezárási ága,
 * rögzített gombsor vs. fókuszált mező (390×844), ügyfélfoglalás lépésjelzője, levélnézet sávja,
 * világos és sötét téma füstpróbája. Képernyőképek: artifacts/v1.1/screens/ (gitignore-olt).
 *
 * Időfüggés: a szerver a valódi időt használja, ezért az ajánlás a következő munkanaptól keres.
 */
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { db } from '../scripts/admin-env';
import { USERS, login, newContext, openMail, pdfTextFromDownload } from './helpers';

test.describe.configure({ mode: 'serial' });

const SCREENS = 'artifacts/v1.1/screens';
mkdirSync(SCREENS, { recursive: true });

/** A következő munkanap (H–P) ISO dátuma Budapest szerint. */
function nextWorkingDay(): string {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Budapest', year: 'numeric', month: '2-digit', day: '2-digit' });
  const d = new Date(`${fmt.format(new Date())}T12:00:00Z`);
  do d.setUTCDate(d.getUTCDate() + 1);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
  return d.toISOString().slice(0, 10);
}

async function setTheme(page: Page, label: 'Világos' | 'Sötét') {
  await page.getByTestId('theme-menu').click();
  await page.getByRole('menuitemradio', { name: label }).click();
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', label === 'Világos' ? 'light' : 'dark');
}

/** Munkalap létrehozása a felületen; visszaadja az azonosítót. */
async function createWorkOrder(page: Page, siteId: string, service: string, contactId?: string): Promise<string> {
  await page.goto(`/munkalapok/uj?customerId=c-pelda&siteId=${siteId}`);
  await page.getByLabel('Címzett kapcsolattartó *').selectOption(contactId ?? { index: 1 });
  await page.getByLabel('Szolgáltatás *').selectOption({ label: service });
  await page.getByRole('button', { name: 'Munkalap rögzítése' }).click();
  await expect(page.getByRole('heading', { name: /Munkalap FF-/ })).toBeVisible();
  return page.url().split('/').pop()!;
}

/** Időpontajánlás Tóth Tamásra a következő munkanaptól, a második ajánlat kijelölése és megerősítése. */
async function scheduleViaSuggestion(page: Page, opts: { pickSecond?: boolean; shot?: string } = {}) {
  const techFilter = page.getByLabel('Technikus', { exact: true });
  await expect(techFilter.locator('option', { hasText: 'Tóth Tamás' })).toHaveCount(1);
  await techFilter.selectOption({ label: 'Tóth Tamás' });
  await page.getByLabel('Ettől a naptól').fill(nextWorkingDay());
  await page.getByRole('button', { name: 'Időpontok keresése' }).click();
  const group = page.getByRole('group', { name: 'Ajánlott időpontok' });
  const slots = group.locator('button[aria-pressed]');
  await expect(slots.first()).toBeVisible();
  // napok szerint csoportosítva (napfejléc), az első ajánlat előre kijelölve, pontosan egy kijelölt
  await expect(group.getByRole('heading').first()).toBeVisible();
  await expect(slots.first()).toHaveAttribute('aria-pressed', 'true');
  await expect(group.locator('button[aria-pressed="true"]')).toHaveCount(1);
  for (const t of await slots.allInnerTexts()) expect(t).toContain('Tóth Tamás');
  let chosen = slots.first();
  if (opts.pickSecond && (await slots.count()) > 1) {
    chosen = slots.nth(1);
    await chosen.click();
    await expect(chosen).toHaveAttribute('aria-pressed', 'true');
    await expect(slots.first()).toHaveAttribute('aria-pressed', 'false');
    await expect(group.locator('button[aria-pressed="true"]')).toHaveCount(1);
  }
  const chosenTime = (await chosen.locator('.ff-slot-time').innerText()).trim();
  const confirm = page.getByTestId('slot-confirm');
  await expect(confirm).toContainText('Tóth Tamás');
  await expect(confirm).toContainText('60 perc');
  await expect(confirm).toContainText(chosenTime.replace('✓ ', ''));
  if (opts.shot) await page.screenshot({ path: opts.shot, fullPage: true });
  await page.getByRole('button', { name: 'Időpont megerősítése' }).click();
  await expect(page.locator('.toast-body', { hasText: 'Lefoglalva' }).first()).toBeVisible();
  await expect(page.locator('ff-status').first()).toHaveText('Ütemezve');
}

async function scheduledVisitId(woId: string): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const snap = await db.collection('visits').where('workOrderId', '==', woId).where('status', '==', 'scheduled').get();
    if (!snap.empty) return snap.docs[0].id;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Nincs ütemezett kiszállás: ' + woId);
}

function intersects(a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** Fókuszált mező és a lezáró gomb téglalapja nem fedi egymást (mobil, nyitott billentyűzet helyett fókusz). */
async function expectNoOverlap(page: Page, field: Locator, button: Locator) {
  await field.focus();
  await field.scrollIntoViewIfNeeded();
  await expect(field).toBeFocused();
  // fókusz alatt a gombsor nem rögzített
  await expect(page.locator('form .ff-sticky-actions')).toHaveCSS('position', 'static');
  const fb = (await field.boundingBox())!;
  const bb = (await button.boundingBox())!;
  expect(intersects(fb, bb), `fedés: mező ${JSON.stringify(fb)} – gomb ${JSON.stringify(bb)}`).toBe(false);
}

async function startVisitAsToth(browser: Browser, visitId: string) {
  const ctx = await newContext(browser, true);
  const page = await ctx.newPage();
  await login(page, USERS.toth);
  await page.goto(`/feladataim/${visitId}`);
  await expect(page.getByText('Szervizbejárat az udvar felől')).toBeVisible();
  const tel = page.getByRole('link', { name: /Hívás:/ });
  await expect(tel).toHaveAttribute('href', /^tel:\+?\d+$/);
  await page.getByRole('button', { name: 'Munka megkezdése' }).click();
  await expect(page.getByRole('heading', { name: 'Munkalap' })).toBeVisible();
  return { ctx, page };
}

let doneWoId = '';
let followWoId = '';

test('Munkalap adatlap: fejléc + következő lépés, csoportok, ajánlás napok szerint, veszélyes műveletek megerősítéssel', async ({ browser }) => {
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await login(page, USERS.dispatcher);
  doneWoId = await createWorkOrder(page, 's-pecs', 'Tűzjelző rendszer éves karbantartása (60 perc)');

  await expect(page.locator('ff-status').first()).toHaveText('Ütemezésre vár');
  const next = page.locator('section', { has: page.getByRole('heading', { name: 'Időpont kiválasztása' }) });
  await expect(next).toContainText('Következő lépés');
  for (const g of ['Helyszín', 'Kapcsolattartó', 'Feladat', 'Ütemezés', 'Előzmények']) await expect(page.getByRole('heading', { name: new RegExp(`^${g}`) }).first()).toBeVisible();
  await expect(page.getByRole('list', { name: 'Kiszállások és események időrendben' })).toContainText('Munkalap létrehozva');
  await expect(page.getByRole('heading', { name: 'Veszélyes műveletek' })).toBeVisible();

  await scheduleViaSuggestion(page, { pickSecond: true, shot: `${SCREENS}/munkalap-ajanlas-sotet-desktop.png` });
  await expect(page.getByRole('heading', { name: 'Kiszállás a technikusnál' })).toBeVisible();
  // az idővonalon megjelenik a kiszállás
  await expect(page.getByRole('list', { name: 'Kiszállások és események időrendben' })).toContainText('Kiszállás');

  // Veszélyes művelet: megerősítés nélkül nem történik semmi, Mégse visszalép
  const cancelId = await createWorkOrder(page, 's-pecs', 'Tűzjelző rendszer éves karbantartása (60 perc)');
  await page.getByRole('button', { name: 'Munkalap visszavonása' }).click();
  await expect(page.getByTestId('danger-confirm')).toContainText('Biztosan visszavonod a munkalapot?');
  await page.getByRole('button', { name: 'Mégse' }).click();
  await expect(page.getByTestId('danger-confirm')).toHaveCount(0);
  await expect(page.locator('ff-status').first()).toHaveText('Ütemezésre vár');
  await page.getByRole('button', { name: 'Munkalap visszavonása' }).click();
  await page.getByRole('button', { name: 'Igen, visszavonom a munkalapot' }).click();
  await expect(page.locator('ff-status').first()).toHaveText('Visszavonva');
  expect((await db.collection('workOrders').doc(cancelId).get()).data()?.status).toBe('cancelled');

  // Üres ajánlás: indok + következő lépés (Győr + klíma: nincs alkalmas technikus)
  await createWorkOrder(page, 's-gyor', 'Klímaberendezés szervize (90 perc)');
  await page.getByRole('button', { name: 'Időpontok keresése' }).click();
  await expect(page.getByTestId('no-slot-explanation')).toContainText('Szabó Sándor: hiányzik – Klíma és szellőzés');
  await expect(page.getByRole('button', { name: 'Későbbi napok keresése' })).toBeVisible();
  await page.getByRole('button', { name: 'Kézi kiosztásra váltok' }).click();
  await expect(page.getByRole('tab', { name: 'Kézi kiosztás' })).toHaveAttribute('aria-selected', 'true');
  await ctx.close();
});

test('Technikus – Elvégezve: „Munkalap lezárása”, lezárt munkalap, ügyfél-PDF belső megjegyzés nélkül; a gombsor nem takar mezőt', async ({ browser }) => {
  const visitId = await scheduledVisitId(doneWoId);
  const { ctx, page } = await startVisitAsToth(browser, visitId);

  // jelvények: ügyfélnek látható vs belső
  await expect(page.locator('.ff-note-public')).toContainText('Ügyfélnek látható');
  await expect(page.locator('.ff-note-internal')).toContainText('Belső, nem kerül az ügyfélhez');
  const submit = page.getByTestId('close-visit');
  await expect(submit).toHaveText('Munkalap lezárása');
  // fókusz nélkül a gombsor rögzített (sticky)
  await expect(page.locator('form .ff-sticky-actions')).toHaveCSS('position', 'sticky');

  await page.getByLabel('Elvégzett munka *').fill('V11 próba: központ és 8 érzékelő ellenőrizve, rendben.');
  await page.getByLabel('Megjegyzés az ügyfélnek').fill('V11 ügyfélnek szóló megjegyzés.');
  await page.getByLabel('Belső megjegyzés').fill('BELSO-V11: raktári alkatrész hiányzik.');
  for (const id of ['#workDone', '#customerNote', '#internalNote']) await expectNoOverlap(page, page.locator(id), submit);
  await page.screenshot({ path: `${SCREENS}/technikus-munkalap-elvegezve-sotet-mobil.png`, fullPage: true });

  await submit.click();
  await expect(page.getByTestId('visit-result')).toContainText('A munkalap lezárva');
  await expect(page.getByText('Kiszállás befejezése és újraütemezés kérése')).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('visit-result')).toContainText('A munkalap lezárva');
  await page.screenshot({ path: `${SCREENS}/technikus-lezarva-sotet-mobil.png`, fullPage: true });
  const pdf = await pdfTextFromDownload(page, () => page.getByRole('button', { name: /Munkalap PDF letöltése/ }).click());
  expect(pdf.text).toContain('V11 próba: központ és 8 érzékelő');
  expect(pdf.text).toContain('V11 ügyfélnek szóló megjegyzés.');
  expect(pdf.text).not.toContain('BELSO-V11');
  expect((await db.collection('workOrders').doc(doneWoId).get()).data()?.status).toBe('completed');
  await ctx.close();
});

test('Technikus – További kiszállás: kötelező ok, „Kiszállás befejezése és újraütemezés kérése”, a munkalap újra ütemezésre vár, nincs PDF', async ({ browser }) => {
  // új munkalap és ütemezés a munkaszervezővel
  const d = await newContext(browser);
  const dp = await d.newPage();
  await login(dp, USERS.dispatcher);
  followWoId = await createWorkOrder(dp, 's-pecs', 'Tűzjelző rendszer éves karbantartása (60 perc)');
  await scheduleViaSuggestion(dp);
  const visitId = await scheduledVisitId(followWoId);

  const { ctx, page } = await startVisitAsToth(browser, visitId);
  await page.getByLabel('Elvégzett munka *').fill('V11 próba: hibás érzékelő azonosítva, csere szükséges.');
  await page.getByLabel(/További kiszállás szükséges/).check();
  const submit = page.getByTestId('close-visit');
  await expect(submit).toHaveText('Kiszállás befejezése és újraütemezés kérése');
  // ok nélkül nem menthető
  await submit.click();
  await expect(page.getByText('Add meg, miért kell újra kimenni.')).toBeVisible();
  await expect(page.getByLabel('A további kiszállás oka *')).toHaveClass(/is-invalid/);
  expect((await db.collection('visits').doc(visitId).get()).data()?.status).toBe('in_progress');
  await page.getByLabel('A további kiszállás oka *').fill('Cserealkatrész rendelése szükséges.');
  await expectNoOverlap(page, page.locator('#followupReason'), submit);
  await page.screenshot({ path: `${SCREENS}/technikus-tovabbi-kiszallas-sotet-mobil.png`, fullPage: true });

  await submit.click();
  const result = page.getByTestId('visit-result');
  await expect(result).toContainText('A kiszállás befejeződött, a munkalap újra ütemezésre vár');
  await expect(page.getByRole('button', { name: /PDF/ })).toHaveCount(0);
  await expect(page.getByText(/munkalap lezárva/i)).toHaveCount(0);
  await page.reload();
  await expect(result).toContainText('A kiszállás befejeződött, a munkalap újra ütemezésre vár');
  await expect(page.getByRole('button', { name: /PDF/ })).toHaveCount(0);

  // A munkalap visszakerül az ütemezésre várók közé, az előzmény megmarad
  expect((await db.collection('workOrders').doc(followWoId).get()).data()?.status).toBe('unscheduled');
  await dp.goto(`/munkalapok/${followWoId}`);
  await expect(dp.locator('ff-status').first()).toHaveText('Ütemezésre vár');
  const timeline = dp.getByRole('list', { name: 'Kiszállások és események időrendben' });
  await expect(timeline).toContainText('Befejezve');
  await expect(timeline).toContainText('Cserealkatrész rendelése szükséges.');
  await expect(dp.getByRole('button', { name: 'Időpontok keresése' })).toBeVisible();
  await ctx.close();
  await d.close();
});

test('Feladataim: a következő munka kártyája (időpont, cím, objektum) és a napi lista', async ({ browser }) => {
  const d = await newContext(browser);
  const dp = await d.newPage();
  await login(dp, USERS.dispatcher);
  // a follow-up munkalapot újra ütemezzük, így Tóthnak biztosan van következő feladata
  await dp.goto(`/munkalapok/${followWoId}`);
  await scheduleViaSuggestion(dp);
  await d.close();

  const ctx = await newContext(browser, true);
  const page = await ctx.newPage();
  await login(page, USERS.toth);
  await expect(page.getByRole('heading', { name: 'Feladataim' })).toBeVisible();
  const card = page.getByRole('link', { name: /^Következő feladat: / });
  await expect(card).toBeVisible();
  await expect(card.locator('.ff-next-time')).toHaveText(/^\d{2}:\d{2}–\d{2}:\d{2}$/);
  await expect(card.locator('.ff-next-site')).not.toBeEmpty();
  await expect(card.locator('.ff-next-address')).not.toBeEmpty();
  const fs = await card.locator('.ff-next-time').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(fs).toBeGreaterThanOrEqual(28);
  await expect(page.getByRole('heading', { name: /^Ma · \d+ feladat$/ })).toBeVisible();
  await page.screenshot({ path: `${SCREENS}/technikus-feladataim-sotet-mobil.png`, fullPage: true });
  await setTheme(page, 'Világos');
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SCREENS}/technikus-feladataim-vilagos-mobil.png`, fullPage: true });
  await ctx.close();
});

test('Ügyfélfoglalás: lépésjelző Helyszín → Nap → Időpont → Megerősítés → Eredmény (390×844 és 360×800)', async ({ browser }) => {
  const d = await newContext(browser);
  const dp = await d.newPage();
  await login(dp, USERS.dispatcher);
  await createWorkOrder(dp, 's-pecs', 'Tűzjelző rendszer éves karbantartása (60 perc)', 'k-kiss');
  await dp.getByRole('button', { name: 'Foglalási link küldése' }).click();
  await expect(dp.locator('.toast-body', { hasText: 'Foglalási link elküldve' })).toBeVisible();
  await d.close();

  const ctx = await newContext(browser, true);
  const page = await ctx.newPage();
  await openMail(page, 'kiss.katalin@pelda-uzletlanc.example.test', /Időpontfoglalás/);
  const href = (await page.getByTestId('mail-link').filter({ hasText: '/foglalas/' }).first().getAttribute('href'))!;
  await page.goto(new URL(href).pathname);

  const steps = page.getByRole('navigation', { name: 'Foglalás lépései' });
  await expect(steps.getByRole('listitem')).toHaveCount(5);
  await expect(steps.getByRole('listitem')).toHaveText([/Helyszín/, /Nap/, /Időpont/, /Megerősítés/, /Eredmény/]);
  const current = steps.locator('[aria-current="step"]');
  await expect(current).toContainText('Nap');
  await expect(steps.getByRole('listitem').first()).toHaveClass(/is-done/);
  const noOverflow = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await noOverflow();
  await page.screenshot({ path: `${SCREENS}/ugyfel-foglalas-nap-sotet-mobil.png`, fullPage: true });

  await page.getByRole('group', { name: 'Nap kiválasztása' }).getByRole('button').nth(1).click();
  await expect(current).toContainText('Időpont');
  await page.getByRole('group', { name: 'Időpont kiválasztása' }).getByRole('button').first().click();
  await expect(current).toContainText('Megerősítés');
  const confirmBtn = page.getByRole('button', { name: 'Időpont megerősítése' });
  await expect(confirmBtn).toBeInViewport();
  await page.screenshot({ path: `${SCREENS}/ugyfel-foglalas-megerosites-sotet-mobil.png`, fullPage: true });

  await page.setViewportSize({ width: 360, height: 800 });
  await noOverflow();
  await expect(current).toBeVisible();
  await page.screenshot({ path: `${SCREENS}/ugyfel-foglalas-megerosites-sotet-360.png`, fullPage: true });
  await page.evaluate(() => document.documentElement.setAttribute('data-bs-theme', 'light'));
  await page.waitForTimeout(400); // a gombok színátmenete (Bootstrap .btn transition) lefusson
  await page.screenshot({ path: `${SCREENS}/ugyfel-foglalas-megerosites-vilagos-360.png`, fullPage: true });
  await page.evaluate(() => document.documentElement.setAttribute('data-bs-theme', 'dark'));
  await page.setViewportSize({ width: 390, height: 844 });

  await confirmBtn.click();
  await expect(page.getByTestId('booking-success')).toContainText('Köszönjük, az időpontot lefoglaltuk');
  await expect(current).toContainText('Eredmény');
  await expect(page.getByTestId('current-booking')).toBeVisible();
  await page.screenshot({ path: `${SCREENS}/ugyfel-foglalas-eredmeny-sotet-mobil.png`, fullPage: true });
  await ctx.close();
});

test('Levélnézet: állandó tesztfelület-sáv és eltérő keret', async ({ browser }) => {
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await page.goto('/fejleszto/levelek');
  const banner = page.getByTestId('test-banner');
  await expect(banner).toHaveText('Tesztfelület – a levelek nem kerülnek kézbesítésre');
  await expect(page.locator('.ff-test-surface')).toBeVisible();
  await expect(page.locator('.ff-test-surface')).toHaveCSS('border-top-style', 'dashed');
  await page.getByRole('button').filter({ hasText: /Időpontfoglalás|Munkalap lezárva/ }).first().click();
  await expect(page.getByTestId('mail-to')).toBeVisible();
  await expect(banner).toBeVisible();
  await page.screenshot({ path: `${SCREENS}/levelnezet-sotet-desktop.png`, fullPage: true });
  await page.evaluate(() => document.documentElement.setAttribute('data-bs-theme', 'light'));
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SCREENS}/levelnezet-vilagos-desktop.png`, fullPage: true });
  await ctx.close();
});

test('Világos és sötét téma: füstpróba és képernyőképek (asztali 1440×900 és mobil 390×844)', async ({ browser }) => {
  const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
  for (const mobile of [false, true]) {
    const size = mobile ? 'mobil' : 'desktop';
    const ctx = await newContext(browser, mobile);
    const page = await ctx.newPage();
    await page.goto('/belepes');
    await expect(page.getByRole('heading', { name: 'Belépés munkatársaknak' })).toBeVisible();
    await page.screenshot({ path: `${SCREENS}/belepes-sotet-${size}.png`, fullPage: true });
    await login(page, USERS.dispatcher);
    for (const theme of ['Világos', 'Sötét'] as const) {
      const t = theme === 'Világos' ? 'vilagos' : 'sotet';
      await setTheme(page, theme);
      await expect(page.locator('body')).toHaveCSS('background-color', rgb(theme === 'Világos' ? '#F1F5F7' : '#0C151C'));
      const pages: [string, string, string][] = [
        ['/munkalapok', 'Munkalapok', 'munkalapok'],
        [`/munkalapok/${followWoId}`, 'Munkalap FF-', 'munkalap-adatlap'],
        [`/munkalapok/${doneWoId}`, 'Munkalap FF-', 'munkalap-lezart'],
        ['/ugyfelek', 'Ügyfelek', 'ugyfelek'],
        ['/objektumok/s-pecs', 'Példa Üzletlánc – Pécs, Belváros', 'objektum'],
        ['/technikusok', 'Technikusok', 'technikusok'],
        ['/nincs-ilyen-oldal', 'Nincs jogosultságod ehhez az oldalhoz', 'nem-talalhato'],
      ];
      for (const [url, heading, name] of pages) {
        await page.goto(url);
        await expect(page.getByRole('heading', { level: 1, name: heading }).first()).toBeVisible();
        await expect(page.locator('html')).toHaveAttribute('data-bs-theme', theme === 'Világos' ? 'light' : 'dark');
        // a kártyák a téma felületszínét használják (nincs beégetett világos háttér sötétben)
        const card = page.locator('.ff-card').first();
        if (await card.count()) await expect(card).toHaveCSS('background-color', rgb(theme === 'Világos' ? '#FFFFFF' : '#14232B'));
        await page.waitForTimeout(400);
        await page.screenshot({ path: `${SCREENS}/${name}-${t}-${size}.png`, fullPage: true });
      }
    }
    await ctx.close();
  }
  // admin oldalak
  const actx = await newContext(browser);
  const ap = await actx.newPage();
  await login(ap, USERS.admin);
  for (const theme of ['Világos', 'Sötét'] as const) {
    await setTheme(ap, theme);
    for (const [url, name] of [['/admin/munkatarsak', 'admin-munkatarsak'], ['/admin/beallitasok', 'admin-beallitasok']]) {
      await ap.goto(url);
      await expect(ap.getByRole('heading', { level: 1 })).toBeVisible();
      await ap.screenshot({ path: `${SCREENS}/${name}-${theme === 'Világos' ? 'vilagos' : 'sotet'}-desktop.png`, fullPage: true });
    }
  }
  await actx.close();
});
