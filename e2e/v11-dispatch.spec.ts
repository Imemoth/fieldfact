/**
 * V11-01…06 – munkaszervezői naptár: geometria mindkét tengelyen, téma × irány négy kombinációja,
 * Rendszer mód élőben, személyes beállítások (újratöltés, kilépés, két felhasználó, sérült tároló,
 * visszaállítás), nap–hét–nap, szűrők, kiosztás billentyűzettel / húzással / koppintással, áthelyezés,
 * hibaágak (ütközés, érvénytelen állapot, bizonytalan hálózat), nem áthelyezhető kiszállás, fókusz.
 *
 * A szerver a valódi időt használja: a foglalások a 2–4. munkanapra esnek, hogy ne ütközzenek a többi
 * spec (demo-flow, v11-screens) következő munkanapi foglalásaival.
 */
import { expect, test, type Page } from '@playwright/test';
import { USERS, login, newContext } from './helpers';
import { V11_SHOTS, createWorkOrder, logout, openBoard, setTheme, todayIso, workingDayAhead } from './v11-helpers';

test.describe.configure({ mode: 'serial' });

const UNIT_H = 48; // 30 perc vízszintesen (px)
const UNIT_V = 36; // 30 perc függőlegesen (px)
const PREFS_KEY = 'fieldfact.prefs.v1.u-dispatcher';

async function cardBox(page: Page, visitId: string) {
  const card = page.locator(`[data-visit-id="${visitId}"]`);
  await expect(card).toBeVisible();
  await card.scrollIntoViewIfNeeded();
  return (await card.boundingBox())!;
}

test('Alapértelmezés világos OS mellett is sötét + vízszintes; 10:30 + 60 perc = pontosan 2 egység mindkét tengelyen; „most” csak ma', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light', locale: 'hu-HU', timezoneId: 'Europe/Budapest' });
  const page = await ctx.newPage();
  await login(page, USERS.dispatcher);
  await expect(page).toHaveURL(/szervezes/);
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'dark');
  await expect(page.locator('ff-day-timeline')).toHaveClass(/ff-tl-h/);
  // seed: Szabó Sándor ma 10:30–11:30 (rögzített, 60 perces)
  let b = await cardBox(page, 'v-v11-szabo-1');
  expect(Math.round(b.width)).toBe(2 * UNIT_H);
  await expect(page.locator('[data-visit-id="v-v11-szabo-1"]')).toHaveAttribute('aria-label', /10:30–11:30, Szabó Sándor, /);
  await page.getByRole('button', { name: 'Függőleges' }).click();
  await expect(page.locator('ff-day-timeline')).toHaveClass(/ff-tl-v/);
  b = await cardBox(page, 'v-v11-szabo-1');
  expect(Math.round(b.height)).toBe(2 * UNIT_V);
  // sűrűség: a keresztirányú méret változik, az időtartam nem
  await page.getByRole('button', { name: 'Sűrűség: Részletes' }).click();
  expect(Math.round((await cardBox(page, 'v-v11-szabo-1')).height)).toBe(2 * UNIT_V);
  await page.getByRole('button', { name: 'Sűrűség: Kompakt' }).click();
  expect(Math.round((await cardBox(page, 'v-v11-szabo-1')).height)).toBe(2 * UNIT_V);
  await page.getByRole('button', { name: 'Sűrűség: Normál' }).click();
  // a „most” jelölés csak a mai napon látszik (ha az idő az ablakon belül van)
  const nowCount = await page.getByTestId('now-label').count();
  await page.getByRole('button', { name: 'Következő nap' }).click();
  await expect(page.getByTestId('now-label')).toHaveCount(0);
  await page.getByRole('button', { name: 'Előző nap' }).click();
  await expect(page.getByTestId('now-label')).toHaveCount(nowCount);
  await page.getByRole('button', { name: 'Vízszintes' }).click();
  await ctx.close();
});

