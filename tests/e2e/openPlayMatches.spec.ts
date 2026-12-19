import { expect, test, type Page } from '@playwright/test';
import type { ClubDatabase } from '../../src/domain/types';
import { addPlayer, freshDb } from '../unit/helpers/playerFixtures';
import { CLUB_DB_KEY } from './helpers';

const NOW = '2026-12-17T10:00:00.000Z';

function clubWithCourts(): ClubDatabase {
  const db = freshDb();
  for (let index = 1; index <= 8; index += 1) addPlayer(db, `p${index}`, { fullName: `Player ${index}` });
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
    maxGamesPerPlayer: null,
    // Approved single-game preset keeps the browser flow short.
    scoringSnapshot: { mode: 'side-out', targetScore: 11, winByTwo: true, bestOf: 1 },
    status: 'active',
    seriesId: null,
    seriesOccurrenceKey: null,
    seriesRevision: null,
    seriesOverride: false,
    createdAt: NOW,
    updatedAt: NOW,
  });
  for (let index = 1; index <= 8; index += 1) {
    db.sessionParticipants.push({
      id: `sp${index}`,
      sessionId: 's1',
      playerId: `p${index}`,
      status: 'present',
      arrivedAt: NOW,
      lastAvailableAt: NOW,
      departedAt: null,
      notes: '',
      createdAt: NOW,
      updatedAt: NOW,
    });
  }
  return db;
}

async function seed(page: Page, db: ClubDatabase) {
  await page.addInitScript(({ key, raw }) => {
    if (!location.origin.startsWith('http')) return;
    if (localStorage.getItem(key) === null) localStorage.setItem(key, raw);
  }, { key: CLUB_DB_KEY, raw: JSON.stringify(db) });
}

const readDb = (page: Page): Promise<ClubDatabase> =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), CLUB_DB_KEY);

async function assignCourt(page: Page, courtName: string, players: string[]) {
  await page.locator(`section[aria-label="${courtName}"]`).getByRole('button', { name: 'Assign to court' }).click();
  const dialog = page.getByRole('dialog', { name: 'Assign a match' });
  const labels = ['Side A player 1', 'Side A player 2', 'Side B player 1', 'Side B player 2'];
  for (let index = 0; index < players.length; index += 1) {
    await dialog.getByLabel(labels[index]).selectOption(players[index]);
  }
  await dialog.getByRole('button', { name: 'Add to queue' }).click();
  await expect(dialog).toHaveCount(0);
}

async function startCourtMatch(page: Page, courtName: string) {
  await page.locator(`section[aria-label="${courtName}"]`).getByRole('button', { name: 'Start' }).click();
  const dialog = page.getByRole('dialog', { name: / vs / });
  await dialog.getByRole('button', { name: 'Start match' }).click();
  await expect(page.locator('.scoreboard')).toBeVisible();
  await page.getByRole('button', { name: /Leave match/ }).click();
  await expect(page.locator('section[aria-label="Courts and queue"]')).toBeVisible();
}

