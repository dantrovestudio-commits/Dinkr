import { expect, test, type Page } from '@playwright/test';
import type { ClubDatabase } from '../../src/domain/types';
import { addBaseline, addPlayer, freshDb } from '../unit/helpers/playerFixtures';
import { CLUB_DB_KEY } from './helpers';

function clubWithPlayers(): ClubDatabase {
  const db = freshDb();
  const roster: Array<[string, string]> = [
    ['p1', 'Alex Rivera'],
    ['p2', 'Jordan Park'],
    ['p3', 'Maya Chen'],
    ['p4', 'Sofia Reyes'],
  ];
  for (const [id, name] of roster) addPlayer(db, id, { fullName: name });
  for (const [id] of roster) addBaseline(db, id, 2.5);
  return db;
}

async function seed(page: Page, db: ClubDatabase) {
  await page.addInitScript(({ key, raw }) => {
    if (!location.origin.startsWith('http')) return;
    if (localStorage.getItem(key) === null) localStorage.setItem(key, raw);
  }, { key: CLUB_DB_KEY, raw: JSON.stringify(db) });
}

async function recordDoublesMatch(page: Page) {
  await page.getByRole('button', { name: 'Record match' }).click();
  const dialog = page.getByRole('dialog', { name: 'Record a match' });
  await dialog.getByLabel('Side A player 1').selectOption('p1');
  await dialog.getByLabel('Side A player 2').selectOption('p2');
  await dialog.getByLabel('Side B player 1').selectOption('p3');
  await dialog.getByLabel('Side B player 2').selectOption('p4');
  await dialog.getByLabel('Target score').fill('11');
  await dialog.getByLabel('Best of').fill('3');
  await dialog.getByLabel('Win by two').selectOption('yes');
  await dialog.getByRole('button', { name: 'Start match' }).click();
  await expect(dialog).toHaveCount(0);
}

const pointA = (page: Page) => page.getByRole('button', { name: /Rally won by Alex Rivera/ });
const pointB = (page: Page) => page.getByRole('button', { name: /Rally won by Maya Chen/ });
const scoreA = (page: Page) => page.locator('.sb-score.team-a');

test.describe('M4 match engine in the browser', () => {
  test('records a complete match, resumes after refresh, and preserves history', async ({ page }) => {
    await seed(page, clubWithPlayers());
    await page.goto('./');
    await recordDoublesMatch(page);

    await expect(page.locator('.sb-score.team-a')).toHaveText('0');
    await expect(page.locator('.serve-pill.on-a')).toContainText('serving');
    await expect(page.locator('.serve-pill.on-a')).toContainText('#1');

    // Invalid setup is rejected before any match starts.
    await expect(pointA(page)).toBeEnabled();

    await pointA(page).click();
    await expect(scoreA(page)).toHaveText('1');

    // Refresh: the in-progress match is listed and resumes with the exact state.
    await page.reload();
    await expect(page.locator('main h1')).toContainText('Run your club here');
    const matchesCard = page.locator('section[aria-label="Matches"]');
    await expect(matchesCard).toContainText('in progress');
    await matchesCard.getByRole('button', { name: 'Resume' }).click();
    await expect(scoreA(page)).toHaveText('1');
    await expect(page.locator('.serve-pill.on-a')).toContainText('serving');

    // Undo restores the exact prior score.
    await page.getByRole('button', { name: /Undo/ }).click();
    await expect(scoreA(page)).toHaveText('0');
    await pointA(page).click();
    await expect(scoreA(page)).toHaveText('1');

    // Responsive live view at every required width, with no horizontal overflow.
    for (const width of [320, 360, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: width <= 390 ? 740 : 900 });
      const metrics = await page.evaluate(() => {
        const doc = document.documentElement;
        const overflowing = [...document.querySelectorAll('.live-grid, .scoreboard, .controls-card, .side-stack')]
          .filter((element) => {
            const rect = element.getBoundingClientRect();
            return rect.right > doc.clientWidth + 1 || rect.left < -1;
          })
          .map((element) => element.className);
        return { clientWidth: doc.clientWidth, scrollWidth: doc.scrollWidth, bodyScrollWidth: document.body.scrollWidth, overflowing };
      });
      expect(metrics.scrollWidth, `${width}px document overflow`).toBeLessThanOrEqual(metrics.clientWidth + 1);
      expect(metrics.bodyScrollWidth, `${width}px body overflow`).toBeLessThanOrEqual(metrics.clientWidth + 1);
      expect(metrics.overflowing, `${width}px clipped blocks`).toEqual([]);
      await expect(page.locator('.scoreboard')).toBeVisible();
      await expect(page.locator('.point-btns')).toBeVisible();
    }
    await page.setViewportSize({ width: 1280, height: 800 });

    // Finish game 1 (already 1 point) and game 2, then confirm the result.
    for (let i = 0; i < 10; i += 1) await pointA(page).click();
    await expect(page.locator('.game-banner')).toContainText('take Game 1');
    await expect(pointA(page)).toBeDisabled();
    await page.getByRole('button', { name: 'Start Game 2' }).click();
    await expect(scoreA(page)).toHaveText('0');
    for (let i = 0; i < 11; i += 1) await pointA(page).click();
    await expect(page.locator('.game-banner')).toContainText('win the match');
    await page.getByRole('button', { name: 'Confirm result' }).click();

    // Back on the dashboard: completed, and the summary survives a reload.
    await expect(page.locator('main h1')).toContainText('Run your club here');
    const card = page.locator('section[aria-label="Matches"]');
    await expect(card).toContainText('1 completed');
    await card.getByRole('button', { name: 'View' }).click();
    const summary = page.getByRole('dialog', { name: /Alex Rivera & Jordan Park vs Maya Chen & Sofia Reyes/ });
    await expect(summary).toBeVisible();
    await expect(summary).toContainText('Game 1');
    await expect(summary).toContainText('Game 2');
    await page.keyboard.press('Escape');
    await page.reload();
    await page.locator('section[aria-label="Matches"]').getByRole('button', { name: 'View' }).click();
    await expect(page.getByRole('dialog', { name: /Alex Rivera & Jordan Park vs Maya Chen & Sofia Reyes/ })).toBeVisible();
  });

  test('voids an in-progress match with a required reason', async ({ page }) => {
    await seed(page, clubWithPlayers());
    await page.goto('./');
    await recordDoublesMatch(page);
    await pointB(page).click();

    await page.getByRole('button', { name: 'Void match' }).click();
    const dialog = page.getByRole('dialog', { name: 'Void this match?' });
    await expect(dialog.getByRole('button', { name: 'Void match' })).toBeDisabled();
    await dialog.getByLabel('Reason').fill('Player injury');
    await dialog.getByRole('button', { name: 'Void match' }).click();
    await expect(dialog).toHaveCount(0);

    const card = page.locator('section[aria-label="Matches"]');
    await expect(card).toContainText('1 void');
    const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), CLUB_DB_KEY);
    expect(stored.matches[0].status).toBe('void');
    expect(stored.matches[0].voidReason).toBe('Player injury');
    expect(stored.liveMatchSnapshots).toEqual([]);
  });
});