test('Téma × irány: mind a négy kombináció, Rendszer mód élőben követi az OS-t; képernyőképek', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', locale: 'hu-HU', timezoneId: 'Europe/Budapest' });
  const page = await ctx.newPage();
  await login(page, USERS.dispatcher);
  await openBoard(page);
  const combos: [('Sötét' | 'Világos'), ('Vízszintes' | 'Függőleges'), string][] = [
    ['Sötét', 'Vízszintes', 'dark-h'],
    ['Sötét', 'Függőleges', 'dark-v'],
    ['Világos', 'Függőleges', 'light-v'],
    ['Világos', 'Vízszintes', 'light-h'],
  ];
  for (const [theme, axis, name] of combos) {
    await setTheme(page, theme);
    await page.getByRole('button', { name: axis, exact: true }).click();
    await expect(page.locator('ff-day-timeline')).toHaveClass(axis === 'Vízszintes' ? /ff-tl-h/ : /ff-tl-v/);
    await page.waitForTimeout(450); // gombszín-átmenet a képhez
    await page.screenshot({ path: `${V11_SHOTS}/naptar-nap-${name}-1440.png` });
  }
  // Rendszer: az OS sémáját élőben követi
  await setTheme(page, 'Rendszer');
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'dark');
  await setTheme(page, 'Sötét');
  await ctx.close();
});

test('Személyes beállítások: újratöltés, kilépés, másik munkaszervező ugyanabban a böngészőben, sérült tároló, visszaállítás', async ({ browser }) => {
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await login(page, USERS.dispatcher);
  await openBoard(page);
  await setTheme(page, 'Világos');
  await page.getByRole('button', { name: 'Függőleges' }).click();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'light');
  await expect(page.locator('ff-day-timeline')).toHaveClass(/ff-tl-v/);
  const stored = await page.evaluate((k) => localStorage.getItem(k), PREFS_KEY);
  expect(JSON.parse(stored!)).toMatchObject({ v: 1, prefs: { theme: 'light', axis: 'vertical' } });

  // kilépés: a belépőoldal az alapértelmezett sötét témában
  await logout(page);
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'dark');
  // másik munkaszervező ugyanabban a böngészőben: sötét + vízszintes (nem örökli az előző értékét)
  await login(page, USERS.kovacs);
  await openBoard(page);
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'dark');
  await expect(page.locator('ff-day-timeline')).toHaveClass(/ff-tl-h/);
  await logout(page);
  // vissza az első felhasználóhoz: megmaradt a saját beállítása
  await login(page, USERS.dispatcher);
  await openBoard(page);
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'light');
  await expect(page.locator('ff-day-timeline')).toHaveClass(/ff-tl-v/);

  // sérült tárolt érték → alapértékek, hiba nélkül
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.evaluate((k) => localStorage.setItem(k, '{"v":1,"prefs":{"theme":"neon",'), PREFS_KEY);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'dark');
  await expect(page.locator('ff-day-timeline')).toHaveClass(/ff-tl-h/);
  expect(errors).toEqual([]);

  // visszaállítás
  await setTheme(page, 'Világos');
  await page.getByTestId('theme-menu').click();
  await page.getByRole('menuitem', { name: 'Megjelenés visszaállítása' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'dark');
  expect(await page.evaluate((k) => localStorage.getItem(k), PREFS_KEY)).toBeNull();
  await ctx.close();
});

test('Nap–hét–nap: a heti nézetben nincs irányváltó, a napfejléc a napi nézetre lép, az irány megmarad', async ({ browser }) => {
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await login(page, USERS.dispatcher);
  await openBoard(page, todayIso());
  await page.getByRole('button', { name: 'Függőleges' }).click();
  await page.getByRole('button', { name: 'Hét', exact: true }).click();
  await expect(page.getByRole('table', { name: 'Heti naptár' })).toBeVisible();
  await expect(page.getByTestId('axis-toggle')).toHaveCount(0);
  // hétfői hétkezdés
  await expect(page.locator('.ff-week thead th').nth(1)).toContainText(/hétfő/i);
  await page.screenshot({ path: `${V11_SHOTS}/naptar-het-sotet-1440.png` });
  const target = workingDayAhead(1);
  await page.getByLabel('Dátum').fill(target);
  const label = new RegExp(`Napi nézet: ${target.replaceAll('-', '. ')}\\.`);
  await page.getByRole('button', { name: label }).click();
  await expect(page.locator('ff-day-timeline')).toHaveClass(/ff-tl-v/);
  await expect(page.getByLabel('Dátum')).toHaveValue(target);
  await page.getByRole('button', { name: 'Vízszintes' }).click();
  await ctx.close();
});

