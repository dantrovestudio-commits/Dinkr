import { expect, test, type Page } from '@playwright/test';
import {
  CLUB_DB_KEY,
  backupWithPlayer,
  collectConsoleErrors,
} from './helpers';

async function openBackupChooser(page: Page, fileName: string, content: string) {
  const chooserPromise = page.waitForEvent('filechooser');
  await page.locator('.backup-card').getByRole('button', { name: 'Restore backup' }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles({
    name: fileName,
    mimeType: 'application/json',
    buffer: Buffer.from(content, 'utf8'),
  });
}

test.describe('Phase 1 foundation', () => {
  test('fresh install starts with zero club records and no demo content', async ({ page }) => {
    const errors = collectConsoleErrors(page);
    await page.goto('./');

    await expect(page).toHaveURL(/#\/dashboard$/);
    await expect(page.locator('main h1')).toContainText('Run your club here');
    await expect(page.locator('.chip.lime').filter({ hasText: 'New empty club database' })).toBeVisible();

    const keys = await page.evaluate(() => Object.keys(localStorage).sort());
    // M-1 keeps an ephemeral cross-tab coordination lease. It is not club data,
    // is never backed up, and is the only non-club key allowed on a fresh install.
    const coordinationKeys = keys.filter((key) => key.startsWith('dinkr.pwa.coord.v1.'));
    expect(keys.filter((key) => !key.startsWith('dinkr.pwa.coord.v1.'))).toEqual([CLUB_DB_KEY]);
    for (const coordinationKey of coordinationKeys) {
      expect(coordinationKey).toMatch(/^dinkr\.pwa\.coord\.v1\.tab\./);
    }

    const db = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), CLUB_DB_KEY);
    expect(db.schemaVersion).toBe(3);
    expect(db.players).toEqual([]);
    expect(db.matches).toEqual([]);
    expect(db.openPlaySessions).toEqual([]);
    expect(db.events).toEqual([]);
    expect(db.tournaments).toEqual([]);
    expect(db.ratingApplications).toEqual([]);
    expect(db.activityLog).toEqual([]);
    expect(db.settings.divisions).toHaveLength(6);

    // No demo records, fake notifications or new legacy-match creation entry points.
    await expect(page.getByText('Alex Rivera')).toHaveCount(0);
    await expect(page.getByText('Maya Chen')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Start live session/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /notifications/i })).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('all module routes render truthful empty states from the stored database', async ({ page }) => {
    await page.goto('./');
    const rawBefore = await page.evaluate((key) => localStorage.getItem(key), CLUB_DB_KEY);

    const expectations: Array<{ label: string; heading: string; emptyText: RegExp }> = [
      { label: 'Players', heading: 'Players', emptyText: /No players stored yet/i },
      { label: 'Open Play', heading: 'Open Play', emptyText: /No Open Play sessions stored yet/i },
      { label: 'Ratings', heading: 'Ratings', emptyText: /No player ratings yet/i },
      { label: 'Events', heading: 'Events', emptyText: /No events stored yet/i },
      { label: 'Tournaments', heading: 'Tournaments', emptyText: /No tournaments stored yet/i },
      { label: 'Settings', heading: 'Settings', emptyText: /Club database backups/i },
    ];

    for (const item of expectations) {
      await page.locator('.nav-pill').getByRole('button', { name: item.label, exact: true }).click();
      await expect(page.locator('main h1')).toHaveText(item.heading);
      await expect(page.getByText(item.emptyText).first()).toBeVisible();
    }

    // Read-only shells and settings view do not mutate stored club data.
    expect(await page.evaluate((key) => localStorage.getItem(key), CLUB_DB_KEY)).toBe(rawBefore);
  });

  test('routing supports navigation, reload, back/forward and unknown-hash fallback', async ({ page }) => {
    await page.goto('./');
    await expect(page).toHaveURL(/#\/dashboard$/);

    await page.locator('.nav-pill').getByRole('button', { name: 'Players', exact: true }).click();
    await expect(page).toHaveURL(/#\/players$/);
    await expect(page.locator('main h1')).toHaveText('Players');

    await page.locator('.nav-pill').getByRole('button', { name: 'Events', exact: true }).click();
    await expect(page).toHaveURL(/#\/events$/);
    await expect(page.locator('main h1')).toHaveText('Events');

    await page.goBack();
    await expect(page).toHaveURL(/#\/players$/);
    await expect(page.locator('main h1')).toHaveText('Players');

    await page.goForward();
    await expect(page).toHaveURL(/#\/events$/);
    await expect(page.locator('main h1')).toHaveText('Events');

    await page.reload();
    await expect(page).toHaveURL(/#\/events$/);
    await expect(page.locator('main h1')).toHaveText('Events');

    await page.goto('./#/not-a-real-route');
    await expect(page).toHaveURL(/#\/dashboard$/);
    await expect(page.locator('main h1')).toContainText('Run your club here');

    await page.goto('./#/settings');
    await expect(page.locator('main h1')).toHaveText('Settings');
    await expect(page.locator('.nav-pill').getByRole('button', { name: 'Settings', exact: true })).toHaveAttribute('aria-current', 'page');
  });

  test('responsive layout never overflows horizontally at PRD widths and navigation stays reachable', async ({ page }) => {
    const widths = [320, 360, 390, 768, 1024, 1440];
    const routes = [
      ['#/dashboard', 'dashboard'],
      ['#/players', 'Players'],
      ['#/open-play', 'Open Play'],
      ['#/ratings', 'Ratings'],
      ['#/events', 'Events'],
      ['#/tournaments', 'Tournaments'],
      ['#/settings', 'Settings'],
    ] as const;

    for (const width of widths) {
      await page.setViewportSize({ width, height: width <= 390 ? 740 : 900 });
      await page.goto('./');
      await page.evaluate(() => localStorage.clear());
      await page.goto('./#/dashboard');

      for (const [hash, heading] of routes) {
        await page.evaluate((nextHash) => { window.location.hash = nextHash; }, hash);
        if (heading === 'dashboard') {
          await expect(page.locator('main h1')).toContainText('Run your club here');
        } else {
          await expect(page.locator('main h1')).toHaveText(heading);
        }
        await expect(page.locator('main')).toBeVisible();

        const metrics = await page.evaluate(() => {
          const doc = document.documentElement;
          return {
            clientWidth: doc.clientWidth,
            scrollWidth: doc.scrollWidth,
            bodyScrollWidth: document.body.scrollWidth,
          };
        });
        expect(metrics.scrollWidth, `${width}px ${hash} document overflow`).toBeLessThanOrEqual(metrics.clientWidth + 1);
        expect(metrics.bodyScrollWidth, `${width}px ${hash} body overflow`).toBeLessThanOrEqual(metrics.clientWidth + 1);
      }

      const pill = page.locator('.nav-pill');
      const mobile = page.locator('.mobile-nav');
      if (width <= 640) {
        await expect(mobile, `${width}px mobile nav visible`).toBeVisible();
        await expect(pill, `${width}px top nav hidden`).toBeHidden();
        await expect(mobile.getByRole('button')).toHaveCount(7);
        await mobile.getByRole('button', { name: 'Open Play', exact: true }).click();
        await expect(page.locator('main h1')).toHaveText('Open Play');
      } else if (width <= 1020) {
        await expect(pill, `${width}px tablet nav visible`).toBeVisible();
        await expect(mobile, `${width}px mobile nav hidden on tablet`).toBeHidden();
        await expect(pill.getByRole('button')).toHaveCount(7);
        await pill.getByRole('button', { name: 'Tournaments', exact: true }).click();
        await expect(page.locator('main h1')).toHaveText('Tournaments');
      } else {
        await expect(pill, `${width}px desktop nav visible`).toBeVisible();
        await expect(mobile).toBeHidden();
        await expect(pill.getByRole('button')).toHaveCount(7);
        await pill.getByRole('button', { name: 'Settings', exact: true }).click();
        await expect(page.locator('main h1')).toHaveText('Settings');
      }
    }
  });

  test('restore dialog is accessible: focus trap, Escape, focus restore, scroll lock and internal scroll', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 300 });
    await page.goto('./#/settings');

    const valid = JSON.stringify(backupWithPlayer());
    await openBackupChooser(page, 'backup.json', valid);

    const dialog = page.getByRole('dialog', { name: 'Restore this backup?' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('aria-modal', 'true');

    // Body scroll is locked while the dialog is open.
    expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden');

    // Focus starts inside the dialog.
    const focusInside = () => page.evaluate(() => {
      const el = document.activeElement;
      const dlg = document.querySelector('[role="dialog"]');
      return !!el && !!dlg && dlg.contains(el);
    });
    expect(await focusInside()).toBe(true);

    // Tab and Shift+Tab remain trapped inside the dialog.
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab');
      expect(await focusInside()).toBe(true);
    }
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Shift+Tab');
      expect(await focusInside()).toBe(true);
    }

    // The modal scrolls internally on a short screen instead of overflowing the viewport.
    const scrollMetrics = await dialog.evaluate((el) => {
      const style = getComputedStyle(el);
      return {
        overflowY: style.overflowY,
        clientHeight: el.clientHeight,
        scrollHeight: el.scrollHeight,
        viewportHeight: window.innerHeight,
        top: el.getBoundingClientRect().top,
        bottom: el.getBoundingClientRect().bottom,
      };
    });
    expect(scrollMetrics.overflowY).toBe('auto');
    expect(scrollMetrics.top).toBeGreaterThanOrEqual(0);
    expect(scrollMetrics.bottom).toBeLessThanOrEqual(scrollMetrics.viewportHeight + 1);
    expect(scrollMetrics.scrollHeight).toBeGreaterThan(scrollMetrics.clientHeight);
    await dialog.evaluate((el) => { el.scrollTop = 9999; });
    expect(await dialog.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    expect(await page.evaluate(() => document.body.style.overflow)).toBe('');
    // Focus returns to the button that opened the dialog.
    await expect(page.locator('.backup-card').getByRole('button', { name: 'Restore backup' })).toBeFocused();

    // No stored data changed by opening/cancelling the dialog.
    const players = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).players, CLUB_DB_KEY);
    expect(players).toEqual([]);
  });

  test('routing leaves legacy v1 keys untouched', async ({ page }) => {
    await page.goto('./');
    const legacy: Record<string, string> = {
      'dinkr.history.v1': JSON.stringify([{ id: 'legacy-match' }]),
      'dinkr.rsvps.v1': JSON.stringify({ e1: true }),
      'dinkr.stats.v1': JSON.stringify({ rating: 4.25, winRate: 0.5, sessions: 3, streak: 1, wins: 2, losses: 1 }),
      'dinkr.live.v1': '{"version":1,"bad":true}',
      'dinkr.import-backup.v1': '{"old":"safety"}',
    };
    await page.evaluate((items) => {
      for (const [key, value] of Object.entries(items)) localStorage.setItem(key, value);
    }, legacy);

    await page.reload();
    for (const [key, value] of Object.entries(legacy)) {
      expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBe(value);
    }
  });
});
