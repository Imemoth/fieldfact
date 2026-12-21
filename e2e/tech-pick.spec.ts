/** Naptár: a technikus nevére kattintva rászűr, és megjelennek a neki kiosztott munkák. */
import { expect, test } from '@playwright/test';
import { SHOTS, USERS, login, newContext } from './helpers';

test('Naptár: technikus nevére kattintás → szűrés és kiosztott munkák', async ({ browser }) => {
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await login(page, USERS.dispatcher);
  await page.goto('/szervezes');
  const picks = page.getByTestId('tech-pick');
  await expect(picks.first()).toBeVisible();
  const rowsBefore = await picks.count();
  expect(rowsBefore).toBeGreaterThan(1);
  const name = (await picks.first().textContent())!.trim();
  await picks.first().click();
  await expect(page.getByTestId('tech-jobs')).toContainText(`${name} kiosztott munkái`);
  await expect(picks).toHaveCount(1);
  await page.screenshot({ path: `${SHOTS}/tech-pick-01.png`, fullPage: true });
  await page.getByTestId('tech-jobs').getByRole('button', { name: 'Technikusszűrő törlése' }).click();
  await expect(picks).toHaveCount(rowsBefore);
  await ctx.close();
});