test('Szűrők: a terület a naptárt és a várólistát (irányítószám) szűri, a technikusszűrő a kiosztatlan munkát nem rejti el; törlés', async ({ browser }) => {
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await login(page, USERS.dispatcher);
  // saját pécsi munka (a seed riasztóhibáját az elfogadási próba már kiosztja)
  const wo = await createWorkOrder(page, 's-pecs-2', 'Riasztóhiba elhárítása (60 perc)');
  await openBoard(page, todayIso());
  const queueJob = page.locator(`[data-job-id="${wo.id}"]`);
  await expect(page.locator('[data-row-tech="u-toth"]')).toBeVisible();
  const allRows = await page.locator('[data-row-tech]').count(); // más spec új munkatársat is felvehet
  await page.getByLabel('Terület', { exact: true }).selectOption({ label: 'Budapest' });
  await expect(queueJob).toHaveCount(0);
  await expect(page.locator('[data-row-tech="u-toth"]')).toHaveCount(0);
  await page.getByLabel('Terület', { exact: true }).selectOption({ label: 'Pécs és környéke' });
  await expect(queueJob).toBeVisible();
  await expect(page.locator('[data-row-tech]')).toHaveCount(2); // Nagy Noémi, Tóth Tamás
  await page.getByLabel('Technikus', { exact: true }).selectOption({ label: 'Tóth Tamás' });
  await expect(page.locator('[data-row-tech]')).toHaveCount(1);
  await expect(queueJob).toBeVisible();
  await expect(page.getByTestId('filter-scope')).toHaveText(/Pécs és környéke – naptár és várólista; technikus: Tóth Tamás – csak a naptár/);
  await page.getByRole('button', { name: 'Szűrők törlése' }).click();
  await expect(page.locator('[data-row-tech]')).toHaveCount(allRows);
  await expect(page.getByRole('button', { name: 'Szűrők törlése' })).toHaveCount(0);
  await ctx.close();
});

test('Kiosztás billentyűzettel: alkalmas kollégák kiemelése, előnézet, Mégse → fókusz vissza, megerősítés → naptárban', async ({ browser }) => {
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await login(page, USERS.dispatcher);
  const wo = await createWorkOrder(page, 's-pecs', 'Riasztóhiba elhárítása (60 perc)');
  const day = workingDayAhead(2);
  await openBoard(page, todayIso());
  const job = page.locator(`[data-job-id="${wo.id}"]`);
  await job.getByRole('button', { name: /kijelölés/ }).click();
  await expect(page.getByTestId('eligible-summary')).toHaveText(/Alkalmas a naptárban: 2 \/ \d+ technikus/);
  await expect(page.locator('[data-row-tech="u-kovacs"]')).toHaveClass(/inelig/);
  await expect(page.locator('[data-row-tech="u-nagy"]')).toHaveClass(/elig/);
  await expect(page.locator('[data-row-tech="u-kovacs"]')).toContainText('Nem illetékes');

  const assignBtn = job.getByRole('button', { name: 'Kiosztás…' });
  await assignBtn.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Technikus')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(assignBtn).toBeFocused();

  await assignBtn.click();
  await dialog.getByLabel('Technikus').selectOption({ label: 'Nagy Noémi' });
  await dialog.getByLabel('Dátum').fill(day);
  await dialog.getByLabel('Kezdés').selectOption('10:00');
  await expect(dialog.getByTestId('preview-target')).toContainText('Nagy Noémi');
  await expect(dialog.getByTestId('preview-target')).toContainText('10:00–11:00');
  await expect(dialog.getByTestId('preview-status')).toContainText('szabad és alkalmas');
  await expect(dialog).toContainText('Utazási puffer: 09:30–10:00 és 11:00–11:30');
  // nem alkalmas technikus → indok, a megerősítés tiltva
  await dialog.getByLabel('Technikus').selectOption('u-szabo');
  await expect(dialog.getByTestId('preview-status')).toContainText(/illetékes/);
  await expect(dialog.getByTestId('assign-confirm')).toBeDisabled();
  await dialog.getByLabel('Technikus').selectOption({ label: 'Nagy Noémi' });
  await page.screenshot({ path: `${V11_SHOTS}/naptar-kiosztas-elonezet-1440.png` });
  await dialog.getByTestId('assign-confirm').click();
  await expect(dialog).toHaveCount(0);
  await expect(job).toHaveCount(0);
  await expect(page.getByLabel('Dátum')).toHaveValue(day);
  const card = page.getByRole('button', { name: new RegExp(`${wo.number}, .*10:00–11:00, Nagy Noémi, Ütemezve`) });
  await expect(card).toBeVisible();
  await ctx.close();
});

