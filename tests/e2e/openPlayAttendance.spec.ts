import { expect, test, type Page } from '@playwright/test';
import type { ClubDatabase } from '../../src/domain/types';
import { addPlayer, freshDb } from '../unit/helpers/playerFixtures';
import { CLUB_DB_KEY } from './helpers';

function clubWithPlayers(): ClubDatabase {
  const db = freshDb();
  addPlayer(db, 'p1', { fullName: 'Alex Rivera' });
  addPlayer(db, 'p2', { fullName: 'Maya Chen' });
  addPlayer(db, 'p3', { fullName: 'Jordan Park' });
  addPlayer(db, 'p4', { fullName: 'Inactive Player', status: 'inactive' });
  return db;
}

async function seed(page: Page, db: ClubDatabase) {
  await page.addInitScript(({ key, raw }) => {
    if (!location.origin.startsWith('http')) return;
    if (localStorage.getItem(key) === null) localStorage.setItem(key, raw);
  }, { key: CLUB_DB_KEY, raw: JSON.stringify(db) });
}

async function createSession(page: Page, name: string, roster: string[] = []) {
  await page.getByRole('button', { name: 'New session' }).click();
  const dialog = page.getByRole('dialog', { name: 'New session' });
  await dialog.getByLabel('Session name').fill(name);
  await dialog.getByLabel('Date').fill('2026-12-17');
  await dialog.getByLabel('Start time').fill('18:00');
  await dialog.getByLabel('Target score').fill('11');
  await dialog.getByLabel('Best of').fill('3');
  await dialog.getByLabel('Win by two').selectOption('yes');
  for (const player of roster) await dialog.getByLabel(player).check();
  await dialog.getByRole('button', { name: 'Create session' }).click();
  await expect(dialog).toHaveCount(0);
}

const rosterCard = (page: Page) => page.locator('section[aria-label="Session roster"]');
const rowFor = (page: Page, name: string) => rosterCard(page).locator('.list-row', { hasText: name });

test.describe('M5.2.2 attendance UI', () => {
  test('adds players, changes attendance, corrects departures, filters and persists', async ({ page }) => {
    await seed(page, clubWithPlayers());
    await page.goto('./#/open-play');
    await createSession(page, 'Attendance Session', ['Alex Rivera', 'Maya Chen']);

    const roster = rosterCard(page);
    await expect(roster).toContainText('Alex Rivera');
    await expect(roster).toContainText('Maya Chen');
    await expect(roster).toContainText('Rostered');

    // Add a new player; inactive and already-rostered players are not offered.
    await roster.getByRole('button', { name: 'Add player' }).click();
    const addDialog = page.getByRole('dialog', { name: 'Add player to roster' });
    await expect(addDialog).not.toContainText('Inactive Player');
    await expect(addDialog).not.toContainText('Alex Rivera');
    await addDialog.getByRole('button', { name: 'Add' }).click();
    await expect(addDialog).toContainText('Every active player is already on this roster.');
    await addDialog.getByRole('button', { name: 'Done' }).click();
    await expect(roster).toContainText('Jordan Park');

    // Mark present.
    const alex = rowFor(page, 'Alex Rivera');
    await alex.getByRole('button', { name: 'Update' }).click();
    let dialog = page.getByRole('dialog', { name: 'Update Alex Rivera' });
    await dialog.getByRole('radio', { name: 'Present' }).check();
    await dialog.getByRole('button', { name: 'Save attendance' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(alex).toContainText('Present');
    await expect(alex).toContainText('Available');

    // Sit out and return.
    await alex.getByRole('button', { name: 'Update' }).click();
    dialog = page.getByRole('dialog', { name: 'Update Alex Rivera' });
    await dialog.getByRole('radio', { name: 'Sitting out' }).check();
    await dialog.getByRole('button', { name: 'Save attendance' }).click();
    await expect(alex).toContainText('Unavailable');
    await alex.getByRole('button', { name: 'Update' }).click();
    dialog = page.getByRole('dialog', { name: 'Update Alex Rivera' });
    await dialog.getByRole('radio', { name: 'Present' }).check();
    await dialog.getByRole('button', { name: 'Save attendance' }).click();
    await expect(alex).toContainText('Available');

    // Depart Maya (after marking her present), then correct it back with a required reason.
    const maya = rowFor(page, 'Maya Chen');
    await maya.getByRole('button', { name: 'Update' }).click();
    dialog = page.getByRole('dialog', { name: 'Update Maya Chen' });
    await dialog.getByRole('radio', { name: 'Present' }).check();
    await dialog.getByRole('button', { name: 'Save attendance' }).click();
    await maya.getByRole('button', { name: 'Update' }).click();
    dialog = page.getByRole('dialog', { name: 'Update Maya Chen' });
    await dialog.getByRole('radio', { name: 'Departed' }).check();
    await dialog.getByRole('button', { name: 'Save attendance' }).click();
    await expect(maya).toContainText('Departed');
    await expect(maya).toContainText('Unavailable');

    await maya.getByRole('button', { name: 'Update' }).click();
    dialog = page.getByRole('dialog', { name: 'Update Maya Chen' });
    await dialog.getByRole('radio', { name: /^Present/ }).check();
    await dialog.getByRole('button', { name: 'Save attendance' }).click();
    await expect(dialog).toContainText(/reason is required/i);
    await dialog.getByRole('textbox', { name: 'Reason' }).fill('Returned after a phone call');
    await dialog.getByRole('button', { name: 'Save attendance' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(maya).toContainText('Present');

    // Filter by status.
    await roster.getByLabel('Filter').selectOption('present');
    await expect(roster.locator('.list-row')).toHaveCount(2);

    // Reload keeps every attendance change.
    await page.reload();
    await expect(rosterCard(page)).toContainText('Present');

    // The attendance dialog is usable at 320px without page overflow.
    await page.setViewportSize({ width: 320, height: 740 });
    await rowFor(page, 'Alex Rivera').getByRole('button', { name: 'Update' }).click();
    const narrowDialog = page.getByRole('dialog', { name: 'Update Alex Rivera' });
    await expect(narrowDialog).toBeVisible();
    const metrics = await page.evaluate(() => ({
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
    }));
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
    await page.keyboard.press('Escape');
    await expect(narrowDialog).toHaveCount(0);
  });

  test('a completed session makes attendance read-only', async ({ page }) => {
    await seed(page, clubWithPlayers());
    await page.goto('./#/open-play');
    await createSession(page, 'Locked Session', ['Alex Rivera']);

    const detail = page.locator('section[aria-label="Session details"]');
    await detail.getByRole('button', { name: 'Start session' }).click();
    await detail.getByRole('button', { name: 'Complete' }).click();
    await page
      .getByRole('dialog', { name: 'Complete this session?' })
      .getByRole('button', { name: 'Complete session' })
      .click();
    await expect(detail).toContainText('Completed');

    const roster = rosterCard(page);
    await expect(roster.getByRole('button', { name: 'Add player' })).toBeDisabled();
    await expect(roster.getByRole('button', { name: 'Update' })).toBeDisabled();
    await expect(roster).toContainText('Read-only');
  });
});
