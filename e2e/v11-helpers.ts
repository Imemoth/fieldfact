import { expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

export const V11_SHOTS = 'artifacts/v1.1/screens';
mkdirSync(V11_SHOTS, { recursive: true });

const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Budapest', year: 'numeric', month: '2-digit', day: '2-digit' });

/** Mai dátum (Budapest) ISO formában. */
export function todayIso(): string {
  return fmt.format(new Date());
}

/** Az n-edik következő munkanap (H–P) ISO dátuma Budapest szerint. */
export function workingDayAhead(n = 1): string {
  const d = new Date(`${todayIso()}T12:00:00Z`);
  let left = n;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) left--;
  }
  return d.toISOString().slice(0, 10);
}

export async function setTheme(page: Page, label: 'Világos' | 'Sötét' | 'Rendszer') {
  await page.getByTestId('theme-menu').click();
  await page.getByRole('menuitemradio', { name: label }).click();
  if (label !== 'Rendszer') await expect(page.locator('html')).toHaveAttribute('data-bs-theme', label === 'Világos' ? 'light' : 'dark');
}

/** Munkalap létrehozása a felületen; visszaadja az azonosítót és a sorszámot. */
export async function createWorkOrder(page: Page, siteId: string, service: string, customerId = 'c-pelda'): Promise<{ id: string; number: string }> {
  await page.goto(`/munkalapok/uj?customerId=${customerId}&siteId=${siteId}`);
  await page.getByLabel('Címzett kapcsolattartó *').selectOption({ index: 1 });
  await page.getByLabel('Szolgáltatás *').selectOption({ label: service });
  await page.getByRole('button', { name: 'Munkalap rögzítése' }).click();
  const h = page.getByRole('heading', { name: /Munkalap FF-/ });
  await expect(h).toBeVisible();
  const number = (await h.innerText()).match(/FF-\d{4}-\d{4}/)![0];
  return { id: page.url().split('/').pop()!, number };
}

/** A naptár megnyitása egy adott napon (napi nézet). */
export async function openBoard(page: Page, date?: string) {
  await page.goto('/szervezes');
  await expect(page.getByRole('heading', { name: 'Munkaszervezés' })).toBeVisible();
  if (date) await page.getByLabel('Dátum').fill(date);
  await expect(page.locator('ff-day-timeline, ff-week-view').first()).toBeVisible();
}

export async function logout(page: Page) {
  await page.getByRole('button', { name: 'Kilépés' }).click();
  await expect(page).toHaveURL(/belepes/);
}
