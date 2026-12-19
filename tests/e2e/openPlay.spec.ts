import { expect, test, type Page } from '@playwright/test';
import type { ClubDatabase } from '../../src/domain/types';
import { CLUB_DB_KEY } from './helpers';
import { addPlayer, freshDb } from '../unit/helpers/playerFixtures';

const NOW = '2026-12-17T10:00:00.000Z';

function clubWithFacilities(): ClubDatabase {
  const db = freshDb();
  for (const [id, name] of [
    ['p1', 'Alex Rivera'],
    ['p2', 'Maya Chen'],
    ['p3', 'Jordan Park'],
    ['p4', 'Sofia Reyes'],
  ] as Array<[string, string]>) {
    addPlayer(db, id, { fullName: name });
  }
  db.venues.push({ id: 'v1', name: 'Riverside Courts', address: '12 River Road', notes: '', active: true, createdAt: NOW, updatedAt: NOW });
  db.courts.push(
    { id: 'c1', venueId: 'v1', name: 'Court 1', sortOrder: 1, active: true, createdAt: NOW, updatedAt: NOW },
    { id: 'c2', venueId: 'v1', name: 'Court 2', sortOrder: 2, active: true, createdAt: NOW, updatedAt: NOW },
  );
  db.settings.venueIds = ['v1'];
  db.settings.courtIds = ['c1', 'c2'];
  return db;
}

async function seed(page: Page, db: ClubDatabase) {
  await page.addInitScript(({ key, raw }) => {
    if (!location.origin.startsWith('http')) return;
    if (localStorage.getItem(key) === null) localStorage.setItem(key, raw);
  }, { key: CLUB_DB_KEY, raw: JSON.stringify(db) });
}

async function ensureControlled(page: Page) {
  await page.goto('./#/open-play');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 20_000 });
}

async function createSessionViaUi(page: Page, name: string) {
  await page.getByRole('button', { name: 'New session' }).click();
  const dialog = page.getByRole('dialog', { name: 'New session' });
  await dialog.getByLabel('Session name').fill(name);
  await dialog.getByLabel('Date').fill('2026-12-17');
  await dialog.getByLabel('Start time').fill('18:00');
  await dialog.getByLabel('Venue').selectOption({ label: 'Riverside Courts' });
  await dialog.getByLabel('Court 1').check();
  await dialog.getByLabel('Court 2').check();
  await dialog.getByLabel('Target score').fill('11');
  await dialog.getByLabel('Best of').fill('3');
  await dialog.getByLabel('Win by two').selectOption('yes');
  await dialog.getByRole('button', { name: 'Create session' }).click();
  await expect(dialog).toHaveCount(0);
}

const detail = (page: Page) => page.locator('section[aria-label="Session details"]');