test.describe('M5.3–M5.5 Open Play match operations', () => {
  test('runs two independent courts, completes one, voids the other and closes the session', async ({ page }) => {
    await seed(page, clubWithCourts());
    await page.goto('./#/open-play?session=s1');

    await assignCourt(page, 'Court 1', ['p1', 'p2', 'p3', 'p4']);
    await assignCourt(page, 'Court 2', ['p5', 'p6', 'p7', 'p8']);

    // Queue editing: Court 1's match moves within its queue without affecting Court 2.
    await startCourtMatch(page, 'Court 1');
    await startCourtMatch(page, 'Court 2');

    const before = await readDb(page);
    const match1 = before.matches.find((match) => match.sides.A.label.includes('Player 1'))!;
    const match2 = before.matches.find((match) => match.sides.A.label.includes('Player 5'))!;
    expect(before.liveMatchSnapshots).toHaveLength(2);
    const match2SnapshotBefore = JSON.stringify(before.liveMatchSnapshots.find((s) => s.matchId === match2.id));

    // Independent scoring: only the resumed match changes.
    await page.locator('section[aria-label="Court 1"]').getByRole('button', { name: 'Resume' }).click();
    await page.locator('.point-btn.a').click();
    await page.getByRole('button', { name: /Leave match/ }).click();

    const after = await readDb(page);
    expect(JSON.stringify(after.liveMatchSnapshots.find((s) => s.matchId === match2.id))).toBe(match2SnapshotBefore);
    expect(JSON.stringify(after.liveMatchSnapshots.find((s) => s.matchId === match1.id))).not.toBe(
      JSON.stringify(before.liveMatchSnapshots.find((s) => s.matchId === match1.id)),
    );

    // Reload keeps both live matches resumable.
    await page.reload();
    await expect(page.locator('section[aria-label="Court 1"]')).toContainText('Live');
    await expect(page.locator('section[aria-label="Court 2"]')).toContainText('Live');

    // Responsive board with live and queued rows.
    for (const width of [320, 360, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: width <= 390 ? 740 : 900 });
      const metrics = await page.evaluate(() => ({
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
        bodyScrollWidth: document.body.scrollWidth,
      }));
      expect(metrics.scrollWidth, `${width}px document overflow`).toBeLessThanOrEqual(metrics.clientWidth + 1);
      expect(metrics.bodyScrollWidth, `${width}px body overflow`).toBeLessThanOrEqual(metrics.clientWidth + 1);
    }
    await page.setViewportSize({ width: 1280, height: 800 });

    // Finish Court 1 only (single approved game; one point was already scored).
    await page.locator('section[aria-label="Court 1"]').getByRole('button', { name: 'Resume' }).click();
    for (let i = 0; i < 10; i += 1) await page.locator('.point-btn.a').click();
    await page.getByRole('button', { name: 'Confirm result' }).click();
    await expect(page.locator('section[aria-label="Courts and queue"]')).toBeVisible();
    await expect(page.locator('section[aria-label="Court 1"]')).not.toContainText('Live');
    await expect(page.locator('section[aria-label="Court 2"]')).toContainText('Live');

    // Completion is blocked while Court 2 is still live.
    await page.getByRole('button', { name: 'Complete', exact: true }).click();
    const completeDialog = page.getByRole('dialog', { name: 'Complete this session?' });
    await expect(completeDialog).toContainText('Resolve live matches first');
    await expect(completeDialog.getByRole('button', { name: 'Complete session' })).toBeDisabled();
    await completeDialog.getByRole('button', { name: 'Keep session open' }).click();

    // Void the remaining live match with a reason.
    await page.locator('section[aria-label="Court 2"]').getByRole('button', { name: 'Resume' }).click();
    await page.getByRole('button', { name: 'Void match' }).click();
    const voidDialog = page.getByRole('dialog', { name: 'Void this match?' });
    await voidDialog.getByLabel('Reason').fill('Player injury');
    await voidDialog.getByRole('button', { name: 'Void match' }).click();
    await expect(page.locator('section[aria-label="Courts and queue"]')).toBeVisible();

    // Now the session can complete and its summary is derived from real records.
    await page.getByRole('button', { name: 'Complete', exact: true }).click();
    await page.getByRole('dialog', { name: 'Complete this session?' }).getByRole('button', { name: 'Complete session' }).click();
    await expect(page.locator('section[aria-label="Session details"]')).toContainText('Completed');

    const summary = page.locator('section[aria-label="Session summary"]');
    await expect(summary).toContainText('Completed matches');
    await expect(summary).toContainText('Games completed');
    await expect(summary).toContainText('Player 1');
    const stored = await readDb(page);
    expect(stored.openPlaySessions[0].status).toBe('completed');
    expect(stored.matches.filter((match) => match.status === 'completed')).toHaveLength(1);
    expect(stored.matches.filter((match) => match.status === 'void')).toHaveLength(1);
    expect(stored.liveMatchSnapshots).toEqual([]);
  });
});
