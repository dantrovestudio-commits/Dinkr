import { expect, test, type Page } from '@playwright/test';
import type { ClubDatabase, OpenPlaySession } from '../../src/domain/types';
import { addPlayer, freshDb } from '../unit/helpers/playerFixtures';
import { CLUB_DB_KEY } from './helpers';

const NOW = '2026-12-17T10:00:00.000Z';

async function seedDatabase(page: Page, db: ClubDatabase) {
  await page.addInitScript(({ key, raw }) => {
    if (!location.origin.startsWith('http')) return;
    if (localStorage.getItem(key) === null) localStorage.setItem(key, raw);
  }, { key: CLUB_DB_KEY, raw: JSON.stringify(db) });
}

function addActiveSession(db: ClubDatabase, id: string, name: string): OpenPlaySession {
  const session: OpenPlaySession = {
    id,
    name,
    date: '2026-12-17',
    startTime: '18:00',
    endTime: null,
    venueId: null,
    courtIds: [],
    notes: '',
    format: 'doubles',
    targetCompletedMatches: 3,
    maxGamesPerPlayer: null,
    scoringSnapshot: { mode: 'side-out', targetScore: 11, winByTwo: true, bestOf: 3 },
    status: 'active',
    seriesId: null,
    seriesOccurrenceKey: null,
    seriesRevision: null,
    seriesOverride: false,
    createdAt: NOW,
    updatedAt: NOW,
  };
  db.openPlaySessions.push(session);
  return session;
}

test.describe('P0 UI remediation', () => {
  test('seven-route mobile navigation fits with 44px targets at 320–430px', async ({ page }) => {
    await page.goto('./');

    for (const width of [320, 360, 390, 430]) {
      await page.setViewportSize({ width, height: 800 });
      const nav = page.locator('.mobile-nav');
      await expect(nav).toBeVisible();
      const items = nav.locator('.mn-item');
      await expect(items).toHaveCount(7);
      for (let index = 0; index < 7; index += 1) {
        await expect(items.nth(index)).toBeVisible();
        const box = await items.nth(index).boundingBox();
        expect(box, `item ${index} at ${width}px`).not.toBeNull();
        expect(box!.height, `item ${index} height at ${width}px`).toBeGreaterThanOrEqual(44);
        expect(box!.width, `item ${index} width at ${width}px`).toBeGreaterThanOrEqual(44);
      }
      const metrics = await page.evaluate(() => ({
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
      }));
      expect(metrics.scrollWidth, `${width}px overflow`).toBeLessThanOrEqual(metrics.clientWidth + 1);
    }

    await page.setViewportSize({ width: 320, height: 800 });
    const tournaments = page.locator('.mobile-nav').getByRole('button', { name: 'Tournaments', exact: true });
    await tournaments.click();
    await expect(page).toHaveURL(/#\/tournaments$/);
    await expect(tournaments).toHaveAttribute('aria-current', 'page');
  });

  test('session status confirmations are accessible dialogs with preserved outcomes', async ({ page }) => {
    const db = freshDb();
    addActiveSession(db, 's1', 'Complete Me');
    addActiveSession(db, 's2', 'Cancel Me');
    await seedDatabase(page, db);

    await page.goto('./#/open-play?session=s1');
    const detail = page.locator('section[aria-label="Session details"]');
    const complete = detail.getByRole('button', { name: 'Complete' });

    // Escape cancels, changes nothing, and restores focus to the trigger.
    await complete.click();
    const completeDialog = page.getByRole('dialog', { name: 'Complete this session?' });
    await expect(completeDialog).toBeVisible();

    // Dialog title and description are programmatically associated.
    await expect(completeDialog).toHaveAttribute('aria-labelledby');
    const describedBy = await completeDialog.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    const describedElement = page.locator(`#${describedBy}`);
    await expect(describedElement).toHaveCount(1);
    await expect(describedElement).not.toHaveAttribute('aria-hidden');
    const messageText = await describedElement.textContent();
    expect(messageText?.trim().length).toBeGreaterThan(0);

    await page.keyboard.press('Escape');
    await expect(completeDialog).toHaveCount(0);
    await expect(complete).toBeFocused();
    await expect(detail).toContainText('Active');

    // Confirming keeps the original outcome.
    await complete.click();
    await page
      .getByRole('dialog', { name: 'Complete this session?' })
      .getByRole('button', { name: 'Complete session' })
      .click();
    await expect(detail).toContainText('Completed');

    await page.goto('./#/open-play?session=s2');
    const cancel = page.locator('section[aria-label="Session details"]').getByRole('button', { name: 'Cancel session' });
    await cancel.click();
    const cancelDialog = page.getByRole('dialog', { name: 'Cancel this session?' });
    await cancelDialog.getByRole('button', { name: 'Keep session' }).click();
    await expect(cancelDialog).toHaveCount(0);
    await expect(page.locator('section[aria-label="Session details"]')).toContainText('Active');

    await cancel.click();
    await page
      .getByRole('dialog', { name: 'Cancel this session?' })
      .getByRole('button', { name: 'Cancel session' })
      .click();
    await expect(page.locator('section[aria-label="Session details"]')).toContainText('Cancelled');
  });

  test('player names and avatars stay visible at 320–430px', async ({ page }) => {
    const db = freshDb();
    addPlayer(db, 'p1', { fullName: 'Alex Rivera' });
    addPlayer(db, 'p2', { fullName: 'Maya Chen' });
    addPlayer(db, 'p3', { fullName: 'Jordan Park' });
    await seedDatabase(page, db);
    await page.goto('./#/players');

    for (const width of [320, 360, 390, 430]) {
      await page.setViewportSize({ width, height: 800 });
      const rows = page.locator('section[aria-label="Player directory"] .list-row');
      await expect(rows).toHaveCount(3);
      for (let index = 0; index < 3; index += 1) {
        await expect(rows.nth(index).locator('.avatar')).toBeVisible();
      }
      await expect(rows.first()).toContainText('Alex Rivera');
      const metrics = await page.evaluate(() => ({
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
      }));
      expect(metrics.scrollWidth, `${width}px overflow`).toBeLessThanOrEqual(metrics.clientWidth + 1);
    }
  });

  test('desktop shell stays bounded and centered at 1920px', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto('./');
    const shell = page.locator('.shell');
    await expect(shell).toBeVisible();
    const box = await shell.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeLessThanOrEqual(1241);
    expect(box!.x).toBeGreaterThan(300);
    await expect(page.locator('.topbar')).toBeVisible();
    const metrics = await page.evaluate(() => ({
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
    }));
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
  });
});
