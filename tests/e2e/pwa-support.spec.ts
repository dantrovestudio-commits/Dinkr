import { expect, test } from '@playwright/test';
import { collectConsoleErrors } from './helpers';

test('stays usable and quiet when service workers are unsupported (M1-LOW-1)', async ({ page }) => {
  const errors = collectConsoleErrors(page);
  await page.addInitScript(() => {
    // Simulate a browser/context that does not expose Service Worker support.
    delete (Navigator.prototype as unknown as { serviceWorker?: unknown }).serviceWorker;
  });
  await page.goto('./');

  await expect(page.locator('main h1')).toContainText('Run your club here');
  expect(await page.evaluate(() => 'serviceWorker' in navigator)).toBe(false);

  // One heartbeat interval: the unguarded access used to throw here every 5 s.
  await page.waitForTimeout(6_000);
  expect(errors).toEqual([]);
});
