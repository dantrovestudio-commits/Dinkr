import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import {
  CLUB_DB_KEY,
  CLUB_RESCUE_KEY,
  collectConsoleErrors,
} from './helpers';

test.describe('corruption recovery and newer-schema refusal', () => {
  test('preserves raw damaged data, explains state, requires confirmation, recovers empty, and leaves legacy records untouched', async ({ page }) => {
    const errors = collectConsoleErrors(page);
    await page.goto('./');

    const corruptRaw = '{"schemaVersion":2,"players":[';
    const legacy = {
      'dinkr.history.v1': JSON.stringify([{ id: 'legacy-match' }]),
      'dinkr.rsvps.v1': JSON.stringify({ e1: true }),
      'dinkr.stats.v1': JSON.stringify({ legacy: 'stats' }),
      'dinkr.import-backup.v1': JSON.stringify({ legacy: 'safety' }),
    };
    await page.evaluate(({ raw, legacyKeys }) => {
      localStorage.removeItem('dinkr.club.v2');
      localStorage.removeItem('dinkr.unreadable.dinkr.club.v2');
      localStorage.setItem('dinkr.club.v2', raw);
      for (const [key, value] of Object.entries(legacyKeys)) localStorage.setItem(key, value);
    }, { raw: corruptRaw, legacyKeys: legacy });

    await page.reload();

    await expect(page.getByRole('heading', { name: "The club database on this device couldn't be read" })).toBeVisible();
    await expect(page.getByText(/not overwritten/i).first()).toBeVisible();
    await expect(page.getByText('Why it was rejected')).toBeVisible();
    await expect(page.locator('.recovery-rescue.ok')).toContainText('Rescue copy saved.');
    await expect(page.locator('.recovery-rescue.ok')).toContainText(CLUB_RESCUE_KEY);

    // Corrupted data was not overwritten with an empty database; raw rescue copy preserved byte-for-byte.
    expect(await page.evaluate((key) => localStorage.getItem(key), CLUB_DB_KEY)).toBe(corruptRaw);
    expect(await page.evaluate((key) => localStorage.getItem(key), CLUB_RESCUE_KEY)).toBe(corruptRaw);
    for (const [key, value] of Object.entries(legacy)) {
      expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBe(value);
    }

    // Raw download gives the host an off-device copy.
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download damaged data' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^dinkr-damaged-club-data-.*\.txt$/);
    const downloaded = readFileSync(await download.path()!, 'utf8');
    expect(downloaded).toBe(corruptRaw);

    // Reset requires explicit confirmation and recommends a backup; Cancel changes nothing.
    await page.getByRole('button', { name: 'Reset to empty club database' }).click();
    let dialog = page.getByRole('dialog', { name: 'Reset to an empty club database?' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(/Current backup recommendation/i);
    await expect(dialog).toContainText(CLUB_RESCUE_KEY);
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(await page.evaluate((key) => localStorage.getItem(key), CLUB_DB_KEY)).toBe(corruptRaw);

    await page.getByRole('button', { name: 'Reset to empty club database' }).click();
    dialog = page.getByRole('dialog', { name: 'Reset to an empty club database?' });
    await dialog.getByRole('button', { name: 'Reset to empty database' }).click();
    await expect(dialog).toHaveCount(0);

    // Recovered state is clearly explained: empty database plus preserved rescue copy.
    await expect(page.locator('.notice-banner.recovered')).toContainText('Recovered state:');
    await expect(page.locator('.notice-banner.recovered')).toContainText('new empty club database');
    await expect(page.locator('.notice-banner.recovered')).toContainText(CLUB_RESCUE_KEY);
    await expect(page.locator('.chip.lime').filter({ hasText: 'Recovered · empty club database' })).toBeVisible();
    await expect(page.locator('main h1')).toContainText('Run your club here');

    const fresh = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), CLUB_DB_KEY);
    expect(fresh.schemaVersion).toBe(3);
    expect(fresh.players).toEqual([]);
    expect(fresh.matches).toEqual([]);
    expect(fresh.events).toEqual([]);
    expect(fresh.ratingApplications).toEqual([]);

    // Rescue copy and legacy keys remain intact after recovery and reload.
    expect(await page.evaluate((key) => localStorage.getItem(key), CLUB_RESCUE_KEY)).toBe(corruptRaw);
    for (const [key, value] of Object.entries(legacy)) {
      expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBe(value);
    }
    await page.reload();
    await expect(page.locator('main h1')).toContainText('Run your club here');
    expect(await page.evaluate((key) => localStorage.getItem(key), CLUB_RESCUE_KEY)).toBe(corruptRaw);

    expect(errors).toEqual([]);
  });

  test('refuses to open a newer schema version without touching or rescuing it', async ({ page }) => {
    await page.goto('./');
    const newerRaw = JSON.stringify({ schemaVersion: 9, marker: 'from a future build' });
    await page.evaluate(({ key, raw }) => {
      localStorage.removeItem('dinkr.unreadable.dinkr.club.v2');
      localStorage.setItem(key, raw);
    }, { key: CLUB_DB_KEY, raw: newerRaw });
    await page.reload();

    await expect(page.getByRole('heading', { name: 'This device has club data from a newer Dinkr version' })).toBeVisible();
    await expect(page.getByText(/schema version/i).first()).toBeVisible();
    await expect(page.getByRole('alert')).toContainText('9');
    await expect(page.getByText(/left untouched/i)).toBeVisible();

    expect(await page.evaluate((key) => localStorage.getItem(key), CLUB_DB_KEY)).toBe(newerRaw);
    expect(await page.evaluate((key) => localStorage.getItem(key), CLUB_RESCUE_KEY)).toBeNull();
    expect(await page.evaluate((key) => localStorage.getItem(key), 'dinkr.club.safety.v2')).toBeNull();
  });
});
