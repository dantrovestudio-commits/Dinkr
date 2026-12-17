import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  CLUB_DB_KEY,
  LEGACY_LIVE_KEY,
  backupWithPlayer,
  legacyLiveFixture,
} from './helpers';

const SW_PATH = path.resolve('dist/sw.js');

/**
 * Makes sure the page is controlled by the app's active service worker so a
 * later `registration.update()` produces a waiting worker (not a first install).
 */
async function ensureControlled(page: Page, url = './'): Promise<void> {
  await page.goto(url);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) {
    await page.reload();
  }
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
}

async function hasWaitingWorker(page: Page): Promise<boolean> {
  return page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting);
}

/**
 * Publishes a byte-different (but behaviorally identical) service worker to the
 * preview server and asks the registration to check for it. Returns a restore
 * function; the caller must invoke it in `finally`.
 */
async function publishNewWorker(page: Page, tag: string): Promise<() => void> {
  const original = readFileSync(SW_PATH, 'utf8');
  writeFileSync(SW_PATH, `${original}\n// ${tag}\n`);
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    await registration?.update();
  });
  await expect.poll(() => hasWaitingWorker(page), { timeout: 20_000 }).toBe(true);
  return () => writeFileSync(SW_PATH, original);
}

type SentinelWindow = Window & { __updateSentinel?: string };

async function mark(page: Page, value: string): Promise<void> {
  await page.evaluate((v) => {
    (window as SentinelWindow).__updateSentinel = v;
  }, value);
}

async function sentinel(page: Page): Promise<string | undefined> {
  try {
    return await page.evaluate(() => (window as SentinelWindow).__updateSentinel);
  } catch {
    // The page may be navigating during a reload.
    return undefined;
  }
}