test('Húzás a várólistáról és áthelyezés húzással: előnézet régi → új, megerősítés', async ({ browser }) => {
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await login(page, USERS.dispatcher);
  const wo = await createWorkOrder(page, 's-pecs', 'Riasztóhiba elhárítása (60 perc)');
  const day = workingDayAhead(3); // Nagy Noémi: a többi spec ezt a napot nem foglalja
  await openBoard(page, day);
  const track = page.locator('[data-tech-id="u-nagy"]');
  const tb = (await track.boundingBox())!;
  const at = (hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number);
    return tb.x + ((h - 7) * 60 + m) * (UNIT_H / 30) + 10; // az ablak 07:00-kor kezdődik
  };
  const grip = page.locator(`[data-job-id="${wo.id}"] .ff-job-grip`);
  const gb = (await grip.boundingBox())!;
  await page.mouse.move(gb.x + gb.width / 2, gb.y + gb.height / 2);
  await page.mouse.down();
  await page.mouse.move(at('09:00'), tb.y + tb.height / 2, { steps: 12 });
  await expect(page.getByTestId('drop-ghost')).toContainText('09:00–10:00');
  await page.screenshot({ path: `${V11_SHOTS}/naptar-huzas-1440.png` });
  await page.mouse.up();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('preview-target')).toContainText('Nagy Noémi');
  await expect(dialog.getByTestId('preview-target')).toContainText('09:00–10:00');
  await dialog.getByTestId('assign-confirm').click();
  await expect(dialog).toHaveCount(0);
  const card = page.getByRole('button', { name: new RegExp(`${wo.number}, .*09:00–10:00, Nagy Noémi`) });
  await expect(card).toBeVisible();

  // áthelyezés húzással ugyanabban a sorban 13:00-ra
  const cb = (await card.boundingBox())!;
  await page.mouse.move(cb.x + 8, cb.y + cb.height / 2);
  await page.mouse.down();
  await page.mouse.move(at('13:00'), cb.y + cb.height / 2, { steps: 15 });
  await page.mouse.up();
  await expect(dialog).toContainText('Kiszállás áthelyezése');
  await expect(dialog).toContainText(/Jelenlegi/);
  await expect(dialog.getByTestId('preview-target')).toContainText('13:00–14:00');
  await dialog.getByTestId('assign-confirm').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: new RegExp(`${wo.number}, .*13:00–14:00, Nagy Noémi`) })).toBeVisible();
  await expect(page.getByRole('button', { name: new RegExp(`${wo.number}, .*09:00–10:00`) })).toHaveCount(0);
  await ctx.close();
});

