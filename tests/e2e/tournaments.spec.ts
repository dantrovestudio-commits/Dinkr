import { expect, test, type Page } from '@playwright/test';
import type { ClubDatabase } from '../../src/domain/types';
import { addPlayer, freshDb } from '../unit/helpers/playerFixtures';
import { CLUB_DB_KEY } from './helpers';

const NOW = '2026-12-18T10:00:00.000Z';

function clubWithSetup(): ClubDatabase {
  const db = freshDb();
  for (const [id, name] of [
    ['p1', 'Alex Rivera'],
    ['p2', 'Maya Chen'],
    ['p3', 'Jordan Park'],
    ['p4', 'Sofia Reyes'],
    ['p5', 'Noah Lim'],
    ['p6', 'Priya Shah'],
  ] as Array<[string, string]>) {
    addPlayer(db, id, { fullName: name });
  }
  db.venues.push({ id: 'v1', name: 'Riverside', address: '', notes: '', active: true, createdAt: NOW, updatedAt: NOW });
  db.courts.push(
    { id: 'c1', venueId: 'v1', name: 'Court 1', sortOrder: 1, active: true, createdAt: NOW, updatedAt: NOW },
    { id: 'c2', venueId: 'v1', name: 'Court 2', sortOrder: 2, active: true, createdAt: NOW, updatedAt: NOW },
  );
  db.settings.venueIds = ['v1'];
  db.settings.courtIds = ['c1', 'c2'];
  db.events.push({
    id: 'e1', name: 'Winter Gathering', type: 'Club gathering', date: '2026-12-20',
    startTime: '09:00', endTime: null, venueId: 'v1', description: '', capacity: null,
    status: 'planned', notes: '', linkedTournamentId: null, createdAt: NOW, updatedAt: NOW,
  });
  return db;
}

async function seed(page: Page, db: ClubDatabase) {
  await page.addInitScript(({ key, raw }) => {
    if (!location.origin.startsWith('http')) return;
    if (localStorage.getItem(key) === null) localStorage.setItem(key, raw);
  }, { key: CLUB_DB_KEY, raw: JSON.stringify(db) });
}

async function ensureControlled(page: Page) {
  await page.goto('./#/tournaments');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 20_000 });
}

const detail = (page: Page) => page.locator('section[aria-label="Tournament details"]');
const entries = (page: Page) => page.locator('section[aria-label="Tournament entries"]');

