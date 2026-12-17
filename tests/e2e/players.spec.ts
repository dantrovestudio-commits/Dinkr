import { expect, test, type Page } from '@playwright/test';
import { CLUB_DB_KEY } from './helpers';
import {
  addMatch,
  addMatchApplication,
  addPlayer as addFixturePlayer,
} from '../unit/helpers/playerFixtures';

const directory = (page: Page) => page.locator('section[aria-label="Player directory"]');

async function addPlayerViaUi(
  page: Page,
  options: { name: string; division?: string; rating?: string },
) {
  await page.getByRole('button', { name: 'Register player' }).click();
  const dialog = page.getByRole('dialog', { name: 'Register player' });
  await dialog.getByLabel('Full name').fill(options.name);
  if (options.division) await dialog.getByLabel('Club division').selectOption({ label: options.division });
  if (options.rating) await dialog.getByLabel('Initial rating').fill(options.rating);
  await dialog.getByRole('button', { name: 'Register player' }).click();
  await expect(dialog).toHaveCount(0);
}

async function openProfile(page: Page, name: string) {
  await page.getByRole('button', { name: `Open profile for ${name}` }).click();
  return page.getByRole('dialog', { name });
}

test.describe('M2 player management', () => {
  test('registers a player, shows a truthful profile, and survives reload and offline reload', async ({ page, context }) => {
    await page.goto('./#/players');
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 20_000 });

    await expect(directory(page)).toContainText('No players stored yet');
    await addPlayerViaUi(page, { name: 'Alex Rivera' });

    const row = directory(page).getByRole('button', { name: 'Open profile for Alex Rivera' });
    await expect(row).toBeVisible();
    await expect(row).toContainText('Beginner');
    await expect(row).toContainText('Rating 2.50');
    await expect(row).toContainText('Provisional (0 eligible)');
    await expect(row).toContainText('Active');

    const profile = await openProfile(page, 'Alex Rivera');
    await expect(profile).toContainText('2.50');
    await expect(profile).toContainText('Provisional');
    await expect(profile).toContainText('0 eligible');
    await expect(profile).toContainText('Beginner');
    await expect(profile).toContainText('Initial assessment · 2.50 → 2.50 · no rating change');
    await expect(profile).toContainText('Current baseline');
    await expect(profile).toContainText('No matches recorded yet');
    await page.keyboard.press('Escape');
    await expect(profile).toHaveCount(0);

    const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), CLUB_DB_KEY);
    expect(stored.players).toHaveLength(1);
    expect(stored.ratingApplications).toHaveLength(1);
    expect(stored.ratingApplications[0]).toMatchObject({
      kind: 'initial-assessment',
      matchId: null,
      delta: 0,
    });
    expect(stored.activityLog.map((entry: { action: string }) => entry.action)).toEqual(
      expect.arrayContaining(['player.create', 'rating.initial-assessment']),
    );

    await page.reload();
    await expect(directory(page).getByRole('button', { name: 'Open profile for Alex Rivera' })).toBeVisible();

    await context.setOffline(true);
    try {
      await page.reload();
      await expect(page.locator('main h1')).toHaveText('Players');
      await expect(directory(page).getByRole('button', { name: 'Open profile for Alex Rivera' })).toBeVisible();
    } finally {
      await context.setOffline(false);
    }
  });

  test('searches, filters, sorts, deactivates and reactivates through the directory', async ({ page }) => {
    await page.goto('./#/players');
    await addPlayerViaUi(page, { name: 'Alex Rivera', division: 'Beginner', rating: '2.50' });
    await addPlayerViaUi(page, { name: 'Maya Chen', division: 'Low Novice', rating: '3.20' });

    await page.getByLabel('Search').fill('maya');
    await expect(directory(page).getByRole('button', { name: /^Open profile for/ })).toHaveCount(1);
    await expect(directory(page)).toContainText('Maya Chen');

    await page.getByLabel('Search').fill('nobody');
    await expect(directory(page)).toContainText('No players match these filters');
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(directory(page).getByRole('button', { name: /^Open profile for/ })).toHaveCount(2);

    await page.getByLabel('Division').selectOption({ label: 'Beginner' });
    await expect(directory(page).getByRole('button', { name: /^Open profile for/ })).toHaveCount(1);
    await expect(directory(page)).toContainText('Alex Rivera');
    await page.getByLabel('Division').selectOption({ label: 'All divisions' });

    await page.getByLabel('Sort').selectOption('rating-desc');
    await expect(directory(page).getByRole('button', { name: /^Open profile for/ }).first()).toContainText('Maya Chen');

    let profile = await openProfile(page, 'Alex Rivera');
    await profile.getByRole('button', { name: 'Deactivate player' }).click();
    await expect(profile).toContainText('Inactive');
    await page.keyboard.press('Escape');
    await expect(profile).toHaveCount(0);

    await page.getByLabel('Status').selectOption('inactive');
    await expect(directory(page).getByRole('button', { name: /^Open profile for/ })).toHaveCount(1);
    await expect(directory(page)).toContainText('Alex Rivera');

    profile = await openProfile(page, 'Alex Rivera');
    await profile.getByRole('button', { name: 'Reactivate player' }).click();
    await expect(profile).toContainText('Active');
    await page.keyboard.press('Escape');

    await page.getByLabel('Status').selectOption('active');
    await expect(directory(page).getByRole('button', { name: /^Open profile for/ })).toHaveCount(2);
  });

  test('rejects blank names and ratings below the club minimum', async ({ page }) => {
    await page.goto('./#/players');
    await page.getByRole('button', { name: 'Register player' }).click();
    const dialog = page.getByRole('dialog', { name: 'Register player' });
    await dialog.getByRole('button', { name: 'Register player' }).click();
    await expect(dialog).toContainText('Player name is required');

    await dialog.getByLabel('Full name').fill('Alex Rivera');
    await dialog.getByLabel('Initial rating').fill('1.99');
    await dialog.getByRole('button', { name: 'Register player' }).click();
    await expect(dialog).toContainText('Rating must be at least 2.00');

    await dialog.getByLabel('Initial rating').fill('2.50');
    await dialog.getByRole('button', { name: 'Register player' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(directory(page)).toContainText('Alex Rivera');
    expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).players.length, CLUB_DB_KEY)).toBe(1);
  });

  test('edits a player without changing the stable ID, rating or assessment ledger', async ({ page }) => {
    await page.goto('./#/players');
    await addPlayerViaUi(page, { name: 'Alex Rivera' });

    const before = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), CLUB_DB_KEY);
    const profile = await openProfile(page, 'Alex Rivera');
    await profile.getByRole('button', { name: 'Edit player' }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit player' });
    await dialog.getByLabel('Full name').fill('Alex Rivera Jr.');
    await dialog.getByLabel('Club division').selectOption({ label: 'Low Novice' });
    await dialog.getByRole('button', { name: 'Save player' }).click();
    await expect(dialog).toHaveCount(0);

    const after = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), CLUB_DB_KEY);
    expect(after.players).toHaveLength(1);
    expect(after.players[0].id).toBe(before.players[0].id);
    expect(after.players[0].fullName).toBe('Alex Rivera Jr.');
    expect(after.players[0].divisionId).toBe('3f1d6a7e-6a4b-4d2e-9f0a-1d1a00000003');
    expect(after.players[0].rating).toBe(before.players[0].rating);
    expect(after.ratingApplications.map((a: { id: string }) => a.id)).toEqual(
      before.ratingApplications.map((a: { id: string }) => a.id),
    );
    await expect(directory(page)).toContainText('Alex Rivera Jr.');
    await expect(directory(page)).toContainText('Low Novice');
  });

  test('reassesses, reverses safely, and blocks further assessment after match history exists', async ({ page }) => {
    await page.goto('./#/players');
    await addPlayerViaUi(page, { name: 'Alex Rivera' });

    let profile = await openProfile(page, 'Alex Rivera');
    await profile.getByRole('button', { name: 'Reassess rating' }).click();
    let dialog = page.getByRole('dialog', { name: 'Assess Alex Rivera' });
    await dialog.getByLabel('Assessed rating').fill('3.10');
    await dialog.getByLabel('Assessment note (optional)').fill('Club-night assessment');
    await dialog.getByRole('button', { name: 'Save assessment' }).click();
    await expect(dialog).toHaveCount(0);

    profile = await openProfile(page, 'Alex Rivera');
    await expect(profile).toContainText('3.10');
    await expect(profile).toContainText('Club-night assessment');
    await expect(profile.locator('.list-row', { hasText: 'Initial assessment' })).toHaveCount(2);

    page.once('dialog', (confirm) => void confirm.accept());
    await profile.getByRole('button', { name: 'Reverse current assessment' }).click();
    await expect(profile).toContainText('Assessment reversal');
    await expect(profile).toContainText('Reversed');
    await expect(profile).toContainText('2.50');

    await profile.getByRole('button', { name: 'Reassess rating' }).click();
    dialog = page.getByRole('dialog', { name: 'Assess Alex Rivera' });
    await dialog.getByLabel('Assessed rating').fill('3.10');
    await dialog.getByRole('button', { name: 'Save assessment' }).click();
    await expect(dialog).toHaveCount(0);

    // Seed real match history: a completed eligible match plus its rating application.
    const playerId = await page.evaluate(
      (key) => JSON.parse(localStorage.getItem(key)!).players[0].id,
      CLUB_DB_KEY,
    );
    const db = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), CLUB_DB_KEY);
    addFixturePlayer(db, 'opponent');
    addMatch(db, { id: 'm1', sideA: [playerId], sideB: ['opponent'], eligible: true });
    addMatchApplication(db, 'm1', playerId);
    await page.evaluate(
      ({ key, raw }) => localStorage.setItem(key, raw),
      { key: CLUB_DB_KEY, raw: JSON.stringify(db) },
    );
    await page.reload();

    profile = await openProfile(page, 'Alex Rivera');
    await expect(profile.getByRole('button', { name: 'Reassess rating' })).toBeDisabled();
    await expect(profile).toContainText('blocked until rating replay is available');
    await expect(profile).toContainText('Win vs Player opponent');
    await expect(profile.getByRole('button', { name: 'Reverse current assessment' })).toHaveCount(0);
    await expect(profile).toContainText('Reversal is blocked until rating replay is available');
  });
});
