import { expect, test, type Page } from '@playwright/test';
import { CLUB_DB_KEY, emptyClubPayload, seedLocalStorage } from './helpers';

const NOW = '2026-12-16T10:00:00.000Z';
const BEGINNER_ID = '3f1d6a7e-6a4b-4d2e-9f0a-1d1a00000001';
const ADVANCED_BEGINNER_ID = '3f1d6a7e-6a4b-4d2e-9f0a-1d1a00000002';

const divisionsCard = (page: Page) => page.locator('section[aria-label="Divisions"]');
const venuesCard = (page: Page) => page.locator('section[aria-label="Venues"]');
const courtsCard = (page: Page) => page.locator('section[aria-label="Courts"]');
const clubCard = (page: Page) => page.locator('section[aria-label="Club details"]');

function seededPayloadWithPlayer() {
  const payload = JSON.parse(JSON.stringify(emptyClubPayload())) as {
    players: Array<Record<string, unknown>>;
    settings: { divisions: Array<{ id: string; name: string }> };
  };
  payload.players.push({
    id: 'player-1',
    fullName: 'Alex Rivera',
    avatarUrl: '',
    phone: '',
    email: '',
    status: 'active',
    divisionId: BEGINNER_ID,
    rating: 2.5,
    createdAt: NOW,
    updatedAt: NOW,
    notes: '',
  });
  return payload;
}

