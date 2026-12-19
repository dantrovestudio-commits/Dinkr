import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import {
  CLUB_DB_KEY,
  RESTORE_SAFETY_KEY,
  backupWithPlayer,
  collectConsoleErrors,
  emptyClubPayload,
} from './helpers';

async function chooseBackup(page: Page, name: string, content: string) {
  const chooserPromise = page.waitForEvent('filechooser');
  await page.locator('.backup-card').getByRole('button', { name: 'Restore backup' }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(content, 'utf8') });
}

test.describe('format-2 backup, restore and safety copies', () => {
  test('validates before changing anything, rejects legacy format 1, restores with safety copy, persists, and exports format 2', async ({ page }) => {
    const errors = collectConsoleErrors(page);
    await page.goto('./#/settings');
    const rawBefore = await page.evaluate((key) => localStorage.getItem(key)!, CLUB_DB_KEY);
    const legacy = {
      'dinkr.history.v1': '[]',
      'dinkr.rsvps.v1': '{}',
      'dinkr.stats.v1': '{"legacy":true}',
      'dinkr.live.v1': '{"version":1,"state":"kept"}',
      'dinkr.import-backup.v1': '{"old":true}',
    };
    await page.evaluate((items) => {
      for (const [key, value] of Object.entries(items)) localStorage.setItem(key, value);
    }, legacy);

    // 1. Invalid JSON: read-only validation, clear error, nothing changed.
    await chooseBackup(page, 'broken.json', '{not json');
    let dialog = page.getByRole('dialog', { name: "That backup couldn't be restored" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(/isn't readable/i);
    await expect(dialog).toContainText(/Nothing was changed/i);
    await expect(page.getByRole('dialog', { name: 'Restore this backup?' })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(await page.evaluate((key) => localStorage.getItem(key), CLUB_DB_KEY)).toBe(rawBefore);

    // 2. Legacy format 1 is refused in the new UI and never migrated.
    const legacyBackup = JSON.stringify({
      app: 'Dinkr',
      kind: 'dinkr-backup',
      format: 1,
      exportedAt: '2026-01-01T00:00:00.000Z',
      data: { 'dinkr.history.v1': [] },
    });
    await chooseBackup(page, 'legacy-format-1.json', legacyBackup);
    dialog = page.getByRole('dialog', { name: "That backup couldn't be restored" });
    await expect(dialog).toContainText(/Legacy format-1 backups are not imported/i);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    expect(await page.evaluate((key) => localStorage.getItem(key), CLUB_DB_KEY)).toBe(rawBefore);
    for (const [key, value] of Object.entries(legacy)) {
      expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBe(value);
    }

    // 3. Valid backup shows a summary and leaves storage untouched until confirmed.
    const valid = backupWithPlayer('Restored Player');
    await chooseBackup(page, 'dinkr-backup.json', JSON.stringify(valid));
    const confirm = page.getByRole('dialog', { name: 'Restore this backup?' });
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText('1 player');
    await expect(confirm).toContainText('Format 2 · Schema v3');
    await expect(confirm).toContainText(/safety copy/i);
    await expect(confirm).toContainText(/Nothing is merged by name/i);
    expect(await page.evaluate((key) => localStorage.getItem(key), CLUB_DB_KEY)).toBe(rawBefore);

    // 4. Confirm applies replacement, verifies read-back, and keeps the previous document as safety copy.
    await confirm.getByRole('button', { name: 'Restore backup', exact: true }).click();
    await expect(confirm).toHaveCount(0);
    await expect(page.locator('.toast')).toContainText('Backup restored');
    await expect(page.locator('.notice-banner.restored')).toContainText('Restored state:');
    await expect(page.locator('.notice-banner.restored')).toContainText('1 player');

    const after = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), CLUB_DB_KEY);
    expect(after.players).toHaveLength(1);
    expect(after.players[0].fullName).toBe('Restored Player');

    const safety = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), RESTORE_SAFETY_KEY);
    expect(safety.key).toBe(CLUB_DB_KEY);
    expect(safety.existed).toBe(true);
    expect(safety.raw).toBe(rawBefore);

    for (const [key, value] of Object.entries(legacy)) {
      expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBe(value);
    }

    // 5. Restored records are visible from canonical storage and survive reload.
    await page.locator('.nav-pill').getByRole('button', { name: 'Players', exact: true }).click();
    await expect(page.locator('main h1')).toHaveText('Players');
    await expect(page.getByText('Restored Player')).toBeVisible();
    await expect(page.getByText('No players stored yet')).toHaveCount(0);
    await page.reload();
    await expect(page.locator('main h1')).toHaveText('Players');
    await expect(page.getByText('Restored Player')).toBeVisible();

    await page.locator('.nav-pill').getByRole('button', { name: 'Dashboard', exact: true }).click();
    await expect(page.locator('.kpi-grid .kpi').first().locator('.k-value')).toHaveText('1');
    // After a reload the session-scoped "restored" banner/state is gone, but the restored record is still derived from storage.
    await expect(page.locator('.chip.lime').filter({ hasText: 'Local-first club database' })).toBeVisible();

    // 6. Export produces a single format-2 file containing the restored payload.
    await page.locator('.nav-pill').getByRole('button', { name: 'Settings', exact: true }).click();
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Save backup' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^dinkr-club-backup-\d{4}-\d{2}-\d{2}-\d{4}\.json$/);
    const downloadedPath = await download.path();
    expect(downloadedPath).toBeTruthy();
    const exported = JSON.parse(readFileSync(downloadedPath!, 'utf8'));
    expect(exported).toMatchObject({
      app: 'Dinkr',
      kind: 'dinkr-backup',
      format: 2,
      schemaVersion: 3,
    });
    expect(Number.isNaN(Date.parse(exported.exportedAt))).toBe(false);
    expect(exported.payload.players[0].fullName).toBe('Restored Player');
    expect(exported.payload.settings.divisions).toHaveLength(6);

    // 7. Restoring an empty backup replaces rather than merges by name; the previous state stays in the safety copy.
    const restoredRaw = await page.evaluate((key) => localStorage.getItem(key)!, CLUB_DB_KEY);
    const emptyBackup = { ...backupWithPlayer(), exportedAt: '2026-12-16T13:00:00.000Z', payload: emptyClubPayload() };
    await chooseBackup(page, 'empty-backup.json', JSON.stringify(emptyBackup));
    const emptyConfirm = page.getByRole('dialog', { name: 'Restore this backup?' });
    await expect(emptyConfirm).toContainText(/Empty club database/i);
    await emptyConfirm.getByRole('button', { name: 'Restore backup', exact: true }).click();
    await expect(emptyConfirm).toHaveCount(0);
    const emptyAfter = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), CLUB_DB_KEY);
    expect(emptyAfter.players).toEqual([]);
    const secondSafety = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), RESTORE_SAFETY_KEY);
    expect(secondSafety.raw).toBe(restoredRaw);
    await expect(page.locator('.notice-banner.restored')).toContainText('empty club database');

    expect(errors).toEqual([]);
  });

  test('cancel keeps current data and a failed replacement rolls back to the exact previous database with the safety copy kept', async ({ page }) => {
    await page.goto('./#/settings');
    const original = backupWithPlayer('Original Player', 'original-1').payload;
    const originalRaw = JSON.stringify(original);
    await page.evaluate(({ key, raw }) => localStorage.setItem(key, raw), { key: CLUB_DB_KEY, raw: originalRaw });
    await page.reload();
    await expect(page.locator('main h1')).toHaveText('Settings');
    // Opening the app migrates the stored schema-2 document to the current schema once.
    const currentRaw = (await page.evaluate((key) => localStorage.getItem(key), CLUB_DB_KEY))!;
    expect(JSON.parse(currentRaw).schemaVersion).toBe(3);
    expect(JSON.parse(currentRaw).players[0].fullName).toBe('Original Player');

    // Cancel in the confirmation step changes nothing and creates no safety copy.
    await chooseBackup(page, 'incoming.json', JSON.stringify(backupWithPlayer('Incoming Player', 'incoming-1')));
    const confirm = page.getByRole('dialog', { name: 'Restore this backup?' });
    await expect(confirm).toContainText('1 player');
    await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(confirm).toHaveCount(0);
    expect(await page.evaluate((key) => localStorage.getItem(key), CLUB_DB_KEY)).toBe(currentRaw);
    expect(await page.evaluate((key) => localStorage.getItem(key), RESTORE_SAFETY_KEY)).toBeNull();

    // Arm a one-shot quota failure for the replacement write of the club document.
    await page.evaluate((key) => {
      const originalSetItem = Storage.prototype.setItem;
      let fired = false;
      Storage.prototype.setItem = function (k: string, v: string) {
        if (!fired && k === key) {
          fired = true;
          throw new DOMException('Simulated quota failure', 'QuotaExceededError');
        }
        return originalSetItem.call(this, k, v);
      };
    }, CLUB_DB_KEY);

    await chooseBackup(page, 'incoming.json', JSON.stringify(backupWithPlayer('Incoming Player', 'incoming-1')));
    const failingConfirm = page.getByRole('dialog', { name: 'Restore this backup?' });
    await failingConfirm.getByRole('button', { name: 'Restore backup', exact: true }).click();

    const errorDialog = page.getByRole('dialog', { name: "That backup couldn't be restored" });
    await expect(errorDialog).toBeVisible();
    await expect(errorDialog.getByRole('alert')).toContainText('previous club database was put back completely');
    await expect(page.locator('.notice-banner.restored')).toHaveCount(0);

    // The stored club document is byte-identical to the pre-restore value and the incoming record was not applied.
    expect(await page.evaluate((key) => localStorage.getItem(key), CLUB_DB_KEY)).toBe(currentRaw);
    const stored = JSON.parse(currentRaw);
    expect(stored.players.map((p: { fullName: string }) => p.fullName)).toEqual(['Original Player']);
    const safety = JSON.parse(await page.evaluate((key) => localStorage.getItem(key)!, RESTORE_SAFETY_KEY));
    expect(safety.existed).toBe(true);
    expect(safety.raw).toBe(currentRaw);

    // Closing the error dialog leaves the host on Settings with the original data intact.
    await errorDialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(errorDialog).toHaveCount(0);
    await page.locator('.nav-pill').getByRole('button', { name: 'Players', exact: true }).click();
    await expect(page.getByText('Original Player')).toBeVisible();
    await expect(page.getByText('Incoming Player')).toHaveCount(0);
  });
});
