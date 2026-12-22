/** Felületi szélső esetek: lejárt/érvénytelen link, ütközés kézi kiosztásnál, nincs időpont indoklás, admin. */
import { expect, test } from '@playwright/test';
import { db } from '../scripts/admin-env';
import { USERS, login, newContext, openMail } from './helpers';

test('Érvénytelen és lejárt foglalási link érthető üzenetet ad, műveletet nem enged', async ({ browser }) => {
  const ctx = await newContext(browser, true);
  const page = await ctx.newPage();
  await page.goto('/foglalas/ervenytelen-token-0000000000000000000000000000000');
  await expect(page.getByRole('heading', { name: 'A foglalási link érvénytelen.' })).toBeVisible();

  // link kiküldése a felületen, majd lejárttá tétele (időutazás helyett a teszt állítja a lejáratot)
  const d = await newContext(browser);
  const dp = await d.newPage();
  await login(dp, USERS.dispatcher);
  await dp.goto('/munkalapok/uj?customerId=c-pelda&siteId=s-gyor');
  await dp.getByLabel('Címzett kapcsolattartó *').selectOption('k-fekete');
  await dp.getByLabel('Szolgáltatás *').selectOption({ label: 'Tűzjelző rendszer éves karbantartása (60 perc)' });
  await dp.getByRole('button', { name: 'Munkalap rögzítése' }).click();
  await expect(dp.getByRole('heading', { name: /Munkalap FF-/ })).toBeVisible();
  const woId = dp.url().split('/').pop()!;
  await dp.getByRole('button', { name: 'Foglalási link küldése' }).click();
  await expect(dp.locator('.toast-body', { hasText: 'Foglalási link elküldve' })).toBeVisible();

  await openMail(page, 'fekete.ferenc@pelda-uzletlanc.example.test', /Időpontfoglalás/);
  const href = (await page.getByTestId('mail-link').filter({ hasText: '/foglalas/' }).first().getAttribute('href'))!;
  await page.goto(new URL(href).pathname);
  await expect(page.getByRole('heading', { name: 'Válasszon időpontot' })).toBeVisible();

  const links = await db.collection('bookingLinks').where('workOrderId', '==', woId).get();
  await links.docs[0].ref.update({ expiresAt: new Date(Date.now() - 60_000) });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'A foglalási link lejárt' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Időpont megerősítése' })).toHaveCount(0);

  // Visszavonás a felületen
  await dp.getByRole('button', { name: 'Új foglalási link küldése' }).click();
  await expect(dp.locator('.toast-body', { hasText: 'Foglalási link elküldve' }).last()).toBeVisible();
  await dp.getByRole('button', { name: 'Link visszavonása' }).click();
  await expect(dp.getByText('A foglalási link visszavonva.').first()).toBeVisible();
  await openMail(page, 'fekete.ferenc@pelda-uzletlanc.example.test', /Időpontfoglalás/);
  const href2 = (await page.getByTestId('mail-link').filter({ hasText: '/foglalas/' }).first().getAttribute('href'))!;
  await page.goto(new URL(href2).pathname);
  await expect(page.getByRole('heading', { name: 'Ez a foglalási link már nem érvényes' })).toBeVisible();
  await ctx.close();
  await d.close();
});

