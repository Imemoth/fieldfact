/**
 * A bemutató központi története (megbízás 3. fejezet) végig a felületen, kézi adatbázis-módosítás nélkül:
 * munkalap → foglalási link → ügyfél foglal (mobil) → naptár → technikus lezár (mobil) → PDF → előzmény.
 * Lefedi: A-02 (felületi rész), A-03 (felületi rész), A-07 (érvényes link), A-08.
 */
import { expect, test } from '@playwright/test';
import { SHOTS, USERS, login, newContext, openMail, pdfTextFromDownload } from './helpers';

test.describe.configure({ mode: 'serial' });

const CONTACT = 'kiss.katalin@pelda-uzletlanc.example.test';
let workOrderUrl = '';
let workOrderNumber = '';
let bookedIsoDate = '';

test('1. Munkaszervező időpont nélkül rögzíti a pécsi munkát és foglalási linket küld', async ({ browser }) => {
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await login(page, USERS.dispatcher);
  await expect(page.getByRole('heading', { name: 'Munkaszervezés' })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/01-munkaszervezo-pult.png`, fullPage: true });

  await page.getByRole('link', { name: 'Új munkalap' }).click();
  await page.getByLabel('Ügyfél *').selectOption({ label: 'Példa Üzletlánc Kft.' });
  await page.getByLabel('Objektum (helyszín) *').selectOption({ label: 'Példa Üzletlánc – Pécs, Belváros (7621 Pécs)' });
  await page.getByLabel('Címzett kapcsolattartó *').selectOption({ index: 1 });
  await expect(page.getByLabel('Címzett kapcsolattartó *')).toContainText('Kiss Katalin');
  await page.getByLabel('Címzett kapcsolattartó *').selectOption({ label: `Kiss Katalin – Üzletvezető (Pécs) (${CONTACT})` });
  await page.getByLabel('Szolgáltatás *').selectOption({ label: 'Tűzjelző rendszer éves karbantartása (60 perc)' });
  await page.getByLabel('Feladat leírása').fill('Éves karbantartás: érzékelők és központ ellenőrzése, jegyzőkönyv.');
  await page.getByRole('button', { name: 'Munkalap rögzítése' }).click();

  await expect(page.getByRole('heading', { name: /Munkalap FF-\d{4}-\d{4}/ })).toBeVisible();
  workOrderUrl = new URL(page.url()).pathname;
  workOrderNumber = (await page.getByRole('heading', { name: /Munkalap FF-/ }).innerText()).replace('Munkalap ', '').trim();
  await expect(page.locator('ff-status').first()).toHaveText('Ütemezésre vár');

  // A-03 a felületen: a kézi kiosztásnál a nem illetékes / kompetencia nélküli kolléga nem választható
  await page.getByRole('tab', { name: 'Kézi kiosztás' }).click();
  const techSelect = page.getByLabel('Technikus', { exact: true });
  await expect(techSelect.locator('option', { hasText: 'Szabó Sándor' })).toBeDisabled();
  await expect(techSelect.locator('option', { hasText: 'Szabó Sándor' })).toContainText('Nem illetékes: 7621');
  await expect(techSelect.locator('option', { hasText: 'Nagy Noémi' })).toBeDisabled();
  await expect(techSelect.locator('option', { hasText: 'Nagy Noémi' })).toContainText('Hiányzó kompetencia: Tűzjelző rendszer');
  await expect(techSelect.locator('option', { hasText: 'Tóth Tamás' })).toBeEnabled();

  // Automatikus ajánlás csak az alkalmas technikust javasolja
  await page.getByRole('tab', { name: 'Időpontajánlás' }).click();
  await page.getByRole('button', { name: 'Időpontok keresése' }).click();
  // V1.1: a „Lefoglalom” gombsor helyett napok szerint csoportosított, kijelölhető idősávok (aria-pressed)
  const slotOptions = page.getByRole('group', { name: 'Ajánlott időpontok' }).locator('button[aria-pressed]');
  await expect(slotOptions.first()).toBeVisible();
  await expect(slotOptions.first()).toContainText('Tóth Tamás');
  await expect(page.getByRole('button', { name: 'Időpont megerősítése' })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/02-munkalap-ajanlas.png`, fullPage: true });

  await page.getByRole('button', { name: 'Foglalási link küldése' }).click();
  await expect(page.locator('.toast-body', { hasText: `Foglalási link elküldve: ${CONTACT}` })).toBeVisible();
  await expect(page.getByText(/Foglalási link\s*aktív/)).toBeVisible();
  await ctx.close();
});