test.describe('M1 club configuration', () => {
  test('fresh install shows six divisions in the required order with no demo facilities', async ({ page }) => {
    await page.goto('./#/settings');
    await expect(page.locator('main h1')).toHaveText('Settings');

    const divisions = divisionsCard(page);
    await expect(divisions.locator('tbody tr')).toHaveCount(6);
    expect(await divisions.locator('tbody tr td:nth-child(2)').allTextContents()).toEqual([
      'Beginner',
      'Advanced Beginner',
      'Low Novice',
      'High Novice',
      'Low Intermediate',
      'High Intermediate',
    ]);
    // Permanent deletion is not offered for divisions.
    await expect(divisions.getByRole('button', { name: /delete/i })).toHaveCount(0);
    await expect(venuesCard(page)).toContainText('No venues stored yet');
    await expect(courtsCard(page)).toContainText('No courts stored yet');
    await expect(page.getByText('Club database backups')).toBeVisible();
  });

  test('club details persist across reload and offline reload', async ({ page, context }) => {
    await page.goto('./#/settings');
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 20_000 });

    await page.getByRole('button', { name: 'Edit club details' }).click();
    const dialog = page.getByRole('dialog', { name: 'Club details' });
    await dialog.getByLabel('Club name').fill('Riverside Pickle Club');
    await dialog.getByLabel('Club details').fill('Wednesdays at Court 3');
    await dialog.getByRole('button', { name: 'Save club details' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(clubCard(page)).toContainText('Riverside Pickle Club');

    await page.reload();
    await expect(clubCard(page)).toContainText('Riverside Pickle Club');

    await context.setOffline(true);
    try {
      await page.reload();
      await expect(page.locator('main h1')).toHaveText('Settings');
      await expect(clubCard(page)).toContainText('Riverside Pickle Club');
      await expect(clubCard(page)).toContainText('Wednesdays at Court 3');
    } finally {
      await context.setOffline(false);
    }
  });

  test('division rename, reorder and deactivation preserve assigned players', async ({ page }) => {
    await seedLocalStorage(page, { [CLUB_DB_KEY]: JSON.stringify(seededPayloadWithPlayer()) });
    await page.goto('./#/players');
    await expect(page.getByText('Alex Rivera')).toBeVisible();
    await expect(page.locator('section[aria-label="Player directory"]')).toContainText('Beginner');

    await page.goto('./#/settings');
    const divisions = divisionsCard(page);

    // Duplicate names are rejected without changing anything.
    await divisions.getByRole('button', { name: 'Rename Beginner' }).click();
    let dialog = page.getByRole('dialog', { name: 'Rename division' });
    await dialog.getByLabel('Division name').fill('Low Novice');
    await dialog.getByRole('button', { name: 'Save division' }).click();
    await expect(dialog).toContainText(/already exists/);
    await expect(divisions.locator('tbody tr td:nth-child(2)').first()).toHaveText('Beginner');

    await dialog.getByLabel('Division name').fill('Novice Plus');
    await dialog.getByRole('button', { name: 'Save division' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(divisions.locator('tbody tr td:nth-child(2)').first()).toHaveText('Novice Plus');

    // The player's stored reference is untouched by the rename.
    const divisionAfterRename = await page.evaluate(
      (key) => JSON.parse(localStorage.getItem(key)!).players[0].divisionId,
      CLUB_DB_KEY,
    );
    expect(divisionAfterRename).toBe(BEGINNER_ID);

    // Reorder swaps display order only.
    await divisions.getByRole('button', { name: 'Move Novice Plus down' }).click();
    const order = await divisions.locator('tbody tr td:nth-child(2)').allTextContents();
    expect(order.slice(0, 2)).toEqual(['Advanced Beginner', 'Novice Plus']);

    // Deactivation keeps the player's reference and the division name.
    await divisions.getByRole('button', { name: 'Deactivate Novice Plus' }).click();
    const row = divisions.locator('tbody tr', { hasText: 'Novice Plus' });
    await expect(row).toContainText('Inactive');
    const divisionAfterDeactivate = await page.evaluate(
      (key) => JSON.parse(localStorage.getItem(key)!).players[0].divisionId,
      CLUB_DB_KEY,
    );
    expect(divisionAfterDeactivate).toBe(BEGINNER_ID);

    await page.goto('./#/players');
    await expect(page.getByText('Alex Rivera')).toBeVisible();
    await expect(page.locator('section[aria-label="Player directory"]')).toContainText('Novice Plus');

    // No recovery screen: the club database is still valid after reload.
    await page.goto('./#/settings');
    await page.reload();
    await expect(page.locator('main h1')).toHaveText('Settings');
    await expect(page.locator('.recovery-card')).toHaveCount(0);
    await expect(divisions.locator('tbody tr', { hasText: 'Novice Plus' })).toContainText('Inactive');
  });

  test('venue and court records can be added, edited and deactivated without losing references', async ({ page }) => {
    await page.goto('./#/settings');

    await page.getByRole('button', { name: 'Add venue' }).click();
    let dialog = page.getByRole('dialog', { name: 'Add venue' });
    await dialog.getByLabel('Venue name').fill('Riverside Courts');
    await dialog.getByLabel('Address').fill('12 River Road');
    await dialog.getByLabel('Notes').fill('Gate code at the front desk');
    await dialog.getByRole('button', { name: 'Save venue' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(venuesCard(page)).toContainText('Riverside Courts');

    await page.getByRole('button', { name: 'Add court' }).click();
    dialog = page.getByRole('dialog', { name: 'Add court' });
    await dialog.getByLabel('Venue').selectOption({ label: 'Riverside Courts' });
    await dialog.getByLabel('Court name or number').fill('Court 1');
    await dialog.getByRole('button', { name: 'Save court' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(courtsCard(page)).toContainText('Court 1');
    await expect(courtsCard(page)).toContainText('Riverside Courts');

    await courtsCard(page).getByRole('button', { name: 'Edit Court 1 court' }).click();
    dialog = page.getByRole('dialog', { name: 'Edit court' });
    await dialog.getByLabel('Court name or number').fill('Court 1A');
    await dialog.getByRole('button', { name: 'Save court' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(courtsCard(page)).toContainText('Court 1A');

    await venuesCard(page).getByRole('button', { name: 'Deactivate Riverside Courts' }).click();
    await expect(venuesCard(page).locator('.list-row', { hasText: 'Riverside Courts' })).toContainText('Inactive');
    await expect(courtsCard(page)).toContainText('Court 1A');

    await page.reload();
    await expect(courtsCard(page)).toContainText('Court 1A');
    await expect(courtsCard(page)).toContainText('Riverside Courts');

    const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), CLUB_DB_KEY);
    expect(stored.venues).toHaveLength(1);
    expect(stored.courts).toHaveLength(1);
    expect(stored.settings.venueIds).toContain(stored.venues[0].id);
    expect(stored.settings.courtIds).toContain(stored.courts[0].id);
    expect(stored.courts[0].venueId).toBe(stored.venues[0].id);
  });

  test('a stale tab cannot overwrite a newer database and must reload first', async ({ context }) => {
    const tabA = await context.newPage();
    await tabA.goto('./#/settings');
    const tabB = await context.newPage();
    await tabB.goto('./#/settings');

    await tabA.getByRole('button', { name: 'Edit club details' }).click();
    let dialog = tabA.getByRole('dialog', { name: 'Club details' });
    await dialog.getByLabel('Club name').fill('Saved by A');
    await dialog.getByRole('button', { name: 'Save club details' }).click();
    await expect(dialog).toHaveCount(0);

    // Tab B still holds the pre-save database.
    await tabB.getByRole('button', { name: 'Edit club details' }).click();
    dialog = tabB.getByRole('dialog', { name: 'Club details' });
    await dialog.getByLabel('Club name').fill('Overwritten by B');
    await dialog.getByRole('button', { name: 'Save club details' }).click();
    await expect(dialog).toContainText(/Another Dinkr tab changed the club database/);

    // The newer stored value was not overwritten, and the stale UI was not published.
    expect(
      await tabB.evaluate((key) => JSON.parse(localStorage.getItem(key)!).settings.clubName, CLUB_DB_KEY),
    ).toBe('Saved by A');
    await expect(clubCard(tabB)).not.toContainText('Overwritten by B');

    // Reloading adopts the newer database, after which saving succeeds.
    await tabB.reload();
    await tabB.getByRole('button', { name: 'Edit club details' }).click();
    dialog = tabB.getByRole('dialog', { name: 'Club details' });
    await dialog.getByLabel('Club name').fill('Saved by B after reload');
    await dialog.getByRole('button', { name: 'Save club details' }).click();
    await expect(dialog).toHaveCount(0);
    expect(
      await tabB.evaluate((key) => JSON.parse(localStorage.getItem(key)!).settings.clubName, CLUB_DB_KEY),
    ).toBe('Saved by B after reload');
  });

  test('division reordering uses the complete stored order', async ({ page }) => {
    await page.goto('./#/settings');
    const divisions = divisionsCard(page);
    await divisions.getByRole('button', { name: 'Move Beginner down' }).click();
    const order = await divisions.locator('tbody tr td:nth-child(2)').allTextContents();
    expect(order.slice(0, 2)).toEqual(['Advanced Beginner', 'Beginner']);
    const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), CLUB_DB_KEY);
    expect(stored.settings.divisions.map((d: { id: string }) => d.id).slice(0, 2)).toEqual([
      ADVANCED_BEGINNER_ID,
      BEGINNER_ID,
    ]);
  });

  test('disabled division navigation is visually distinct and non-interactive', async ({ page }) => {
    await page.goto('./#/settings');
    const divisions = divisionsCard(page);
    const up = divisions.getByRole('button', { name: 'Move Beginner up' });
    const down = divisions.getByRole('button', { name: 'Move Beginner down' });

    await expect(up).toBeDisabled();
    await expect(down).toBeEnabled();
    expect(await up.evaluate((el) => getComputedStyle(el).opacity)).toBe('0.45');
    expect(await down.evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
    expect(await up.evaluate((el) => getComputedStyle(el).cursor)).toBe('not-allowed');

    // Hover must not apply the interactive lift to a disabled control.
    await up.hover({ force: true });
    expect(await up.evaluate((el) => getComputedStyle(el).transform)).toBe('none');

    // Forced pointer input cannot reorder, while the enabled control still works.
    await up.click({ force: true });
    await expect(divisions.locator('tbody tr td:nth-child(2)').first()).toHaveText('Beginner');
    await down.click();
    await expect(divisions.locator('tbody tr td:nth-child(2)').first()).toHaveText('Advanced Beginner');
  });
});
