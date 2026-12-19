import { expect, test, type Page } from '@playwright/test';
import { createMatch, startMatch } from '../../src/domain/commands/matches';
import type { CommandContext } from '../../src/domain/commands/result';
import type { ClubDatabase } from '../../src/domain/types';
import { addMatch, addPlayer, freshDb } from '../unit/helpers/playerFixtures';
import { CLUB_DB_KEY } from './helpers';

const NOW = '2026-12-17T10:00:00.000Z';

function clubWithMatchmakingData(): ClubDatabase {
  const db = freshDb();
  const roster: Array<[string, string, 'present' | 'sitting-out' | 'departed']> = [
    ['p1', 'Alex Rivera', 'present'],
    ['p2', 'Jordan Park', 'present'],
    ['p3', 'Maya Chen', 'sitting-out'],
    ['p4', 'Sofia Reyes', 'departed'],
    ['p5', 'Noah Lim', 'present'],
    ['p6', 'Priya Shah', 'present'],
  ];
  for (const [id, name] of roster) addPlayer(db, id, { fullName: name });
  db.venues.push({ id: 'v1', name: 'Riverside', address: '', notes: '', active: true, createdAt: NOW, updatedAt: NOW });
  db.courts.push(
    { id: 'c1', venueId: 'v1', name: 'Court 1', sortOrder: 1, active: true, createdAt: NOW, updatedAt: NOW },
    { id: 'c2', venueId: 'v1', name: 'Court 2', sortOrder: 2, active: true, createdAt: NOW, updatedAt: NOW },
  );
  db.settings.venueIds = ['v1'];
  db.settings.courtIds = ['c1', 'c2'];
  db.openPlaySessions.push({
    id: 's1',
    name: 'Morning Open Play',
    date: '2026-12-17',
    startTime: '08:00',
    endTime: null,
    venueId: 'v1',
    courtIds: ['c1', 'c2'],
    notes: '',
    format: 'doubles',
    targetCompletedMatches: 3,
    maxGamesPerPlayer: 2,
    scoringSnapshot: { mode: 'side-out', targetScore: 11, winByTwo: true, bestOf: 3 },
    status: 'active',
    seriesId: null,
    seriesOccurrenceKey: null,
    seriesRevision: null,
    seriesOverride: false,
    createdAt: NOW,
    updatedAt: NOW,
  });
  const arrivedAt = new Date(Date.now() - 60 * 60_000).toISOString();
  roster.forEach(([playerId, , status]) => {
    db.sessionParticipants.push({
      id: `sp-${playerId}`,
      sessionId: 's1',
      playerId,
      status,
      arrivedAt,
      lastAvailableAt: arrivedAt,
      departedAt: status === 'departed' ? new Date(Date.now() - 30 * 60_000).toISOString() : null,
      notes: '',
      createdAt: NOW,
      updatedAt: NOW,
    });
  });

  addMatch(db, { id: 'm1', sideA: ['p1', 'p2'], sideB: ['p5', 'p6'], eligible: true, winner: 'A' });
  addMatch(db, { id: 'm2', sideA: ['p1', 'p5'], sideB: ['p2', 'p6'], eligible: true, winner: 'B' });
  const completedAt = new Date(Date.now() - 30 * 60_000).toISOString();
  db.matches = db.matches.map((match) => ({
    ...match,
    sessionId: 's1',
    category: 'open-play' as const,
    completedAt,
  }));
  return db;
}

async function seed(page: Page, db: ClubDatabase) {
  await page.addInitScript(({ key, raw }) => {
    if (!location.origin.startsWith('http')) return;
    if (localStorage.getItem(key) === null) localStorage.setItem(key, raw);
  }, { key: CLUB_DB_KEY, raw: JSON.stringify(db) });
}

function withStandaloneLiveMatch(db: ClubDatabase): ClubDatabase {
  let counter = 0;
  const ctx: CommandContext = { now: NOW, createId: () => `live-${++counter}` };
  const created = createMatch(
    db,
    { format: 'singles', sideA: ['p1'], sideB: ['p2'], scoring: { mode: 'side-out', targetScore: 11, winByTwo: true, bestOf: 1 } },
    ctx,
  );
  if (!created.ok) throw new Error(created.issues.map((issue) => issue.message).join('; '));
  const started = startMatch(created.db, { matchId: created.value, firstServer: 'A' }, ctx);
  if (!started.ok) throw new Error(started.issues.map((issue) => issue.message).join('; '));
  return started.db;
}

test.describe('M6.4 matchmaking readiness UI', () => {
  test('shows the eligible pool, capacity and raw metrics while generation lives in its own card', async ({ page }) => {
    await seed(page, clubWithMatchmakingData());
    await page.goto('./#/open-play?session=s1');

    const card = page.locator('section[aria-label="Matchmaking readiness"]');
    await expect(card).toBeVisible();
    await expect(card).toContainText('Generator available');
    await expect(card).toContainText('exact top-score ties');

    await expect(card.locator('.stat-box').filter({ hasText: 'Available players' }).locator('b')).toHaveText('4');
    await expect(card.locator('.stat-box').filter({ hasText: 'Free courts' }).locator('b')).toHaveText('2');
    await expect(card.locator('.stat-box').filter({ hasText: 'Round capacity' }).locator('b')).toHaveText('1');
    await expect(card.locator('.stat-box').filter({ hasText: 'Max games' }).locator('b')).toHaveText('2');

    await expect(card.locator('.list-row', { hasText: 'Alex Rivera' })).toContainText('completed matches');
    await expect(card.locator('.list-row', { hasText: 'Alex Rivera' })).toContainText('since arrival');
    await expect(card.locator('.list-row', { hasText: 'Alex Rivera' })).toContainText('since last match');
    await expect(card).toContainText('Max games reached');
    await expect(card).toContainText('Sitting out');
    await expect(card).toContainText('Departed');
    await expect(card).toContainText('Not yet computable');

    // The readiness card stays read-only; generation is a separate explicit action.
    await expect(card.getByRole('button', { name: /generate|reroll|suggest/i })).toHaveCount(0);
    const actions = page.locator('section[aria-label="Matchmaking actions"]');
    await expect(actions.getByRole('button', { name: 'Suggest next match' })).toBeVisible();
    await expect(actions.getByRole('button', { name: 'Regenerate queue' })).toBeVisible();
  });

  test('shows the club-wide in-progress reason for a standalone live match', async ({ page }) => {
    await seed(page, withStandaloneLiveMatch(clubWithMatchmakingData()));
    await page.goto('./#/open-play?session=s1');
    const card = page.locator('section[aria-label="Matchmaking readiness"]');
    await expect(card).toBeVisible();
    await expect(card.locator('.list-row', { hasText: 'Alex Rivera' })).toContainText('Already in an in-progress match');
    await expect(card.locator('.stat-box').filter({ hasText: 'Available players' }).locator('b')).toHaveText('2');
  });

  test('renders the readiness card at every required width without overflow', async ({ page }) => {
    await seed(page, clubWithMatchmakingData());
    for (const width of [320, 360, 390, 430, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: width <= 430 ? 780 : 900 });
      await page.goto('./#/open-play?session=s1');
      const card = page.locator('section[aria-label="Matchmaking readiness"]');
      await expect(card).toBeVisible();
      await expect(card).toContainText('Readiness data');
      await expect(page.locator('section[aria-label="Matchmaking actions"]')).toBeVisible();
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
