import { expect, test, type Page } from '@playwright/test';
import { CLUB_DB_KEY, backupWithPlayer } from './helpers';

async function chooseBackup(page: Page, content: string) {
  const chooserPromise = page.waitForEvent('filechooser');
  await page.locator('.backup-card').getByRole('button', { name: 'Restore backup' }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles({
    name: 'incoming-backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(content, 'utf8'),
  });
}

async function editClubName(page: Page, name: string) {
  await page.getByRole('button', { name: 'Edit club details' }).click();
  const dialog = page.getByRole('dialog', { name: 'Club details' });
  await dialog.getByLabel('Club name').fill(name);
  await dialog.getByRole('button', { name: 'Save club details' }).click();
  return dialog;
}

test.describe('command baseline after restore and recovery', () => {
  test('a successful restore refreshes the baseline for later edits', async ({ page }) => {
    await page.goto('./#/settings');
    await chooseBackup(page, JSON.stringify(backupWithPlayer('Restored Player')));
    const confirm = page.getByRole('dialog', { name: 'Restore this backup?' });
    await confirm.getByRole('button', { name: 'Restore backup', exact: true }).click();
    await expect(confirm).toHaveCount(0);

    const dialog = await editClubName(page, 'After Restore');
    await expect(dialog).toHaveCount(0);
    expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).settings.clubName, CLUB_DB_KEY)).toBe(
      'After Restore',
    );
    expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).players.length, CLUB_DB_KEY)).toBe(1);
  });

  test('a failed restore does not advance the baseline', async ({ page }) => {
    await page.goto('./#/settings');
    const originalRaw = await page.evaluate((key) => localStorage.getItem(key)!, CLUB_DB_KEY);

    // Arm a one-shot failure for the primary replacement write, as in the backup audit.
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

    await chooseBackup(page, JSON.stringify(backupWithPlayer('Rejected Player')));
    const confirm = page.getByRole('dialog', { name: 'Restore this backup?' });
    await confirm.getByRole('button', { name: 'Restore backup', exact: true }).click();
    const errorDialog = page.getByRole('dialog', { name: "That backup couldn't be restored" });
    await expect(errorDialog).toBeVisible();
    await errorDialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(errorDialog).toHaveCount(0);

    // Primary data and baseline are unchanged, so a normal edit still saves.
    expect(await page.evaluate((key) => localStorage.getItem(key), CLUB_DB_KEY)).toBe(originalRaw);
    const dialog = await editClubName(page, 'After Failed Restore');
    await expect(dialog).toHaveCount(0);
    expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).settings.clubName, CLUB_DB_KEY)).toBe(
      'After Failed Restore',
    );
  });

  test('a successful recovery refreshes the baseline for later edits', async ({ page }) => {
    await page.goto('./');
    await page.evaluate((key) => {
      localStorage.setItem(key, '{"schemaVersion":2,"players":[');
    }, CLUB_DB_KEY);
    await page.reload();
    await expect(
      page.getByRole('heading', { name: "The club database on this device couldn't be read" }),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Reset to empty club database' }).click();
    const reset = page.getByRole('dialog', { name: 'Reset to an empty club database?' });
    await reset.getByRole('button', { name: 'Reset to empty database' }).click();
    await expect(page.locator('.notice-banner.recovered')).toBeVisible();

    await page.goto('./#/settings');
    const dialog = await editClubName(page, 'After Recovery');
    await expect(dialog).toHaveCount(0);
    expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).settings.clubName, CLUB_DB_KEY)).toBe(
      'After Recovery',
    );
  });
});
