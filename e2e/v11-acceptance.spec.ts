/**
 * V1.1 gyors elfogadási próba (megbízás): Pécs terület → 60 perces riasztóhiba → alkalmas kollégák →
 * függőleges → világos → kiosztás → újranyitás után marad a megjelenés és a foglalás → egy másik
 * munkaszervező ugyanazon a gépen sötét, vízszintes nézettel indul.
 */
import { expect, test } from '@playwright/test';
import { USERS, login } from './helpers';
import { V11_SHOTS, logout, openBoard, setTheme, workingDayAhead } from './v11-helpers';

test('Gyors elfogadási próba', async ({ browser }) => {
  // világos OS: az alapértelmezésnek ettől függetlenül sötétnek kell lennie
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light', locale: 'hu-HU', timezoneId: 'Europe/Budapest' });
  const page = await ctx.newPage();
  await login(page, USERS.dispatcher);
  await expect(page).toHaveURL(/szervezes/);
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'dark');
  await expect(page.locator('ff-day-timeline')).toHaveClass(/ff-tl-h/);

  // 1. Pécs terület
  await page.getByLabel('Terület', { exact: true }).selectOption({ label: 'Pécs és környéke' });
  const job = page.locator('[data-job-id="wo-v11-riaszto"]');
  // 2. 60 perces riasztóhiba a várólistán
  await expect(job).toContainText('Riasztóhiba elhárítása');
  await expect(job).toContainText('60 perc');
  // 3. alkalmas kollégák
  await job.getByRole('button', { name: /kijelölés/ }).click();
  await expect(page.locator('[data-row-tech="u-nagy"]')).toContainText('Alkalmas');
  await expect(page.locator('[data-row-tech="u-toth"]')).toContainText('Alkalmas');
  await expect(page.getByTestId('eligible-summary')).toHaveText(/2 \/ 2 technikus/);
  await page.screenshot({ path: `${V11_SHOTS}/elfogadas-1-alkalmas-kollegak.png` });
  // 4. függőleges, 5. világos
  await page.getByRole('button', { name: 'Függőleges' }).click();
  await expect(page.locator('ff-day-timeline')).toHaveClass(/ff-tl-v/);
  await setTheme(page, 'Világos');
  await page.screenshot({ path: `${V11_SHOTS}/elfogadas-2-fuggoleges-vilagos.png` });

  // 6. kiosztás
  const day = workingDayAhead(1);
  await job.getByRole('button', { name: 'Kiosztás…' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Technikus').selectOption({ label: 'Nagy Noémi' });
  await dialog.getByLabel('Dátum').fill(day);
  await dialog.getByLabel('Kezdés').selectOption('14:00');
  await expect(dialog.getByTestId('preview-status')).toContainText('szabad és alkalmas');
  await page.screenshot({ path: `${V11_SHOTS}/elfogadas-3-elonezet.png` });
  await dialog.getByTestId('assign-confirm').click();
  await expect(dialog).toHaveCount(0);
  await expect(job).toHaveCount(0);
  const card = page.getByRole('button', { name: /Uránváros.*14:00–15:00, Nagy Noémi, Ütemezve/ });
  await expect(card).toBeVisible();

  // 7. újranyitás: a megjelenés és a foglalás megmarad
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'light');
  await expect(page.locator('ff-day-timeline')).toHaveClass(/ff-tl-v/);
  await page.getByLabel('Dátum').fill(day);
  await expect(card).toBeVisible();
  await page.screenshot({ path: `${V11_SHOTS}/elfogadas-4-ujranyitas.png` });

  // 8. másik munkaszervező ugyanazon a gépen: sötét, vízszintes
  await logout(page);
  await login(page, USERS.kovacs);
  await openBoard(page);
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'dark');
  await expect(page.locator('ff-day-timeline')).toHaveClass(/ff-tl-h/);
  await page.screenshot({ path: `${V11_SHOTS}/elfogadas-5-masik-szervezo.png` });
  await ctx.close();
});
