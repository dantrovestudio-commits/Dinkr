import { expect, test } from '@playwright/test';

test('PWA service worker keeps the app usable after an offline reload and navigation', async ({ page, context }) => {
  await page.goto('./');
  await expect(page.locator('main h1')).toContainText('Run your club here');

  // Wait for the generated service worker to install/activate, then reload once
  // so the page is controlled by it.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 20_000 });
  await expect(page.locator('main h1')).toContainText('Run your club here');

  await context.setOffline(true);
  try {
    await page.reload();
    await expect(page.locator('main h1')).toContainText('Run your club here');
    await expect(page.locator('.topbar .brand')).toBeVisible();

    await page.locator('.nav-pill').getByRole('button', { name: 'Players', exact: true }).click();
    await expect(page).toHaveURL(/#\/players$/);
    await expect(page.locator('main h1')).toHaveText('Players');

    await page.reload();
    await expect(page).toHaveURL(/#\/players$/);
    await expect(page.locator('main h1')).toHaveText('Players');
    await expect(page.getByText('No players stored yet')).toBeVisible();

    await page.locator('.nav-pill').getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(page.locator('main h1')).toHaveText('Settings');
    await expect(page.getByText('Club database backups')).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
});