async function addEntry(page: Page, players: [string, string], name: string, seed?: string) {
  await entries(page).getByRole('button', { name: 'Add entry' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add entry' });
  await dialog.getByLabel('Player 1').selectOption(players[0]);
  await dialog.getByLabel('Player 2').selectOption(players[1]);
  if (name) await dialog.getByLabel('Team name').fill(name);
  if (seed) await dialog.getByLabel('Manual seed').fill(seed);
  await dialog.getByRole('button', { name: 'Add entry' }).click();
  return dialog;
}

test.describe('M9.1 tournament foundation', () => {
  test('empty tournaments page is honest and offers setup only', async ({ page }) => {
    await page.goto('./#/tournaments');
    await expect(page.locator('main h1')).toHaveText('Tournaments');
    await expect(page.getByText('No tournaments stored yet')).toBeVisible();
    await expect(page.getByRole('button', { name: 'New tournament' })).toBeVisible();
    await expect(page.getByRole('button', { name: /generate|bracket|standings/i })).toHaveCount(0);
  });

  test('creates, edits, seeds, removes, links and persists a draft tournament', async ({ page, context }) => {
    await seed(page, clubWithSetup());
    await ensureControlled(page);

    await page.getByRole('button', { name: 'New tournament' }).click();
    let dialog = page.getByRole('dialog', { name: 'New tournament' });
    await dialog.getByLabel('Tournament name').fill('Winter Classic');
    await dialog.getByLabel('Date').fill('2026-12-20');
    await dialog.getByLabel('Start time').fill('09:00');
    await dialog.getByLabel('Venue').selectOption({ label: 'Riverside' });
    await dialog.getByLabel('Court 1').check();
    await dialog.getByLabel('Court 2').check();
    await dialog.getByLabel('Target score (optional)').fill('11');
    await dialog.getByLabel('Best of (optional)').fill('3');
    await dialog.getByLabel('Win by two (optional)').selectOption('yes');
    await dialog.getByLabel('Linked event (optional)').selectOption({ label: 'Winter Gathering' });
    await dialog.getByLabel('Notes').fill('Club championship');
    await dialog.getByRole('button', { name: 'Create tournament' }).click();
    await expect(dialog).toHaveCount(0);

    await expect(page).toHaveURL(/#\/tournaments\?tournament=/);
    const tournamentUrl = page.url();
    await expect(detail(page)).toContainText('Winter Classic');
    await expect(detail(page)).toContainText('Riverside');
    await expect(detail(page)).toContainText('Court 1, Court 2');
    await expect(detail(page)).toContainText('Target 11');
    await expect(page.locator('section[aria-label="Linked events"]')).toContainText('Winter Gathering');

    // Edit a draft.
    await detail(page).getByRole('button', { name: 'Edit tournament' }).click();
    dialog = page.getByRole('dialog', { name: 'Edit tournament' });
    await dialog.getByLabel('Tournament name').fill('Winter Classic II');
    await dialog.getByRole('button', { name: 'Save tournament' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(detail(page)).toContainText('Winter Classic II');

    // Two entries, one seeded.
    await addEntry(page, ['p1', 'p2'], 'Team Alpha', '1');
    await expect(entries(page)).toContainText('Seed 1');
    await expect(entries(page)).toContainText('Team Alpha');
    await addEntry(page, ['p3', 'p4'], '');
    await expect(entries(page)).toContainText('Jordan Park & Sofia Reyes');
    await expect(entries(page)).toContainText('Unseeded');

    // Duplicate player and duplicate seed are rejected.
    dialog = await addEntry(page, ['p1', 'p5'], '');
    await expect(dialog).toContainText(/already has an active entry/);
    await page.keyboard.press('Escape');
    dialog = await addEntry(page, ['p5', 'p6'], '', '1');
    await expect(dialog).toContainText(/Seed 1 is already assigned/);
    await page.keyboard.press('Escape');

    // Edit the seeded entry.
    await entries(page).locator('.list-row', { hasText: 'Team Alpha' }).getByRole('button', { name: 'Edit' }).click();
    dialog = page.getByRole('dialog', { name: 'Edit entry' });
    await dialog.getByLabel('Team name').fill('Team Alpha Renamed');
    await dialog.getByLabel('Manual seed').fill('2');
    await dialog.getByRole('button', { name: 'Save entry' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(entries(page)).toContainText('Seed 2');
    await expect(entries(page)).toContainText('Team Alpha Renamed');

    // Remove the unseeded entry.
    await entries(page).locator('.list-row', { hasText: 'Jordan Park' }).getByRole('button', { name: 'Remove' }).click();
    await page.getByRole('dialog', { name: 'Remove this entry?' }).getByRole('button', { name: 'Remove entry' }).click();
    await expect(entries(page)).not.toContainText('Jordan Park & Sofia Reyes');

    // Cross-module event link is visible from the Event side.
    await page.goto('./#/events?event=e1');
    await expect(page.locator('section[aria-label="Event details"]')).toContainText('Winter Classic II');

    // Reload and offline reload keep the tournament.
    await page.goto(tournamentUrl);
    await expect(detail(page)).toContainText('Winter Classic II');
    await page.reload();
    await expect(detail(page)).toContainText('Winter Classic II');
    await context.setOffline(true);
    try {
      await page.reload();
      await expect(page.locator('main h1')).toHaveText('Tournaments');
      await expect(detail(page)).toContainText('Winter Classic II');
      await expect(entries(page)).toContainText('Team Alpha Renamed');
    } finally {
      await context.setOffline(false);
    }
  });

  test('validates setup fields and handles unknown deep links', async ({ page }) => {
    await page.goto('./#/tournaments?tournament=missing');
    await expect(page.getByRole('heading', { name: 'Tournament not found' })).toBeVisible();
    await page.getByRole('button', { name: 'Back to tournaments' }).click();
    await expect(page).toHaveURL(/#\/tournaments$/);

    await page.getByRole('button', { name: 'New tournament' }).click();
    const dialog = page.getByRole('dialog', { name: 'New tournament' });
    await dialog.getByRole('button', { name: 'Create tournament' }).click();
    await expect(dialog).toContainText('Tournament name is required');
    await expect(dialog).toContainText('Enter a valid tournament date');

    await dialog.getByLabel('Tournament name').fill('Mismatch Cup');
    await dialog.getByLabel('Date').fill('2026-12-20');
    await dialog.getByLabel('Start time').fill('09:00');
    await dialog.getByLabel('Match format').selectOption('singles');
    await dialog.getByRole('button', { name: 'Create tournament' }).click();
    await expect(dialog).toContainText('Entry mode must match the tournament match format');
  });

  test('renders the tournament experience at every required width', async ({ page }) => {
    const db = clubWithSetup();
    db.tournaments.push({
      id: 't1', name: 'Responsive Cup', date: '2026-12-20', startTime: '09:00', venueId: 'v1',
      courtIds: ['c1', 'c2'], format: 'doubles', tournamentFormat: 'round-robin',
      entryMode: 'fixed-doubles', scoringSnapshot: null, seedingConfig: {}, qualificationRules: {},
      status: 'draft', rosterLockedAt: null, notes: '', createdAt: NOW,
      updatedAt: NOW,
    });
    db.tournamentEntries.push({
      id: 'te1', tournamentId: 't1', name: 'Team Responsive', playerIds: ['p1', 'p2'], seed: 1,
      poolId: null, status: 'active', checkedInAt: null, replacementAudit: [],
      createdAt: NOW, updatedAt: NOW,
    });
    await seed(page, db);

    for (const width of [320, 360, 390, 430, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: width <= 430 ? 780 : 900 });
      await page.goto('./#/tournaments?tournament=t1');
      await expect(detail(page)).toContainText('Responsive Cup');
      const metrics = await page.evaluate(() => ({
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
        bodyScrollWidth: document.body.scrollWidth,
      }));
      expect(metrics.scrollWidth, `${width}px document overflow`).toBeLessThanOrEqual(metrics.clientWidth + 1);
      expect(metrics.bodyScrollWidth, `${width}px body overflow`).toBeLessThanOrEqual(metrics.clientWidth + 1);
    }

    await page.setViewportSize({ width: 320, height: 780 });
    await page.goto('./#/tournaments');
    await page.getByRole('button', { name: 'New tournament' }).click();
    const dialog = page.getByRole('dialog', { name: 'New tournament' });
    await expect(dialog).toBeVisible();
    const metrics = await page.evaluate(() => ({
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
    }));
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  });
});
