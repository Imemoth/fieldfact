import { expect, type Browser, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-require-imports
const pdfParse = require('pdf-parse/lib/pdf-parse.js') as (b: Buffer) => Promise<{ text: string }>;

export const PASSWORD = 'Demo-1234!';
export const USERS = {
  admin: 'admin@fieldfact-demo.example.test',
  dispatcher: 'szervezo@fieldfact-demo.example.test',
  kovacs: 'kovacs.kristof@fieldfact-demo.example.test',
  toth: 'toth.tamas@fieldfact-demo.example.test',
};
export const MOBILE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
export const DESKTOP = { viewport: { width: 1440, height: 900 } };
export const SHOTS = 'artifacts/screenshots';

export async function login(page: Page, email: string) {
  await page.goto('/belepes');
  await page.getByLabel('E-mail-cím').fill(email);
  await page.getByLabel('Jelszó').fill(PASSWORD);
  await page.getByRole('button', { name: 'Belépés' }).click();
  await expect(page).not.toHaveURL(/belepes/);
}

export async function newContext(browser: Browser, mobile = false) {
  return browser.newContext({ ...(mobile ? MOBILE : DESKTOP), locale: 'hu-HU', timezoneId: 'Europe/Budapest', acceptDownloads: true });
}

export async function pdfTextFromDownload(page: Page, trigger: () => Promise<unknown>): Promise<{ text: string; filename: string }> {
  const [download] = await Promise.all([page.waitForEvent('download'), trigger()]);
  const path = await download.path();
  const buf = await readFile(path!);
  expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
  return { text: (await pdfParse(buf)).text, filename: download.suggestedFilename() };
}

/** A helyi levélnézetben megnyitja a legfrissebb, adott tárgyú levelet. */
export async function openMail(page: Page, to: string, subject: RegExp) {
  await page.goto('/fejleszto/levelek');
  const item = page.getByRole('button').filter({ hasText: to }).filter({ hasText: subject }).first();
  await expect(item).toBeVisible();
  await item.click();
  await expect(page.getByTestId('mail-to')).toHaveText(to);
}