test('Hibaágak: ütközés után a régi beosztás marad + friss ajánlat; érvénytelen állapot; bizonytalan hálózat → valós állapot ellenőrzése', async ({ browser }) => {
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await login(page, USERS.dispatcher);
  const wo = await createWorkOrder(page, 's-pecs', 'Riasztóhiba elhárítása (60 perc)');
  const day = workingDayAhead(4);
  await openBoard(page, day);
  const job = page.locator(`[data-job-id="${wo.id}"]`);
  const dialog = page.getByRole('dialog');
  const open = async (time: string) => {
    await job.getByRole('button', { name: 'Kiosztás…' }).click();
    await dialog.getByLabel('Technikus').selectOption({ label: 'Nagy Noémi' });
    await dialog.getByLabel('Kezdés').selectOption(time);
    await expect(dialog.getByTestId('preview-status')).toContainText('szabad és alkalmas');
  };

  // 1) A szerver versenyhelyzetet jelez (CONFLICT) egy jó előnézet után
  await page.route('**/scheduleVisit', (route) =>
    route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { status: 'ABORTED', message: 'Ütközik egy másik kiszállással.', details: { code: 'CONFLICT' } } }) }),
  );
  await open('11:00');
  await dialog.getByTestId('assign-confirm').click();
  await expect(dialog.getByTestId('assign-error')).toContainText('A korábbi beosztás változatlan maradt.');
  await expect(dialog.getByRole('group', { name: 'Friss időpontajánlat' })).toBeVisible();
  await page.screenshot({ path: `${V11_SHOTS}/naptar-utkozes-1440.png` });
  await page.unroute('**/scheduleVisit');
  await dialog.getByRole('button', { name: 'Mégse', exact: true }).click();
  await expect(job).toBeVisible(); // továbbra is kiosztatlan

  // 2) INVALID_STATE: a párbeszéd bezárul, üzenet
  await page.route('**/scheduleVisit', (route) =>
    route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: { status: 'FAILED_PRECONDITION', message: 'A munkalap állapota közben megváltozott.', details: { code: 'INVALID_STATE' } } }) }),
  );
  await open('11:00');
  await dialog.getByTestId('assign-confirm').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'A naptár frissült.' })).toBeVisible();
  await page.unroute('**/scheduleVisit');

  // 3) Bizonytalan hálózat, a kérés NEM ért célba → ellenőrzés: nem jött létre
  await page.route('**/scheduleVisit', (route) => route.abort('failed'));
  await open('11:00');
  await dialog.getByTestId('assign-confirm').click();
  await expect(dialog.getByTestId('assign-error')).toContainText('Ellenőriztük: a foglalás nem jött létre');
  await page.unroute('**/scheduleVisit');
  await dialog.getByRole('button', { name: 'Mégse', exact: true }).click();

  // 4) Bizonytalan hálózat, a szerver VÉGREHAJTOTTA, csak a válasz veszett el → ellenőrzés: siker
  await page.route('**/scheduleVisit', async (route) => {
    await route.fetch(); // a szerver lefuttatja
    await route.abort('failed'); // a válasz nem ér vissza
  });
  await open('11:00');
  await dialog.getByTestId('assign-confirm').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'a mentés a szerveren megtörtént' })).toBeVisible();
  await page.unroute('**/scheduleVisit');
  const card = page.getByRole('button', { name: new RegExp(`${wo.number}, .*11:00–12:00, Nagy Noémi`) });
  await expect(card).toBeVisible();

  // 4b) A-06: bizonytalan ÁTHELYEZÉS, a kérés nem ért célba → nincs siker, a beosztás 11:00 marad
  const openMove = async () => {
    await card.click();
    await page.getByTestId('visit-detail').getByRole('button', { name: 'Áthelyezés…' }).click();
    await expect(dialog).toBeVisible();
  };
  await openMove();
  // azonos beosztás: nincs mit menteni, a megerősítés tiltva
  await expect(dialog.getByTestId('preview-unchanged')).toBeVisible();
  await expect(dialog.getByTestId('assign-confirm')).toBeDisabled();
  await dialog.getByLabel('Kezdés').selectOption('14:00');
  await expect(dialog.getByTestId('preview-status')).toContainText('szabad és alkalmas');
  const successToasts = page.getByRole('status').filter({ hasText: 'a mentés a szerveren megtörtént' });
  const toastsBefore = await successToasts.count();
  await page.route('**/scheduleVisit', (route) => route.abort('failed'));
  await dialog.getByTestId('assign-confirm').click();
  await expect(dialog.getByTestId('assign-error')).toContainText('Ellenőriztük: az áthelyezés nem történt meg, a korábbi beosztás érvényes.');
  expect(await successToasts.count()).toBeLessThanOrEqual(toastsBefore); // új sikerüzenet nem jelent meg
  await page.unroute('**/scheduleVisit');
  await dialog.getByRole('button', { name: 'Mégse', exact: true }).click();
  await expect(card).toBeVisible(); // továbbra is 11:00–12:00
  await expect(page.getByRole('button', { name: new RegExp(`${wo.number}, .*14:00–15:00`) })).toHaveCount(0);

  // 4c) A-06: bizonytalan áthelyezés, a szerver végrehajtotta → az igazolt új állapot alapján siker
  await openMove();
  await dialog.getByLabel('Kezdés').selectOption('14:00');
  await expect(dialog.getByTestId('preview-status')).toContainText('szabad és alkalmas');
  await page.route('**/scheduleVisit', async (route) => {
    await route.fetch();
    await route.abort('failed');
  });
  await dialog.getByTestId('assign-confirm').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'a mentés a szerveren megtörtént' }).last()).toBeVisible();
  await page.unroute('**/scheduleVisit');
  await expect(page.getByRole('button', { name: new RegExp(`${wo.number}, .*14:00–15:00, Nagy Noémi`) })).toBeVisible();

  // 5) Valódi ütközés: másik munka ugyanarra az időre → az előnézet jelzi, a megerősítés tiltva
  const wo2 = await createWorkOrder(page, 's-pecs', 'Riasztóhiba elhárítása (60 perc)');
  await openBoard(page, day);
  await page.locator(`[data-job-id="${wo2.id}"]`).getByRole('button', { name: 'Kiosztás…' }).click();
  await dialog.getByLabel('Technikus').selectOption({ label: 'Nagy Noémi' });
  await dialog.getByLabel('Kezdés').selectOption('14:30');
  await expect(dialog.getByTestId('preview-status')).toContainText(/Ütközik/);
  await expect(dialog.getByTestId('assign-confirm')).toBeDisabled();
  await dialog.getByRole('button', { name: 'Mégse', exact: true }).click();
  await ctx.close();
});

