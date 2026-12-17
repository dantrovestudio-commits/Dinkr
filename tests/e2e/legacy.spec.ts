import { expect, test } from '@playwright/test';
import {
  CLUB_DB_KEY,
  LEGACY_LIVE_KEY,
  legacyLiveFixture,
  seedLocalStorage,
} from './helpers';

test.describe('transitional legacy live route', () => {
  test('cannot create a new legacy match and shows a truthful empty state on #/live', async ({ page }) => {
    await page.goto('./#/live');

    await expect(page.locator('main h1')).toHaveText('No resumable legacy match');
    await expect(page.getByText(/only reopens an existing valid legacy unfinished match/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /Start match/i })).toHaveCount(0);
    await expect(page.getByText('Set up your match')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Start live session/i })).toHaveCount(0);

    expect(await page.evaluate((key) => localStorage.getItem(key), LEGACY_LIVE_KEY)).toBeNull();
    const db = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), CLUB_DB_KEY);
    expect(db.matches).toEqual([]);
    expect(db.players).toEqual([]);

    await page.getByRole('button', { name: 'Back to dashboard' }).click();
    await expect(page).toHaveURL(/#\/dashboard$/);
    await expect(page.locator('main h1')).toContainText('Run your club here');
  });

  test('finishing a legacy match clears only the legacy snapshot and never writes to v2 or v1 history/stats', async ({ page }) => {
    const snapshot = legacyLiveFixture();
    const legacyKeys = {
      'dinkr.history.v1': JSON.stringify([{ id: 'old-history' }]),
      'dinkr.rsvps.v1': JSON.stringify({ event1: true }),
      'dinkr.stats.v1': JSON.stringify({ rating: 4.25, winRate: 0.6, sessions: 12, streak: 2, wins: 7, losses: 5 }),
      'dinkr.import-backup.v1': JSON.stringify({ old: 'backup' }),
    };
    await seedLocalStorage(page, { [LEGACY_LIVE_KEY]: JSON.stringify(snapshot), ...legacyKeys });
    await page.goto('./');

    await expect(page.getByText('Legacy unfinished match saved')).toBeVisible();
    const clubRawBefore = await page.evaluate((key) => localStorage.getItem(key)!, CLUB_DB_KEY);
    expect(JSON.parse(clubRawBefore).matches).toEqual([]);

    await page.getByRole('button', { name: 'Resume' }).click();
    await expect(page).toHaveURL(/#\/live$/);

    await page.getByRole('button', { name: 'End match' }).click();
    const summary = page.getByRole('dialog', { name: 'Match summary' });
    await expect(summary).toBeVisible();
    await expect(summary).toContainText('Match ended early');

    await summary.getByRole('button', { name: /Finish & back to dashboard/i }).click();
    await expect(page).toHaveURL(/#\/dashboard$/);
    await expect(summary).toHaveCount(0);
    await expect(page.getByText('Legacy unfinished match saved')).toHaveCount(0);

    expect(await page.evaluate((key) => localStorage.getItem(key), LEGACY_LIVE_KEY)).toBeNull();
    expect(await page.evaluate((key) => localStorage.getItem(key), CLUB_DB_KEY)).toBe(clubRawBefore);
    for (const [key, value] of Object.entries(legacyKeys)) {
      expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBe(value);
    }
    const db = JSON.parse(clubRawBefore);
    expect(db.matches).toEqual([]);
    expect(db.liveMatchSnapshots).toEqual([]);
    expect(db.ratingApplications).toEqual([]);
  });

  test('unreadable legacy snapshot is rescued before explicit discard and leaves the club database untouched', async ({ page }) => {
    const raw = '{"version":1,"broken":';
    const history = JSON.stringify([{ id: 'legacy-history-kept' }]);
    await seedLocalStorage(page, { [LEGACY_LIVE_KEY]: raw, 'dinkr.history.v1': history });
    await page.goto('./');

    await expect(page.getByText("Saved legacy match couldn't be read")).toBeVisible();
    const clubRawBefore = await page.evaluate((key) => localStorage.getItem(key)!, CLUB_DB_KEY);

    await page.getByRole('button', { name: 'Discard', exact: true }).click();
    let dialog = page.getByRole('dialog', { name: 'Clear the unreadable legacy snapshot?' });
    await expect(dialog).toContainText('dinkr.unreadable.dinkr.live.v1');
    await expect(dialog).toContainText(/Legacy history, RSVPs, stats, and the club database are not changed/i);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    expect(await page.evaluate((key) => localStorage.getItem(key), LEGACY_LIVE_KEY)).toBe(raw);

    await page.getByRole('button', { name: 'Discard', exact: true }).click();
    dialog = page.getByRole('dialog', { name: 'Clear the unreadable legacy snapshot?' });
    await dialog.getByRole('button', { name: 'Save rescue copy & clear' }).click();
    await expect(dialog).toHaveCount(0);

    expect(await page.evaluate((key) => localStorage.getItem(key), LEGACY_LIVE_KEY)).toBeNull();
    expect(await page.evaluate(() => localStorage.getItem('dinkr.unreadable.dinkr.live.v1'))).toBe(raw);
    expect(await page.evaluate(() => localStorage.getItem('dinkr.history.v1'))).toBe(history);
    expect(await page.evaluate((key) => localStorage.getItem(key), CLUB_DB_KEY)).toBe(clubRawBefore);
    await expect(page.getByText("Saved legacy match couldn't be read")).toHaveCount(0);
  });

  test('keeps the legacy snapshot recoverable when completion cannot remove it', async ({ page }) => {
    const snapshotRaw = JSON.stringify(legacyLiveFixture());
    const history = JSON.stringify([{ id: 'legacy-history-kept' }]);
    await page.addInitScript(({ snapshot, historyValue }) => {
      if (!location.origin.startsWith('http')) return;
      const originalRemove = Storage.prototype.removeItem;
      Storage.prototype.removeItem = function (key: string) {
        if (key === 'dinkr.live.v1') return;
        return originalRemove.call(this, key);
      };
      if (localStorage.getItem('dinkr.live.v1') === null) localStorage.setItem('dinkr.live.v1', snapshot);
      if (localStorage.getItem('dinkr.history.v1') === null) localStorage.setItem('dinkr.history.v1', historyValue);
    }, { snapshot: snapshotRaw, historyValue: history });

    await page.goto('./');
    const clubRawBefore = await page.evaluate((key) => localStorage.getItem(key)!, CLUB_DB_KEY);
    await page.getByRole('button', { name: 'Resume' }).click();
    await page.getByRole('button', { name: 'End match' }).click();

    const summary = page.getByRole('dialog', { name: 'Match summary' });
    await expect(summary).toBeVisible();
    await summary.getByRole('button', { name: /Finish & back to dashboard/i }).click();

    // Completion failed: the host stays on #/live, sees the warning, and the snapshot is still stored.
    await expect(page).toHaveURL(/#\/live$/);
    await expect(summary).toBeVisible();
    await expect(summary.getByText(/Couldn't save the result/i)).toBeVisible();
    const snapshotAfter = await page.evaluate((key) => localStorage.getItem(key), LEGACY_LIVE_KEY);
    expect(snapshotAfter).not.toBeNull();
    expect(JSON.parse(snapshotAfter!).core.a).toBe(0);
    expect(await page.evaluate((key) => localStorage.getItem(key), CLUB_DB_KEY)).toBe(clubRawBefore);
  });

  test('a resumed early-ended match opens on a non-dismissible finished summary', async ({ page }) => {
    const snapshot = legacyLiveFixture({ a: 5, b: 3, endedEarly: true, recorded: false });
    await seedLocalStorage(page, { [LEGACY_LIVE_KEY]: JSON.stringify(snapshot) });
    await page.goto('./');

    await page.getByRole('button', { name: 'Resume' }).click();
    const summary = page.getByRole('dialog', { name: 'Match summary' });
    await expect(summary).toBeVisible();
    await expect(summary).toContainText('Match ended early');
    await expect(summary).toContainText('Game 1: 5–3');
    await expect(summary.getByRole('button', { name: /Close summary/i })).toHaveCount(0);

    // Escape, scoring keys, undo and side-out cannot dismiss or mutate it.
    await page.keyboard.press('Escape');
    await expect(summary).toBeVisible();
    await page.keyboard.press('1');
    await page.keyboard.press('u');
    await page.keyboard.press('s');
    await page.keyboard.press('p');
    await expect(page.locator('.sb-score.team-a')).toHaveText('5');
    await expect(page.locator('.sb-score.team-b')).toHaveText('3');
    await expect(summary.locator('.gc')).toHaveCount(1);
    await expect(summary).toContainText('Game 1: 5–3');

    const clubRawBefore = await page.evaluate((key) => localStorage.getItem(key)!, CLUB_DB_KEY);
    await summary.getByRole('button', { name: /Finish & back to dashboard/i }).click();
    await expect(page).toHaveURL(/#\/dashboard$/);
    await expect(summary).toHaveCount(0);
    expect(await page.evaluate((key) => localStorage.getItem(key), LEGACY_LIVE_KEY)).toBeNull();
    expect(await page.evaluate((key) => localStorage.getItem(key), CLUB_DB_KEY)).toBe(clubRawBefore);
  });

  test('early end keeps the summary open after a failed finish and retries the same partial game', async ({ page }) => {
    const snapshot = legacyLiveFixture({ a: 5, b: 3 });
    const history = JSON.stringify([{ id: 'legacy-history-kept' }]);
    await seedLocalStorage(page, { [LEGACY_LIVE_KEY]: JSON.stringify(snapshot), 'dinkr.history.v1': history });
    await page.goto('./');
    const clubRawBefore = await page.evaluate((key) => localStorage.getItem(key)!, CLUB_DB_KEY);
    await page.getByRole('button', { name: 'Resume' }).click();

    // Block removal of the legacy snapshot at runtime so the failure can be undone.
    await page.evaluate(() => {
      const original = Storage.prototype.removeItem;
      (window as unknown as { __dinkrOriginalRemove: typeof original }).__dinkrOriginalRemove = original;
      Storage.prototype.removeItem = function (key: string) {
        if (key === 'dinkr.live.v1') return;
        return original.call(this, key);
      };
    });

    await page.getByRole('button', { name: 'End match' }).click();
    const summary = page.getByRole('dialog', { name: 'Match summary' });
    await expect(summary).toBeVisible();
    await expect(summary).toContainText('Match ended early');
    await expect(summary.locator('.gc')).toHaveCount(1);
    await expect(summary).toContainText('Game 1: 5–3');

    // The ended match no longer accepts scoring input.
    await page.keyboard.press('1');
    await page.keyboard.press('u');
    await expect(summary).toContainText('Game 1: 5–3');
    await expect(page.locator('.sb-score.team-a')).toHaveText('5');

    await summary.getByRole('button', { name: /Finish & back to dashboard/i }).click();
    await expect(page).toHaveURL(/#\/live$/);
    await expect(summary).toBeVisible();
    await expect(summary.getByText(/Couldn't save the result/i)).toBeVisible();
    const saved = JSON.parse((await page.evaluate((key) => localStorage.getItem(key), LEGACY_LIVE_KEY))!);
    expect(saved.endedEarly).toBe(true);
    expect(saved.core.a).toBe(5);
    expect(saved.core.b).toBe(3);
    await expect(summary.locator('.gc')).toHaveCount(1);
    await expect(summary).toContainText('Game 1: 5–3');

    // Retry after storage recovers: the same outcome is recorded and the snapshot clears.
    await page.evaluate(() => {
      const w = window as unknown as { __dinkrOriginalRemove: typeof Storage.prototype.removeItem };
      Storage.prototype.removeItem = w.__dinkrOriginalRemove;
    });
    await summary.getByRole('button', { name: /Finish & back to dashboard/i }).click();
    await expect(page).toHaveURL(/#\/dashboard$/);
    await expect(summary).toHaveCount(0);
    expect(await page.evaluate((key) => localStorage.getItem(key), LEGACY_LIVE_KEY)).toBeNull();
    expect(await page.evaluate(() => localStorage.getItem('dinkr.history.v1'))).toBe(history);
    expect(await page.evaluate((key) => localStorage.getItem(key), CLUB_DB_KEY)).toBe(clubRawBefore);
  });
});