test('2. A kapcsolattartó a levélben kapott linken mobilról időpontot foglal', async ({ browser }) => {
  const ctx = await newContext(browser, true);
  const page = await ctx.newPage();
  await openMail(page, CONTACT, /Időpontfoglalás/);
  const link = page.getByTestId('mail-link').filter({ hasText: '/foglalas/' }).first();
  const href = (await link.getAttribute('href'))!;
  expect(href).toMatch(/\/foglalas\/[A-Za-z0-9_-]{40,}/);
  await page.goto(new URL(href).pathname);

  await expect(page.getByRole('heading', { name: 'Tűzjelző rendszer éves karbantartása' })).toBeVisible();
  await expect(page.getByText('Példa Üzletlánc – Pécs, Belváros')).toBeVisible();
  await expect(page.getByText('Tóth Tamás')).toHaveCount(0); // technikus neve nem látszik
  const dayBtn = page.getByRole('group', { name: 'Nap kiválasztása' }).getByRole('button').nth(1); // holnapután: >24 óra, így módosítható
  expect((await dayBtn.innerText()).trim().length).toBeGreaterThan(0);
  await dayBtn.click();
  await page.getByRole('group', { name: 'Időpont kiválasztása' }).getByRole('button').first().click();
  await page.screenshot({ path: `${SHOTS}/03-ugyfel-foglalas-mobil.png`, fullPage: true });
  await page.getByRole('button', { name: 'Időpont megerősítése' }).click();
  await expect(page.getByTestId('booking-success')).toContainText('Köszönjük, az időpontot lefoglaltuk');
  await expect(page.getByTestId('current-booking')).toBeVisible();
  const firstBooking = await page.getByTestId('current-booking').innerText();

  // Az ügyfél ugyanazon a linken módosítja az időpontját (R-12); a régi kapacitás felszabadul
  await page.getByRole('button', { name: 'Időpont módosítása' }).click();
  await expect(page.getByRole('heading', { name: 'Új időpont választása' })).toBeVisible();
  await page.getByRole('group', { name: 'Nap kiválasztása' }).getByRole('button').nth(2).click();
  await page.getByRole('group', { name: 'Időpont kiválasztása' }).getByRole('button').first().click();
  await page.getByRole('button', { name: 'Időpont megerősítése' }).click();
  await expect(page.getByTestId('current-booking')).not.toHaveText(firstBooking);
  const booked = await page.getByTestId('current-booking').innerText();
  const m = booked.match(/(\d{4})\. (\d{2})\. (\d{2})\./)!;
  bookedIsoDate = `${m[1]}-${m[2]}-${m[3]}`;
  await expect(page.getByRole('button', { name: 'Időpont módosítása' })).toBeVisible();

  // Visszaigazoló levél
  await openMail(page, CONTACT, /Időpont visszaigazolás/);
  await ctx.close();
});