test.describe('M5.1 Open Play session foundation', () => {
  test('creates and edits a session, deep-links it, and survives refresh and offline reload', async ({ page, context }) => {
    await seed(page, clubWithFacilities());
    await ensureControlled(page);

    await page.goto('./#/open-play');
    await expect(page.locator('main h1')).toHaveText('Open Play');
    await expect(page.getByText('No Open Play sessions stored yet')).toBeVisible();

    await createSessionViaUi(page, 'Wednesday Open Play');
    await expect(page).toHaveURL(/#\/open-play\?session=/);
    await expect(detail(page)).toContainText('Wednesday Open Play');
    await expect(detail(page)).toContainText('Riverside Courts');
    await expect(detail(page)).toContainText('Court 1, Court 2');
    await expect(detail(page)).toContainText('Planned');

    await page.reload();
    await expect(detail(page)).toContainText('Wednesday Open Play');

    await detail(page).getByRole('button', { name: 'Edit' }).click();
    const edit = page.getByRole('dialog', { name: 'Edit session' });
    await edit.getByLabel('Session name').fill('Wednesday Night Open Play');
    await edit.getByRole('button', { name: 'Save session' }).click();
    await expect(edit).toHaveCount(0);
    await expect(detail(page)).toContainText('Wednesday Night Open Play');

    await context.setOffline(true);
    try {
      await page.reload();
      await expect(page.locator('main h1')).toHaveText('Open Play');
      await expect(detail(page)).toContainText('Wednesday Night Open Play');
    } finally {
      await context.setOffline(false);
    }
  });

  test('runs all four statuses, persists pause/resume, and allows multiple Active sessions', async ({ page }) => {
    await seed(page, clubWithFacilities());
    await page.goto('./#/open-play');

    await createSessionViaUi(page, 'Session One');
    await detail(page).getByRole('button', { name: 'Start session' }).click();
    await expect(detail(page)).toContainText('Active');

    await detail(page).getByRole('button', { name: 'Pause' }).click();
    await expect(detail(page)).toContainText('Paused');
    await page.reload();
    await expect(detail(page)).toContainText('Paused');
    await detail(page).getByRole('button', { name: 'Resume' }).click();
    await expect(detail(page).locator('.chip', { hasText: 'Paused' })).toHaveCount(0);

    await page.getByRole('button', { name: 'All sessions' }).click();
    await createSessionViaUi(page, 'Session Two');
    await detail(page).getByRole('button', { name: 'Start session' }).click();
    await page.getByRole('button', { name: 'All sessions' }).click();

    const rows = page.locator('section[aria-label="Open Play sessions"] .list-row');
    await expect(rows).toHaveCount(2);
    await expect(page.locator('.module-chips')).toContainText('2 active');

    await page.getByRole('button', { name: 'Open session Session One' }).click();
    await detail(page).getByRole('button', { name: 'Complete' }).click();
    await page.getByRole('dialog', { name: 'Complete this session?' }).getByRole('button', { name: 'Complete session' }).click();
    await expect(detail(page)).toContainText('Completed');
    await page.getByRole('button', { name: 'All sessions' }).click();

    await page.getByRole('button', { name: 'Open session Session Two' }).click();
    await detail(page).getByRole('button', { name: 'Cancel session' }).click();
    await page.getByRole('dialog', { name: 'Cancel this session?' }).getByRole('button', { name: 'Cancel session' }).click();
    await expect(detail(page)).toContainText('Cancelled');
    await page.getByRole('button', { name: 'All sessions' }).click();

    await createSessionViaUi(page, 'Session Three');
    await page.getByRole('button', { name: 'All sessions' }).click();
    const list = page.locator('section[aria-label="Open Play sessions"]');
    await expect(list).toContainText('Completed');
    await expect(list).toContainText('Cancelled');
    await expect(list).toContainText('Planned');
  });

  test('handles unknown sessions and keeps Back/Forward in sync with the deep link', async ({ page }) => {
    await seed(page, clubWithFacilities());
    await page.goto('./#/open-play?session=does-not-exist');
    await expect(page.getByRole('heading', { name: 'Session not found' })).toBeVisible();
    await page.getByRole('button', { name: 'Back to sessions' }).click();
    await expect(page).toHaveURL(/#\/open-play$/);

    await createSessionViaUi(page, 'Deep Link Session');
    const url = page.url();
    const sessionId = new URL(url).hash.split('session=')[1];
    await page.getByRole('button', { name: 'All sessions' }).click();

    await page.getByRole('button', { name: 'Open session Deep Link Session' }).click();
    await expect(detail(page)).toContainText('Deep Link Session');
    await page.goBack();
    await expect(page).toHaveURL(/#\/open-play$/);
    await page.goForward();
    await expect(detail(page)).toContainText('Deep Link Session');

    await page.goto(`./#/open-play?session=${sessionId}`);
    await expect(detail(page)).toContainText('Deep Link Session');
    await page.reload();
    await expect(detail(page)).toContainText('Deep Link Session');
  });

  test('pausing a session does not affect an in-progress standalone match', async ({ page }) => {
    await seed(page, clubWithFacilities());
    await page.goto('./');

    await page.getByRole('button', { name: 'Record match' }).click();
    const setup = page.getByRole('dialog', { name: 'Record a match' });
    await setup.getByLabel('Side A player 1').selectOption('p1');
    await setup.getByLabel('Side A player 2').selectOption('p2');
    await setup.getByLabel('Side B player 1').selectOption('p3');
    await setup.getByLabel('Side B player 2').selectOption('p4');
    await setup.getByLabel('Target score').fill('11');
    await setup.getByLabel('Best of').fill('1');
    await setup.getByLabel('Win by two').selectOption('yes');
    await setup.getByRole('button', { name: 'Start match' }).click();
    await page.locator('.point-btn.a').click();
    await expect(page.locator('.sb-score.team-a')).toHaveText('1');
    await page.getByRole('button', { name: /Leave match/ }).click();

    await page.locator('.nav-pill').getByRole('button', { name: 'Open Play', exact: true }).click();
    await createSessionViaUi(page, 'Paused Session');
    await detail(page).getByRole('button', { name: 'Start session' }).click();
    await detail(page).getByRole('button', { name: 'Pause' }).click();
    await expect(detail(page)).toContainText('Paused');

    await page.locator('.nav-pill').getByRole('button', { name: 'Dashboard', exact: true }).click();
    const matches = page.locator('section[aria-label="Matches"]');
    await matches.getByRole('button', { name: 'Resume' }).click();
    await expect(page.locator('.sb-score.team-a')).toHaveText('1');
    await page.locator('.point-btn.a').click();
    await expect(page.locator('.sb-score.team-a')).toHaveText('2');
  });

  test('session list and detail render at every required width', async ({ page }) => {
    const db = clubWithFacilities();
    db.openPlaySessions.push({
      id: 's1',
      name: 'Responsive Session',
      date: '2026-12-17',
      startTime: '18:00',
      endTime: '20:00',
      venueId: 'v1',
      courtIds: ['c1', 'c2'],
      notes: 'A long note that should wrap rather than overflow the layout on a narrow phone screen.',
      format: 'doubles',
      targetCompletedMatches: 3,
      maxGamesPerPlayer: 6,
      scoringSnapshot: { mode: 'side-out', targetScore: 11, winByTwo: true, bestOf: 3 },
      status: 'active',
      seriesId: null,
      seriesOccurrenceKey: null,
      seriesRevision: null,
      seriesOverride: false,
      createdAt: NOW,
      updatedAt: NOW,
    });
    db.sessionParticipants.push({
      id: 'sp1',
      sessionId: 's1',
      playerId: 'p1',
      status: 'present',
      arrivedAt: NOW,
      lastAvailableAt: NOW,
      departedAt: null,
      notes: '',
      createdAt: NOW,
      updatedAt: NOW,
    });
    await seed(page, db);

    for (const width of [320, 360, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: width <= 390 ? 740 : 900 });
      await page.goto('./#/open-play?session=s1');
      await expect(detail(page)).toContainText('Responsive Session');
      await expect(page.locator('section[aria-label="Session roster"]')).toContainText('Alex Rivera');
      await expect(page.locator('section[aria-label="Session scoring configuration"]')).toBeVisible();

      const metrics = await page.evaluate(() => {
        const doc = document.documentElement;
        const overflowing = [...document.querySelectorAll('.module-head, .module-grid, .kv-list, .row-actions')]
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
    }
  });
});
