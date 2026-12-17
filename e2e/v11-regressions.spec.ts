import { expect, test } from '@playwright/test';
import { USERS, login, newContext } from './helpers';
import { openBoard, todayIso } from './v11-helpers';

/** A független V1.1 audit (A-01…A-04) által talált hibák regressziós próbái. */

test('A-01 globális kereső: Enter-navigáció és Escape után az újabb keresés is ad találatot', async ({ browser }) => {
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await login(page, USERS.dispatcher);
  const input = page.locator('#ff-global-search');
  const firstOption = page.locator('#ff-search-list [role=option]').first();
  await input.click();
  await input.fill('Példa');
  await expect(firstOption).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).not.toHaveURL(/szervezes/);
  await expect(input).toBeFocused();
  await input.pressSequentially('Pé');
  await expect(firstOption).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#ff-search-list')).toHaveCount(0);
  // a fókusz a mezőben marad; újragépelés (a keresőmező Escape-re natívan ürülhet)
  await expect(input).toBeFocused();
  await input.press('Control+A');
  await input.pressSequentially('Példa');
  await expect(firstOption).toBeVisible();
  await ctx.close();
});

test('A-02 / A-03 kiosztó párbeszéd: Tab és Shift+Tab bent marad; dátumváltás után Mégse → eredeti nap', async ({ browser }) => {
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await login(page, USERS.dispatcher);
  await openBoard(page, todayIso());
  const before = await page.getByLabel('Dátum').inputValue();
  await page.locator('[data-job-id]').first().getByRole('button', { name: 'Kiosztás…' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Technikus')).toBeFocused();
  const inside = () => page.evaluate(() => !!document.activeElement?.closest('[role=dialog]'));
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    expect(await inside()).toBe(true);
  }
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Shift+Tab');
    expect(await inside()).toBe(true);
  }
  await dialog.getByLabel('Dátum').fill('2027-01-12');
  await dialog.getByRole('button', { name: 'Mégse', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel('Dátum')).toHaveValue(before);
  await ctx.close();
});

test('A-04 60 perces vízszintes kártyán a teljes időtartam (kezdés és vég) látható', async ({ browser }) => {
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await login(page, USERS.dispatcher);
  await openBoard(page, todayIso());
  await expect(page.locator('ff-day-timeline')).toHaveClass(/ff-tl-h/);
  const card = page.locator('[data-visit-id="v-v11-szabo-1"]');
  await card.scrollIntoViewIfNeeded();
  const cb = (await card.boundingBox())!;
  for (const part of await card.locator('.ff-tl-ev-time > span').all()) {
    const b = (await part.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(cb.x - 0.5);
    expect(b.x + b.width).toBeLessThanOrEqual(cb.x + cb.width + 0.5);
    expect(b.y + b.height).toBeLessThanOrEqual(cb.y + cb.height + 0.5);
  }
  await expect(card.locator('.ff-tl-ev-time')).toHaveText('10:30–11:30');
  await ctx.close();
});
