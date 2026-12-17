import { expect, test, type Page } from '@playwright/test';
import type { ClubDatabase } from '../../src/domain/types';
import { CLUB_DB_KEY } from './helpers';
import { addBaseline, addMatch, addPlayer, freshDb } from '../unit/helpers/playerFixtures';

async function seedDatabase(page: Page, db: ClubDatabase) {
  await page.addInitScript(({ key, raw }) => {
    if (!location.origin.startsWith('http')) return;
    if (localStorage.getItem(key) === null) localStorage.setItem(key, raw);
  }, { key: CLUB_DB_KEY, raw: JSON.stringify(db) });
}

/**
 * A realistic club: six players, one per division (the last division inactive),
 * mixed statuses, mixed classifications, and one player without a baseline.
 */
function populatedDatabase(): ClubDatabase {
  const db = freshDb();
  const divisions = db.settings.divisions;
  addPlayer(db, 'p1', { fullName: 'Alex Rivera', divisionId: divisions[0].id, status: 'active', rating: 2.5, createdAt: '2026-12-10T09:00:00.000Z' });
  addPlayer(db, 'p2', { fullName: 'Maya Chen', divisionId: divisions[1].id, status: 'inactive', rating: 2.5, createdAt: '2026-12-11T09:00:00.000Z' });
  addPlayer(db, 'p3', { fullName: 'Jordan Park', divisionId: divisions[2].id, status: 'active', rating: 2.8, createdAt: '2026-12-12T09:00:00.000Z' });
  addPlayer(db, 'p4', { fullName: 'Sofia Reyes', divisionId: divisions[3].id, status: 'inactive', rating: 3.0, createdAt: '2026-12-13T09:00:00.000Z' });
  addPlayer(db, 'p5', { fullName: 'Noah Lim', divisionId: divisions[4].id, status: 'active', rating: 3.2, createdAt: '2026-12-14T09:00:00.000Z' });
  addPlayer(db, 'p6', { fullName: 'Priya Shah', divisionId: divisions[5].id, status: 'active', rating: 3.4, createdAt: '2026-12-15T09:00:00.000Z' });
  divisions[5].active = false;

  addBaseline(db, 'p1', 2.5);
  addBaseline(db, 'p3', 2.8);
  addBaseline(db, 'p4', 3.0);
  addBaseline(db, 'p5', 3.2);
  addBaseline(db, 'p6', 3.4);
  // p2 deliberately has no baseline assessment.

  for (let i = 0; i < 8; i += 1) addMatch(db, { id: `m-a-${i}`, sideA: ['p1'], sideB: ['p2'], eligible: true });
  for (let i = 0; i < 9; i += 1) addMatch(db, { id: `m-b-${i}`, sideA: ['p3'], sideB: ['p4'], eligible: true });
  for (let i = 0; i < 20; i += 1) addMatch(db, { id: `m-c-${i}`, sideA: ['p5'], sideB: ['p6'], eligible: true });

  db.settings.clubName = 'Riverside Pickle Club';
  db.settings.clubDetails = 'Wednesdays and Saturdays at Court 3';
  return db;
}

async function registerPlayerViaUi(page: Page, name: string) {
  await page.getByRole('button', { name: 'Register player' }).click();
  const dialog = page.getByRole('dialog', { name: 'Register player' });
  await dialog.getByLabel('Full name').fill(name);
  await dialog.getByRole('button', { name: 'Register player' }).click();
  await expect(dialog).toHaveCount(0);
}

const kpi = (page: Page, label: string) =>
  page.locator('.kpi').filter({ has: page.getByText(label, { exact: true }) });