test.describe('cross-tab PWA update safety (M-1)', () => {
  test('a tab with an active match is not reloaded when another tab confirms the update', async ({ page, context }) => {
    await page.addInitScript(({ key, raw }) => {
      if (!location.origin.startsWith('http')) return;
      if (localStorage.getItem(key) === null) localStorage.setItem(key, raw);
    }, { key: LEGACY_LIVE_KEY, raw: JSON.stringify(legacyLiveFixture({ a: 5, b: 3 })) });
    await ensureControlled(page);

    const tabB = await context.newPage();
    await ensureControlled(tabB);

    await page.getByRole('button', { name: 'Resume' }).click();
    await expect(page).toHaveURL(/#\/live$/);
    await expect(page.locator('.sb-score.team-a')).toHaveText('5');

    await mark(page, 'A');
    await mark(tabB, 'B');
    let restore = () => {};
    try {
      restore = await publishNewWorker(tabB, `update-safety-match-${Date.now()}`);
      await expect(tabB.locator('.update-banner')).toBeVisible();
      await tabB.getByRole('button', { name: 'Update now' }).click();
      await tabB.getByRole('button', { name: /Reload & update/ }).click();
      await expect(tabB.locator('.update-banner')).toContainText(/Waiting for/);

      // Cancellation withdraws the request and never activates the waiting worker.
      await tabB.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(tabB.locator('.update-banner')).toContainText('Update available');
      await tabB.waitForTimeout(1_500);
      expect(await hasWaitingWorker(tabB)).toBe(true);
      expect(await sentinel(page)).toBe('A');

      // Retry: the busy match tab still blocks activation.
      await tabB.getByRole('button', { name: 'Update now' }).click();
      await tabB.getByRole('button', { name: /Reload & update/ }).click();
      await expect(tabB.locator('.update-banner')).toContainText(/Waiting for/);

      await page.waitForTimeout(3_000);
      expect(await sentinel(page)).toBe('A');
      expect(await sentinel(tabB)).toBe('B');
      expect(await hasWaitingWorker(tabB)).toBe(true);
      await expect(page.locator('.sb-score.team-a')).toHaveText('5');

      // Finishing the match makes both tabs safe; the pending update proceeds.
      await page.getByRole('button', { name: 'End match' }).click();
      const summary = page.getByRole('dialog', { name: 'Match summary' });
      await summary.getByRole('button', { name: /Finish & back to dashboard/ }).click();
      await expect(page).toHaveURL(/#\/dashboard$/);

      await expect.poll(() => sentinel(page), { timeout: 20_000 }).toBeUndefined();
      await expect.poll(() => sentinel(tabB), { timeout: 20_000 }).toBeUndefined();
      await expect.poll(() => hasWaitingWorker(tabB), { timeout: 20_000 }).toBe(false);
    } finally {
      restore();
    }
  });

  test('a tab with an open restore confirmation is not reloaded when another tab confirms the update', async ({ page, context }) => {
    await ensureControlled(page);
    await page.goto('./#/settings');
    await expect(page.locator('main h1')).toHaveText('Settings');

    const tabB = await context.newPage();
    await ensureControlled(tabB);

    const clubRawBefore = await page.evaluate((key) => localStorage.getItem(key), CLUB_DB_KEY);

    const chooserPromise = page.waitForEvent('filechooser');
    await page.locator('.backup-card').getByRole('button', { name: 'Restore backup' }).click();
    const chooser = await chooserPromise;
    await chooser.setFiles({
      name: 'incoming-backup.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(backupWithPlayer('Incoming Player')), 'utf8'),
    });
    const confirm = page.getByRole('dialog', { name: 'Restore this backup?' });
    await expect(confirm).toBeVisible();

    await mark(page, 'A');
    await mark(tabB, 'B');
    let restore = () => {};
    try {
      restore = await publishNewWorker(tabB, `update-safety-restore-${Date.now()}`);
      await expect(tabB.locator('.update-banner')).toBeVisible();
      await tabB.getByRole('button', { name: 'Update now' }).click();
      await tabB.getByRole('button', { name: /Reload & update/ }).click();
      await expect(tabB.locator('.update-banner')).toContainText(/Waiting for/);

      await page.waitForTimeout(3_000);
      expect(await sentinel(page)).toBe('A');
      await expect(confirm).toBeVisible();

      // Leaving the restore operation unblocks the update; nothing was restored.
      await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(confirm).toHaveCount(0);

      await expect.poll(() => sentinel(page), { timeout: 20_000 }).toBeUndefined();
      await expect.poll(() => sentinel(tabB), { timeout: 20_000 }).toBeUndefined();
      await expect.poll(() => hasWaitingWorker(tabB), { timeout: 20_000 }).toBe(false);
      expect(await page.evaluate((key) => localStorage.getItem(key), CLUB_DB_KEY)).toBe(clubRawBefore);
    } finally {
      restore();
    }
  });

  test('idle tabs update immediately once the update is confirmed', async ({ page, context }) => {
    await ensureControlled(page);
    const tabB = await context.newPage();
    await ensureControlled(tabB);
    await mark(page, 'A');
    await mark(tabB, 'B');

    let restore = () => {};
    try {
      restore = await publishNewWorker(tabB, `update-safety-idle-${Date.now()}`);
      await expect(tabB.locator('.update-banner')).toBeVisible();
      await tabB.getByRole('button', { name: 'Update now' }).click();
      await tabB.getByRole('button', { name: /Reload & update/ }).click();

      await expect.poll(() => sentinel(page), { timeout: 20_000 }).toBeUndefined();
      await expect.poll(() => sentinel(tabB), { timeout: 20_000 }).toBeUndefined();
      await expect.poll(() => hasWaitingWorker(tabB), { timeout: 20_000 }).toBe(false);
    } finally {
      restore();
    }
  });

  test('closing a busy tab releases its lease so the update can proceed', async ({ page, context }) => {
    await page.addInitScript(({ key, raw }) => {
      if (!location.origin.startsWith('http')) return;
      if (localStorage.getItem(key) === null) localStorage.setItem(key, raw);
    }, { key: LEGACY_LIVE_KEY, raw: JSON.stringify(legacyLiveFixture({ a: 5, b: 3 })) });
    await ensureControlled(page);
    const tabB = await context.newPage();
    await ensureControlled(tabB);
    await page.getByRole('button', { name: 'Resume' }).click();
    await expect(page).toHaveURL(/#\/live$/);

    await mark(tabB, 'B');
    let restore = () => {};
    try {
      restore = await publishNewWorker(tabB, `update-safety-closed-${Date.now()}`);
      await expect(tabB.locator('.update-banner')).toBeVisible();
      await tabB.getByRole('button', { name: 'Update now' }).click();
      await tabB.getByRole('button', { name: /Reload & update/ }).click();
      await expect(tabB.locator('.update-banner')).toContainText(/Waiting for/);

      await page.close();
      // Either pagehide removes the lease at once or the documented TTL expires.
      await expect.poll(() => sentinel(tabB), { timeout: 25_000 }).toBeUndefined();
      await expect.poll(() => hasWaitingWorker(tabB), { timeout: 25_000 }).toBe(false);
    } finally {
      restore();
    }
  });

  test('fails closed when coordination storage is blocked, then recovers on retry', async ({ page, context }) => {
    await ensureControlled(page);
    const tabB = await context.newPage();
    await ensureControlled(tabB);
    await mark(tabB, 'B');

    let restore = () => {};
    try {
      restore = await publishNewWorker(tabB, `update-safety-blocked-${Date.now()}`);
      await tabB.evaluate(() => {
        const original = Storage.prototype.setItem;
        (window as unknown as { __coordOriginalSet: typeof original }).__coordOriginalSet = original;
        Storage.prototype.setItem = function (key: string, value: string) {
          if (key.startsWith('dinkr.pwa.coord.v1.')) {
            throw new DOMException('Simulated blocked storage', 'QuotaExceededError');
          }
          return original.call(this, key, value);
        };
      });

      await expect(tabB.locator('.update-banner')).toBeVisible();
      await tabB.getByRole('button', { name: 'Update now' }).click();
      await tabB.getByRole('button', { name: /Reload & update/ }).click();
      await expect(tabB.locator('.update-banner')).toContainText('Update paused');
      await tabB.waitForTimeout(2_000);
      expect(await sentinel(tabB)).toBe('B');
      expect(await hasWaitingWorker(tabB)).toBe(true);

      await tabB.evaluate(() => {
        const w = window as unknown as { __coordOriginalSet: typeof Storage.prototype.setItem };
        Storage.prototype.setItem = w.__coordOriginalSet;
      });
      await tabB.getByRole('button', { name: 'Try again' }).click();
      await expect.poll(() => sentinel(tabB), { timeout: 20_000 }).toBeUndefined();
      await expect.poll(() => hasWaitingWorker(tabB), { timeout: 20_000 }).toBe(false);
    } finally {
      restore();
    }
  });
});