test('Megkezdett / lezárt kiszállás nem helyezhető át; részletpanel, Escape → fókusz a kártyára', async ({ browser }) => {
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await login(page, USERS.dispatcher);
  await openBoard(page, todayIso());
  // A seed a valós órához igazítja az állapotokat: kora reggel (09:30 előtt) még nincs megkezdett/lezárt mai munka.
  const ids: string[] = [];
  for (const id of ['v-v11-kovacs-1', 'v-v11-kovacs-2']) {
    const label = (await page.locator(`[data-visit-id="${id}"]`).getAttribute('aria-label')) ?? '';
    if (/Befejezve|Folyamatban/.test(label)) ids.push(id);
  }
  test.skip(ids.length === 0, 'Nincs megkezdett vagy lezárt mai kiszállás (a seed 10:00 előtt futott) – ellenőrizetlen.');
  for (const id of ids) {
    const card = page.locator(`[data-visit-id="${id}"]`);
    await expect(card).not.toHaveClass(/movable/);
    await card.click();
    const panel = page.getByTestId('visit-detail');
    await expect(panel).toContainText('nem helyezhető át');
    await expect(panel.getByRole('button', { name: 'Áthelyezés…' })).toHaveCount(0);
    await expect(panel.getByRole('link', { name: 'Munkalap megnyitása' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(card).toBeFocused();
  }
  await ctx.close();
});

test('Érintés (390×844): koppintásos elhelyezés a naptárban, előnézet és megerősítés', async ({ browser }) => {
  const ctx = await newContext(browser, true);
  const page = await ctx.newPage();
  await login(page, USERS.dispatcher);
  const wo = await createWorkOrder(page, 's-pecs', 'Riasztóhiba elhárítása (60 perc)');
  const day = workingDayAhead(2);
  await openBoard(page, day);
  await page.screenshot({ path: `${V11_SHOTS}/naptar-mobil-390.png`, fullPage: false });
  // kis képernyőn a várólista összecsukva indul, a darabszám látszik
  await expect(page.getByTestId('queue-count')).toBeVisible();
  await page.getByRole('button', { name: /Várólista kinyitása/ }).tap();
  await page.locator(`[data-job-id="${wo.id}"]`).getByRole('button', { name: /Elhelyezés/ }).tap();
  await expect(page.getByText(/koppints egy technikus idősávjára/)).toBeVisible();
  const track = page.locator('[data-tech-id="u-toth"]');
  await track.scrollIntoViewIfNeeded();
  const tb = (await track.boundingBox())!;
  // 07:00 + 6 egység = 10:00
  await page.mouse.click(tb.x + 6 * UNIT_H + 10, tb.y + tb.height / 2);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('preview-target')).toContainText('Tóth Tamás');
  await page.screenshot({ path: `${V11_SHOTS}/naptar-mobil-elhelyezes-390.png` });
  await dialog.getByTestId('assign-confirm').tap();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(`[data-job-id="${wo.id}"]`)).toHaveCount(0);
  await ctx.close();
});