test.describe('M3 dashboard', () => {
  test('fresh install shows honest zero and empty states', async ({ page }) => {
    await page.goto('./');
    await expect(page.locator('main h1')).toContainText('Run your club here');
    await expect(kpi(page, 'Active players').locator('.k-value')).toHaveText('0');
    await expect(kpi(page, 'Provisional players').locator('.k-value')).toHaveText('0');

    const divisionRows = page.locator('section[aria-label="Division distribution"] .list-row');
    await expect(divisionRows).toHaveCount(6);
    await expect(divisionRows.first()).toContainText('Beginner');
    await expect(divisionRows.first()).toContainText('No active players');
    await expect(page.locator('section[aria-label="Recently registered players"]')).toContainText('No players stored yet');
    await expect(page.locator('section[aria-label="Recent club activity"]')).toContainText('No activity yet');
    await expect(page.locator('section[aria-label="Player classification distribution"]')).toContainText('No players to classify yet');
  });

  test('populated dashboard shows real club, player, division and classification data', async ({ page }) => {
    await seedDatabase(page, populatedDatabase());
    await page.goto('./');

    // Club record and hero summary.
    await expect(page.locator('section[aria-label="Club details"]')).toContainText('Riverside Pickle Club');
    await expect(page.locator('section[aria-label="Club details"]')).toContainText('Wednesdays and Saturdays at Court 3');
    await expect(page.locator('.hm').filter({ hasText: 'Registered players' }).locator('b')).toHaveText('6');
    await expect(page.locator('.hm').filter({ hasText: 'Active players' }).locator('b')).toHaveText('4');

    // Player KPIs keep active and inactive separate.
    const activeKpi = kpi(page, 'Active players');
    await expect(activeKpi.locator('.k-value')).toHaveText('4');
    await expect(activeKpi.locator('.k-delta')).toHaveText('2 inactive');
    await expect(kpi(page, 'Divisions with active players').locator('.k-value')).toHaveText('4');
    await expect(kpi(page, 'Players with a baseline').locator('.k-value')).toHaveText('5');

    // Classification distribution: 2 / 2 / 2 from eligible matches only.
    const classification = page.locator('section[aria-label="Player classification distribution"]');
    await expect(classification).toContainText('All registered players');
    await expect(classification.locator('.list-row', { hasText: 'Provisional' }).locator('.chip')).toHaveText('2');
    await expect(classification.locator('.list-row', { hasText: 'Developing' }).locator('.chip')).toHaveText('2');
    await expect(classification.locator('.list-row', { hasText: 'Established' }).locator('.chip')).toHaveText('2');

    // Division order and inactive-division handling.
    const divisionRows = page.locator('section[aria-label="Division distribution"] .list-row');
    await expect(divisionRows).toHaveCount(6);
    await expect(divisionRows.nth(0)).toContainText('Beginner');
    await expect(divisionRows.nth(0)).toContainText('1 active');
    await expect(divisionRows.nth(1)).toContainText('No active players');
    await expect(divisionRows.nth(5)).toContainText('High Intermediate');
    await expect(divisionRows.nth(5)).toContainText('Division inactive');

    // Recently registered: newest first, capped at five.
    const recent = page.locator('section[aria-label="Recently registered players"]');
    await expect(recent.getByRole('button', { name: /^Open profile for/ })).toHaveCount(5);
    await expect(recent.getByRole('button', { name: /^Open profile for/ }).first()).toContainText('Priya Shah');

    // A real registration produces a real audit feed, and the dashboard deep-links
    // into the new player's profile.
    await page.getByRole('button', { name: 'Open players' }).click();
    await expect(page).toHaveURL(/#\/players$/);
    await registerPlayerViaUi(page, 'Test Player');
    await page.locator('.nav-pill').getByRole('button', { name: 'Dashboard', exact: true }).click();
    await expect(page).toHaveURL(/#\/dashboard$/);

    const activity = page.locator('section[aria-label="Recent club activity"]');
    await expect(activity).toContainText('Player "Test Player" registered.');
    await expect(activity).toContainText('baseline assessment');

    const testPlayer = page.locator('section[aria-label="Recently registered players"]').getByRole('button', { name: 'Open profile for Test Player' });
    await testPlayer.click();
    await expect(page).toHaveURL(/#\/players\?player=/);
    await expect(page.getByRole('dialog', { name: 'Test Player' })).toBeVisible();
  });

  test('player deep links follow browser history without resetting directory filters', async ({ page }) => {
    await seedDatabase(page, populatedDatabase());
    await page.goto('./#/players?player=p1');
    await expect(page.getByRole('dialog', { name: 'Alex Rivera' })).toBeVisible();

    // Refreshing a deep link keeps working.
    await page.reload();
    await expect(page.getByRole('dialog', { name: 'Alex Rivera' })).toBeVisible();

    // Player A → Player B while the Players page stays mounted.
    await page.evaluate(() => {
      window.location.hash = '#/players?player=p5';
    });
    await expect(page.getByRole('dialog', { name: 'Noah Lim' })).toBeVisible();

    // Back restores A, Forward restores B.
    await page.goBack();
    await expect(page.getByRole('dialog', { name: 'Alex Rivera' })).toBeVisible();
    await page.goForward();
    await expect(page.getByRole('dialog', { name: 'Noah Lim' })).toBeVisible();

    // Removing the parameter closes the open profile.
    await page.evaluate(() => {
      window.location.hash = '#/players';
    });
    await expect(page.getByRole('dialog', { name: 'Noah Lim' })).toHaveCount(0);

    // Directory search survives deep-link synchronization.
    await page.getByLabel('Search').fill('Player');
    await page.evaluate(() => {
      window.location.hash = '#/players?player=p1';
    });
    await expect(page.getByRole('dialog', { name: 'Alex Rivera' })).toBeVisible();
    await expect(page.getByLabel('Search')).toHaveValue('Player');

    // Unknown IDs keep the explicit not-found dialog; inactive players stay accessible.
    await page.evaluate(() => {
      window.location.hash = '#/players?player=does-not-exist';
    });
    await expect(page.getByRole('dialog', { name: 'Player not found' })).toBeVisible();
    await page.evaluate(() => {
      window.location.hash = '#/players?player=p2';
    });
    const inactive = page.getByRole('dialog', { name: 'Maya Chen' });
    await expect(inactive).toBeVisible();
    await expect(inactive).toContainText('Inactive');
  });

  test('populated dashboard has no overflow or clipping at every required width', async ({ page }) => {
    await seedDatabase(page, populatedDatabase());
    for (const width of [320, 360, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: width <= 390 ? 740 : 900 });
      await page.goto('./#/dashboard');

      await expect(page.locator('main h1')).toContainText('Run your club here');
      await expect(page.locator('section[aria-label="Division distribution"] .list-row')).toHaveCount(6);
      await expect(page.locator('section[aria-label="Player classification distribution"]')).toBeVisible();
      await expect(page.locator('section[aria-label="Recently registered players"]').getByRole('button', { name: /^Open profile for/ }).first()).toBeVisible();

      const metrics = await page.evaluate(() => {
        const doc = document.documentElement;
        const overflowing = [...document.querySelectorAll('.hero, .kpi-grid, .dash-grid, .quick-grid, .update-banner')]
          .filter((element) => {
            const rect = element.getBoundingClientRect();
            return rect.right > doc.clientWidth + 1 || rect.left < -1;
          })
          .map((element) => element.className);
        return {
          clientWidth: doc.clientWidth,
          scrollWidth: doc.scrollWidth,
          bodyScrollWidth: document.body.scrollWidth,
          overflowing,
        };
      });
      expect(metrics.scrollWidth, `${width}px document overflow`).toBeLessThanOrEqual(metrics.clientWidth + 1);
      expect(metrics.bodyScrollWidth, `${width}px body overflow`).toBeLessThanOrEqual(metrics.clientWidth + 1);
      expect(metrics.overflowing, `${width}px clipped blocks`).toEqual([]);
    }
  });
});