test('Nincs alkalmas technikus: érthető indoklás; kézi kiosztás ütközésnél hibaüzenet, az eredeti időpont marad', async ({ browser }) => {
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await login(page, USERS.dispatcher);
  // Győr + klíma: Szabó illetékes, de nincs klíma kompetenciája
  await page.goto('/munkalapok/uj?customerId=c-pelda&siteId=s-gyor');
  await page.getByLabel('Címzett kapcsolattartó *').selectOption({ index: 1 });
  await page.getByLabel('Szolgáltatás *').selectOption({ label: 'Klímaberendezés szervize (90 perc)' });
  await page.getByRole('button', { name: 'Munkalap rögzítése' }).click();
  await page.getByRole('button', { name: 'Időpontok keresése' }).click();
  await expect(page.getByTestId('no-slot-explanation')).toContainText('Szabó Sándor: hiányzik – Klíma és szellőzés');

  // Ütközés: Kovács Kristóf meglévő foglalására kézzel kiosztás → hiba, a meglévő marad
  await page.goto('/munkalapok/wo-minta');
  const current = await page.getByText(/^\d{4}\. \d{2}\. \d{2}\. \d{2}:\d{2}$/).first().innerText();
  await page.goto('/munkalapok/uj?customerId=c-minta&siteId=s-minta');
  await page.getByLabel('Címzett kapcsolattartó *').selectOption({ index: 1 });
  await page.getByLabel('Szolgáltatás *').selectOption({ label: 'Klímaberendezés szervize (90 perc)' });
  await page.getByRole('button', { name: 'Munkalap rögzítése' }).click();
  // A panel adatai (technikusok, kompetenciák) aszinkron töltődnek: előbb várjuk meg, hogy betöltődjenek,
  // különben a később érkező lista visszaállíthatja a választást (V1 baseline flake, docs/DELIVERY.md 6.).
  await page.getByRole('tab', { name: 'Kézi kiosztás' }).click();
  const techSelect = page.getByLabel('Technikus', { exact: true });
  await expect(techSelect.locator('option', { hasText: 'Kovács Kristóf' })).toBeEnabled();
  await techSelect.selectOption({ label: 'Kovács Kristóf' });
  await expect(techSelect).toHaveValue(/.+/);
  const [datePart, timePart] = current.split(/\s(?=\d{2}:\d{2}$)/);
  const iso = datePart.replace(/\.\s?/g, '-').replace(/-$/, '');
  await page.getByLabel('Dátum').fill(iso);
  await page.getByLabel('Kezdés').selectOption(timePart);
  await expect(techSelect).toHaveValue(/.+/);
  await page.getByRole('button', { name: 'Kiosztás' }).click();
  // Foglalt időpont: megerősítést kér; Mégse → nem jön létre foglalás, a meglévő marad
  const confirmBox = page.getByTestId('conflict-confirm');
  await expect(confirmBox).toContainText('Ütközik egy másik kiszállással');
  await confirmBox.getByRole('button', { name: 'Mégse' }).click();
  await expect(confirmBox).toHaveCount(0);
  await page.goto('/munkalapok/wo-minta');
  await expect(page.getByText(current).first()).toBeVisible();
  await ctx.close();
});

test('Admin: munkatárs meghívása, jelszó beállítása a meghívó linkről, belépés több szerepkörrel', async ({ browser }) => {
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await login(page, USERS.admin);
  await expect(page).toHaveURL(/admin\/munkatarsak/);
  await page.getByLabel('Név *').fill('Teszt Teodóra');
  await page.getByLabel('E-mail *').fill('teszt.teodora@fieldfact-demo.example.test');
  await page.getByLabel('Munkaszervező').last().check();
  await page.getByRole('button', { name: 'Meghívó küldése' }).click();
  await expect(page.getByText('Meghívó elküldve: teszt.teodora@fieldfact-demo.example.test')).toBeVisible();
  await page.getByRole('button', { name: 'Kilépés' }).click();

  await openMail(page, 'teszt.teodora@fieldfact-demo.example.test', /Meghívó/);
  const href = (await page.getByTestId('mail-link').filter({ hasText: 'jelszo-beallitas' }).first().getAttribute('href'))!;
  const u = new URL(href);
  await page.goto(u.pathname + u.search);
  await page.getByLabel('Új jelszó (legalább 10 karakter)').fill('UjJelszo2026!');
  await page.getByLabel('Jelszó újra').fill('UjJelszo2026!');
  await page.getByRole('button', { name: 'Jelszó mentése' }).click();
  await expect(page.getByText(/A jelszó beállítva/)).toBeVisible();

  await page.goto('/belepes');
  await page.getByLabel('E-mail-cím').fill('teszt.teodora@fieldfact-demo.example.test');
  await page.getByLabel('Jelszó').fill('UjJelszo2026!');
  await page.getByRole('button', { name: 'Belépés' }).click();
  await expect(page).toHaveURL(/szervezes/);
  await expect(page.getByText(/Technikus, Munkaszervező|Munkaszervező, Technikus/)).toBeVisible();
  await ctx.close();
});
