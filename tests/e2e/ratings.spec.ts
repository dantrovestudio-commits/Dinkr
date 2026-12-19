import { expect, test, type Page } from '@playwright/test';
import type { ClubDatabase } from '../../src/domain/types';
import { addBaseline, addMatch, addMatchApplication, addPlayer, freshDb } from '../unit/helpers/playerFixtures';
import { CLUB_DB_KEY } from './helpers';

const EARLIER = '2026-12-15T09:00:00.000Z';
const NOW = '2026-12-17T10:00:00.000Z';

async function seed(page: Page, db: ClubDatabase) {
  await page.addInitScript(({ key, raw }) => {
    if (!location.origin.startsWith('http')) return;
    if (localStorage.getItem(key) === null) localStorage.setItem(key, raw);
  }, { key: CLUB_DB_KEY, raw: JSON.stringify(db) });
}

function clubWithLedger(): ClubDatabase {
  const db = freshDb();
  addPlayer(db, 'p1', { fullName: 'Alex Rivera', rating: 2.5 });
  addBaseline(db, 'p1', 2.5, EARLIER);
  addBaseline(db, 'p1', 3.1, NOW);
  db.ratingApplications.push({
    ...db.ratingApplications[db.ratingApplications.length - 1],
    id: 'r1',
    matchId: null,
    playerId: 'p1',
    ratingBefore: 3.1,
    delta: 2.5 - 3.1,
    ratingAfter: 2.5,
    timestamp: NOW,
    reversalReference: db.ratingApplications[db.ratingApplications.length - 1].id,
    kind: 'reversal',
    reason: 'Entered by mistake',
  });
  return db;
}

function clubWithMatchHistory(): ClubDatabase {
  const db = freshDb();
  addPlayer(db, 'p1', { fullName: 'Alex Rivera', rating: 3.1 });
  addPlayer(db, 'p2', { fullName: 'Maya Chen' });
  addBaseline(db, 'p1', 2.5, EARLIER);
  addBaseline(db, 'p1', 3.1, NOW);
  addMatch(db, { id: 'm1', sideA: ['p1'], sideB: ['p2'], eligible: true });
  addMatchApplication(db, 'm1', 'p1');
  return db;
}

test.describe('M7 Ratings module', () => {
  test('empty ratings page is honest and has no calculate, replay or parameter controls', async ({ page, context }) => {
    await page.goto('./#/ratings');
    await expect(page.locator('main h1')).toHaveText('Ratings');
    await expect(page.getByText('No player ratings yet')).toBeVisible();
    await expect(page.getByText('No rating ledger entries')).toBeVisible();
    await expect(page.locator('section[aria-label="Rating parameters"]')).toContainText('dinkr-rating-v1');
    await expect(page.getByText(/applied automatically to eligible completed matches/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /calculate|replay|edit parameters/i })).toHaveCount(0);

    // The module remains usable offline like every other local view.
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.reload();
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 20_000 });
    await context.setOffline(true);
    try {
      await page.reload();
      await expect(page.locator('main h1')).toHaveText('Ratings');
      await expect(page.locator('section[aria-label="Rating parameters"]')).toBeVisible();
    } finally {
      await context.setOffline(false);
    }
  });

  test('displays the ledger and safely reverses the current baseline', async ({ page }) => {
    await page.goto('./#/players');
    await page.getByRole('button', { name: 'Register player' }).click();
    let dialog = page.getByRole('dialog', { name: 'Register player' });
    await dialog.getByLabel('Full name').fill('Alex Rivera');
    await dialog.getByRole('button', { name: 'Register player' }).click();
    await expect(dialog).toHaveCount(0);

    await page.getByRole('button', { name: 'Open profile for Alex Rivera' }).click();
    const profile = page.getByRole('dialog', { name: 'Alex Rivera' });
    await profile.getByRole('button', { name: 'Reassess rating' }).click();
    dialog = page.getByRole('dialog', { name: 'Assess Alex Rivera' });
    await dialog.getByLabel('Assessed rating').fill('3.10');
    await dialog.getByRole('button', { name: 'Save assessment' }).click();
    await expect(dialog).toHaveCount(0);
    await page.keyboard.press('Escape');

    await page.locator('.nav-pill').getByRole('button', { name: 'Ratings', exact: true }).click();
    await expect(page.locator('section[aria-label="Rating ledger"] .list-row')).toHaveCount(2);

    // Audit detail of the current baseline offers a safe reversal.
    await page.getByRole('button', { name: 'Open audit detail for Alex Rivera Initial assessment' }).first().click();
    const entry = page.getByRole('dialog', { name: 'Application audit detail' });
    await expect(entry).toContainText('Initial assessment');
    await entry.getByRole('button', { name: 'Reverse this assessment' }).click();
    await entry.getByRole('button', { name: 'Confirm reversal' }).click();
    await expect(entry).toHaveCount(0);

    const ledger = page.locator('section[aria-label="Rating ledger"]');
    await expect(ledger).toContainText('Reversal');
    await expect(ledger.getByRole('button', { name: /Open audit detail/ }).first()).toContainText('Reversal');
    const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), CLUB_DB_KEY);
    expect(stored.players[0].rating).toBe(2.5);
    expect(stored.ratingApplications.filter((a: { kind: string }) => a.kind === 'initial-assessment')).toHaveLength(2);

    // State filter and per-player history.
    await page.getByLabel('State').selectOption('reversal');
    await expect(page.locator('section[aria-label="Rating ledger"] .list-row')).toHaveCount(1);
    await page.getByLabel('Player').selectOption({ label: 'Alex Rivera' });
    await page.getByRole('button', { name: /rating history/i }).click();
    const history = page.getByRole('dialog', { name: 'Alex Rivera' });
    await expect(history).toContainText('Cache check: consistent');
    await expect(history).toContainText('Current baseline');
    await expect(history.getByRole('button', { name: /replay/i })).toHaveCount(0);
  });

  test('blocks reversal once match-based rating history exists', async ({ page }) => {
    await seed(page, clubWithMatchHistory());
    await page.goto('./#/ratings');
    await page.getByLabel('Kind').selectOption('initial-assessment');
    await page.getByRole('button', { name: 'Open audit detail for Alex Rivera Initial assessment' }).first().click();
    const entry = page.getByRole('dialog', { name: 'Application audit detail' });
    await expect(entry.getByRole('button', { name: 'Reverse this assessment' })).toHaveCount(0);
    await expect(entry).toContainText(/blocked while match-based rating history exists/i);
  });

  test('renders the populated Ratings module at every required width', async ({ page }) => {
    await seed(page, clubWithLedger());
    for (const width of [320, 360, 390, 430, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: width <= 430 ? 780 : 900 });
      await page.goto('./#/ratings');
      await expect(page.locator('main h1')).toHaveText('Ratings');
      await expect(page.locator('section[aria-label="Rating ledger"]')).toContainText('Alex Rivera');
      await expect(page.locator('section[aria-label="Ledger integrity"]')).toBeVisible();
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
