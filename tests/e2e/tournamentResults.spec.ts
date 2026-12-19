import { expect, test, type Page } from '@playwright/test';
import type { ClubDatabase } from '../../src/domain/types';
import { addPlayer, freshDb } from '../unit/helpers/playerFixtures';
import { CLUB_DB_KEY } from './helpers';

const NOW = '2026-12-18T10:00:00.000Z';

function clubWithRoundRobinRoster(): ClubDatabase {
  const db = freshDb();
  for (let index = 1; index <= 6; index += 1) addPlayer(db, `p${index}`, { fullName: `Player ${index}` });
  db.venues.push({ id: 'v1', name: 'Riverside', address: '', notes: '', active: true, createdAt: NOW, updatedAt: NOW });
  db.courts.push(
    { id: 'c1', venueId: 'v1', name: 'Court 1', sortOrder: 1, active: true, createdAt: NOW, updatedAt: NOW },
    { id: 'c2', venueId: 'v1', name: 'Court 2', sortOrder: 2, active: true, createdAt: NOW, updatedAt: NOW },
  );
  db.settings.venueIds = ['v1'];
  db.settings.courtIds = ['c1', 'c2'];
  db.tournaments.push({
    id: 't1', name: 'Round Robin Cup', date: '2026-12-20', startTime: '09:00', venueId: 'v1',
    courtIds: ['c1', 'c2'], format: 'singles', tournamentFormat: 'round-robin', entryMode: 'singles',
    scoringSnapshot: { mode: 'side-out', targetScore: 11, winByTwo: true, bestOf: 3 },
    seedingConfig: {}, qualificationRules: {}, status: 'draft', rosterLockedAt: null, notes: '',
    createdAt: NOW, updatedAt: NOW,
  });
  ['p1', 'p2', 'p3', 'p4', 'p5'].forEach((playerId, index) => {
    db.tournamentEntries.push({
      id: `te${index + 1}`, tournamentId: 't1', name: `Entry ${index + 1}`, playerIds: [playerId],
      seed: null, poolId: null, status: 'active', checkedInAt: null, replacementAudit: [],
      createdAt: NOW, updatedAt: NOW,
    });
  });
  return db;
}

async function seed(page: Page, db: ClubDatabase) {
  await page.addInitScript(({ key, raw }) => {
    if (!location.origin.startsWith('http')) return;
    if (localStorage.getItem(key) === null) localStorage.setItem(key, raw);
  }, { key: CLUB_DB_KEY, raw: JSON.stringify(db) });
}

test.describe('M9.3 match results and standings', () => {
  test('records a validated result and updates standings', async ({ page }) => {
    await seed(page, clubWithRoundRobinRoster());
    await page.goto('./#/tournaments?tournament=t1');
    const panel = page.locator('section[aria-label="Round Robin fixtures"]');
    await panel.getByRole('button', { name: 'Generate Round Robin' }).click();
    await page
      .getByRole('dialog', { name: 'Generate Round Robin fixtures?' })
      .getByRole('button', { name: 'Generate fixtures' })
      .click();
    await expect(panel.locator('.round-block')).toHaveCount(5);

    await panel.getByRole('button', { name: 'Record result' }).first().click();
    const dialog = page.getByRole('dialog', { name: / vs / });
    await dialog.locator('#game-a-0').fill('2');
    await dialog.locator('#game-b-0').fill('1');
    await dialog.getByRole('button', { name: 'Save result' }).click();
    await expect(dialog).toContainText('not a valid winning score');

    await dialog.locator('#game-a-0').fill('11');
    await dialog.locator('#game-b-0').fill('1');
    await dialog.getByRole('button', { name: 'Save result' }).click();
    await expect(dialog).toContainText('not finished');

    await dialog.getByRole('button', { name: 'Add game' }).click();
    await dialog.locator('#game-a-1').fill('11');
    await dialog.locator('#game-b-1').fill('2');
    await dialog.getByRole('button', { name: 'Save result' }).click();
    await expect(dialog).toHaveCount(0);

    await expect(panel).toContainText('11–1, 11–2');
    await expect(panel).toContainText('won by');

    const standings = page.locator('section[aria-label="Tournament standings"]');
    await expect(standings).toContainText('1 completed');
    await expect(standings).toContainText('1W–0L');
    await expect(standings).toContainText('Unresolved ties');
    await expect(standings).toContainText('BYEs are not counted as wins');

    // Reload persistence.
    await page.reload();
    await expect(page.locator('section[aria-label="Tournament standings"]')).toContainText('1 completed');
    await expect(page.locator('section[aria-label="Round Robin fixtures"]')).toContainText('11–1, 11–2');

    // Manual court/queue scheduling persists.
    const scheduling = page.locator('section[aria-label="Tournament scheduling"]');
    await scheduling.getByRole('button', { name: 'Schedule' }).first().click();
    const scheduleDialog = page.getByRole('dialog', { name: 'Schedule match' });
    await scheduleDialog.getByLabel('Court').selectOption({ label: 'Court 1' });
    await scheduleDialog.getByLabel('Queue position (optional)').fill('1');
    await scheduleDialog.getByRole('button', { name: 'Save schedule' }).click();
    await expect(scheduleDialog).toHaveCount(0);
    await expect(scheduling).toContainText('Court 1');
    await expect(scheduling).toContainText('Queue 1');
    await page.reload();
    await expect(page.locator('section[aria-label="Tournament scheduling"]')).toContainText('Queue 1');

    // Mobile and desktop layout of the result/standings experience.
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: width <= 390 ? 780 : 900 });
      await expect(page.locator('section[aria-label="Tournament standings"]')).toBeVisible();
      const metrics = await page.evaluate(() => ({
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
        bodyScrollWidth: document.body.scrollWidth,
      }));
      expect(metrics.scrollWidth, `${width}px document overflow`).toBeLessThanOrEqual(metrics.clientWidth + 1);
      expect(metrics.bodyScrollWidth, `${width}px body overflow`).toBeLessThanOrEqual(metrics.clientWidth + 1);
    }
  });
});