test('3. A foglalás megjelenik a központi naptárban és a munkalapon', async ({ browser }) => {
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await login(page, USERS.dispatcher);
  await page.goto(workOrderUrl);
  await expect(page.locator('ff-status').first()).toHaveText('Ütemezve');
  await expect(page.getByText('Tóth Tamás').first()).toBeVisible();

  await page.goto('/szervezes');
  await page.getByRole('button', { name: 'Hét' }).click();
  // a lefoglalt napra ugrunk (a hét nézet az azt tartalmazó hetet mutatja)
  await page.getByLabel('Dátum').fill(bookedIsoDate);
  const chip = page.getByRole('link', { name: new RegExp(`${workOrderNumber}.*Tóth Tamás`) });
  await expect(chip).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/04-heti-naptar.png`, fullPage: true });
  // Területszűrő: Budapest területen a pécsi munka nem látszik
  await page.getByLabel('Terület').selectOption({ label: 'Budapest' });
  await expect(chip).toHaveCount(0);
  await page.getByLabel('Terület').selectOption({ label: 'Pécs és környéke' });
  await expect(chip).toBeVisible();
  // Napi nézet a foglalt napra
  await chip.click();
  await expect(page).toHaveURL(new RegExp(workOrderUrl));
  await ctx.close();
});

test('4. A-02: csak technikus fiók idegen munkalapot közvetlen URL-lel sem ér el', async ({ browser }) => {
  const ctx = await newContext(browser, true);
  const page = await ctx.newPage();
  await login(page, USERS.toth);
  await expect(page).toHaveURL(/feladataim/);
  await page.goto('/munkalapok/wo-minta');
  await expect(page.getByRole('heading', { name: 'Nincs jogosultságod ehhez az oldalhoz' })).toBeVisible();
  await page.goto('/feladataim/v-minta');
  await expect(page.getByText('Ez a kiszállás nem található, vagy nem érhető el számodra.')).toBeVisible();
  await ctx.close();
});

test('5. A technikus telefonon végigviszi és lezárja a munkát, a PDF letölthető', async ({ browser }) => {
  const ctx = await newContext(browser, true);
  const page = await ctx.newPage();
  await login(page, USERS.toth);
  await expect(page.getByRole('heading', { name: 'Feladataim' })).toBeVisible();
  const next = page.getByRole('link', { name: /Következő feladat: Példa Üzletlánc – Pécs, Belváros/ });
  await expect(next).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/05-technikus-feladataim-mobil.png`, fullPage: true });
  await next.click();
  await expect(page.getByText('Szervizbejárat az udvar felől')).toBeVisible();
  await expect(page.getByRole('link', { name: /Hívás:/ })).toBeVisible();
  await page.getByRole('button', { name: 'Munka megkezdése' }).click();
  await expect(page.getByRole('heading', { name: 'Munkalap' })).toBeVisible();

  await page.getByLabel('Elvégzett munka *').fill('Tűzjelző központ ellenőrzése, 14 érzékelő tesztelése, akkumulátor mérése – minden működőképes.');
  await page.getByLabel('Megjegyzés az ügyfélnek').fill('Következő szemle fél év múlva esedékes. Köszönjük az együttműködést!');
  await page.getByLabel('Belső megjegyzés').fill('BELSŐ: a 2. emeleti érzékelő tartója laza, következő alkalommal cserélni.');
  await page.getByLabel(/Elvégezve/).check();
  await page.screenshot({ path: `${SHOTS}/06-technikus-munkalap-mobil.png`, fullPage: true });
  // V1.1: a lezárógomb felirata az eredménytől függ (Elvégezve → „Munkalap lezárása”)
  await page.getByRole('button', { name: 'Munkalap lezárása' }).click();
  await expect(page.getByText(/A munkalap lezárva/)).toBeVisible();

  // Újratöltés után is megmarad
  await page.reload();
  await expect(page.getByText(/A munkalap lezárva/)).toBeVisible();
  await expect(page.getByText('Tűzjelző központ ellenőrzése, 14 érzékelő')).toBeVisible();

  const pdf = await pdfTextFromDownload(page, () => page.getByRole('button', { name: 'Munkalap PDF letöltése' }).click());
  expect(pdf.filename).toBe(`munkalap-${workOrderNumber}.pdf`);
  expect(pdf.text).toContain('Tűzjelző központ ellenőrzése');
  expect(pdf.text).toContain('Példa Üzletlánc – Pécs, Belváros');
  expect(pdf.text).toContain('Következő szemle fél év múlva esedékes.');
  expect(pdf.text).not.toContain('BELSŐ');
  await ctx.close();
});

test('6. A kapcsolattartó megkapja a végleges dokumentumot (belső megjegyzés nélkül)', async ({ browser }) => {
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await openMail(page, CONTACT, new RegExp(`Munkalap lezárva – ${workOrderNumber}`));
  const pdf = await pdfTextFromDownload(page, () => page.getByRole('button', { name: /Melléklet letöltése/ }).click());
  expect(pdf.text).toContain(workOrderNumber);
  expect(pdf.text).toContain('ügyfélpéldány');
  expect(pdf.text).toMatch(/Árvíz|ő|ű/); // ékezetes karakterek a szövegben
  expect(pdf.text).not.toContain('BELSŐ');
  expect(pdf.text).not.toContain('Belső megjegyzés');
  await page.screenshot({ path: `${SHOTS}/07-levelnezet-lezaras.png`, fullPage: true });
  await ctx.close();
});

test('7. A munkaszervező az objektum előzményeiből visszakeresi a kiszállást; belső PDF', async ({ browser }) => {
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await login(page, USERS.dispatcher);
  await page.goto('/objektumok');
  await page.getByLabel('Keresés').fill('pecs minta');
  await page.getByRole('link', { name: /Példa Üzletlánc – Pécs, Belváros/ }).click();
  const history = page.locator('section', { has: page.getByRole('heading', { name: 'Kiszállás-előzmények' }) });
  await expect(history.getByRole('link', { name: workOrderNumber })).toBeVisible();
  await expect(history).toContainText('Elvégezve');
  await expect(history).toContainText('Tűzjelző központ ellenőrzése');
  await page.reload();
  await expect(history.getByRole('link', { name: workOrderNumber })).toBeVisible();
  const log = page.locator('section', { has: page.getByRole('heading', { name: 'Eseménynapló' }) });
  await expect(log).toContainText('Kiss Katalin (ügyféllink)');
  await expect(log).toContainText(`Munkalap lezárva: ${workOrderNumber}`);
  await page.screenshot({ path: `${SHOTS}/08-objektum-elozmenyek.png`, fullPage: true });

  await history.getByRole('link', { name: workOrderNumber }).click();
  await expect(page.locator('ff-status').first()).toHaveText('Lezárva');
  const internal = await pdfTextFromDownload(page, () => page.getByRole('button', { name: 'PDF – belső példány' }).click());
  expect(internal.text).toContain('BELSŐ: a 2. emeleti érzékelő tartója laza');
  await ctx.close();
});
