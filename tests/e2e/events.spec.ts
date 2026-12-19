import { expect, test, type Page } from '@playwright/test';
import type { ClubDatabase } from '../../src/domain/types';
import { addPlayer, freshDb } from '../unit/helpers/playerFixtures';
import { CLUB_DB_KEY } from './helpers';

const NOW = '2026-12-18T10:00:00.000Z';

function clubWithVenue(): ClubDatabase {
  const db = freshDb();
  db.venues.push({ id: 'v1', name: 'Riverside', address: '', notes: '', active: true, createdAt: NOW, updatedAt: NOW });
  db.settings.venueIds = ['v1'];
  return db;
}

async function seed(page: Page, db: ClubDatabase) {
  await page.addInitScript(({ key, raw }) => {
    if (!location.origin.startsWith('http')) return;
    if (localStorage.getItem(key) === null) localStorage.setItem(key, raw);
  }, { key: CLUB_DB_KEY, raw: JSON.stringify(db) });
}

async function ensureControlled(page: Page) {
  await page.goto('./#/events');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 20_000 });
}

const detail = (page: Page) => page.locator('section[aria-label="Event details"]');

test.describe('M8.1 Events foundation', () => {
  test('empty events page is honest and exposes only event management', async ({ page }) => {
    await page.goto('./#/events');
    await expect(page.locator('main h1')).toHaveText('Events');
    await expect(page.getByText('No events stored yet')).toBeVisible();
    await expect(page.getByRole('button', { name: 'New event' })).toBeVisible();
    await expect(page.getByRole('button', { name: /check.?in|register|waitlist/i })).toHaveCount(0);
  });

  test('creates and edits an event, deep-links it, and survives reload and offline reload', async ({ page, context }) => {
    await seed(page, clubWithVenue());
    await ensureControlled(page);

    await page.getByRole('button', { name: 'New event' }).click();
    let dialog = page.getByRole('dialog', { name: 'New event' });
    await dialog.getByLabel('Event name').fill('Winter Social');
    await dialog.getByLabel('Type').fill('Club gathering');
    await dialog.getByLabel('Date').fill('2026-12-20');
    await dialog.getByLabel('Start time').fill('18:00');
    await dialog.getByLabel('End time (optional)').fill('20:00');
    await dialog.getByLabel('Venue').selectOption({ label: 'Riverside' });
    await dialog.getByLabel('Capacity (optional)').fill('16');
    await dialog.getByLabel('Description').fill('Holiday club night');
    await dialog.getByRole('button', { name: 'Create event' }).click();
    await expect(dialog).toHaveCount(0);

    await expect(page).toHaveURL(/#\/events\?event=/);
    await expect(detail(page)).toContainText('Winter Social');
    await expect(detail(page)).toContainText('Riverside');
    await expect(detail(page)).toContainText('16');
    await expect(detail(page)).toContainText('Only confirmed registrations consume capacity');

    await detail(page).getByRole('button', { name: 'Edit event' }).click();
    dialog = page.getByRole('dialog', { name: 'Edit event' });
    await dialog.getByLabel('Event name').fill('Winter Social Night');
    await dialog.getByLabel('Capacity (optional)').fill('24');
    await dialog.getByRole('button', { name: 'Save event' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(detail(page)).toContainText('Winter Social Night');
    await expect(detail(page)).toContainText('24');

    await page.reload();
    await expect(detail(page)).toContainText('Winter Social Night');

    await page.getByRole('button', { name: 'All events' }).click();
    await expect(page.getByRole('button', { name: 'Open event Winter Social Night' })).toBeVisible();
    await page.getByRole('button', { name: 'Open event Winter Social Night' }).click();
    await expect(detail(page)).toContainText('Winter Social Night');
    await page.goBack();
    await expect(page.getByRole('button', { name: 'Open event Winter Social Night' })).toBeVisible();
    await page.goForward();
    await expect(detail(page)).toContainText('Winter Social Night');

    await context.setOffline(true);
    try {
      await page.reload();
      await expect(page.locator('main h1')).toHaveText('Events');
      await expect(detail(page)).toContainText('Winter Social Night');
    } finally {
      await context.setOffline(false);
    }
  });

  test('rejects invalid event data without storing anything', async ({ page }) => {
    await page.goto('./#/events');
    await page.getByRole('button', { name: 'New event' }).click();
    const dialog = page.getByRole('dialog', { name: 'New event' });

    await dialog.getByRole('button', { name: 'Create event' }).click();
    await expect(dialog).toContainText('Event name is required');
    await expect(dialog).toContainText('Enter a valid event date');

    await dialog.getByLabel('Event name').fill('Bad Capacity');
    await dialog.getByLabel('Date').fill('2026-12-20');
    await dialog.getByLabel('Start time').fill('18:00');
    await dialog.getByLabel('Capacity (optional)').fill('0');
    await dialog.getByRole('button', { name: 'Create event' }).click();
    await expect(dialog).toContainText('Capacity must be');

    await page.keyboard.press('Escape');
    const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), CLUB_DB_KEY);
    expect(stored.events).toEqual([]);
  });

  test('handles unknown event deep links safely', async ({ page }) => {    await page.goto('./#/events?event=does-not-exist');
    await expect(page.getByRole('heading', { name: 'Event not found' })).toBeVisible();
    await page.getByRole('button', { name: 'Back to events' }).click();
    await expect(page).toHaveURL(/#\/events$/);
  });

  test('associates form errors with their fields', async ({ page }) => {
    await page.goto('./#/events');
    await page.getByRole('button', { name: 'New event' }).click();
    const dialog = page.getByRole('dialog', { name: 'New event' });
    await dialog.getByRole('button', { name: 'Create event' }).click();

    const name = dialog.getByLabel('Event name');
    await expect(name).toHaveAttribute('aria-invalid', 'true');
    const describedBy = await name.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    await expect(page.locator(`#${describedBy}`)).toContainText('Event name is required');

    await name.fill('Time Test');
    await dialog.getByLabel('Date').fill('2026-12-20');
    await dialog.getByLabel('Start time').fill('18:00');
    await dialog.getByLabel(/End time/).fill('17:00');
    await dialog.getByRole('button', { name: 'Create event' }).click();
    await expect(dialog.getByLabel(/End time/)).toHaveAttribute('aria-invalid', 'true');
    await expect(dialog).toContainText('End time must be later than the start time');
  });

  test('event form dialog stays usable at 320–430px', async ({ page }) => {
    await page.goto('./#/events');
    for (const width of [320, 360, 390, 430]) {
      await page.setViewportSize({ width, height: 720 });
      if (!page.url().endsWith('#/events')) await page.goto('./#/events');
      await page.getByRole('button', { name: 'New event' }).click();
      const dialog = page.getByRole('dialog', { name: 'New event' });
      await expect(dialog).toBeVisible();

      const modal = await dialog.evaluate((element) => ({
        overflowY: getComputedStyle(element).overflowY,
        scrollHeight: element.scrollHeight,
        clientHeight: element.clientHeight,
      }));
      expect(modal.overflowY).toBe('auto');
      if (width === 320) expect(modal.scrollHeight).toBeGreaterThan(modal.clientHeight);

      const metrics = await page.evaluate(() => ({
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
      }));
      expect(metrics.scrollWidth, `${width}px overflow`).toBeLessThanOrEqual(metrics.clientWidth + 1);

      await dialog.getByLabel('Event name').fill(`Form Width ${width}`);
      await dialog.getByLabel('Date').fill('2026-12-20');
      await dialog.getByLabel('Start time').fill('18:00');
      const submit = dialog.getByRole('button', { name: 'Create event' });
      await submit.scrollIntoViewIfNeeded();
      await expect(submit).toBeVisible();
      await submit.click();
      await expect(dialog).toHaveCount(0);
      await page.getByRole('button', { name: 'All events' }).click();
    }

    await page.getByRole('button', { name: 'New event' }).click();
    const dialog = page.getByRole('dialog', { name: 'New event' });
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
  });

  test('manages participants, attendance, capacity advisory and persistence', async ({ page, context }) => {
    const db = freshDb();
    for (const [id, name] of [['p1', 'Alex Rivera'], ['p2', 'Maya Chen'], ['p3', 'Jordan Park']] as Array<[string, string]>) {
      addPlayer(db, id, { fullName: name });
    }
    db.events.push({
      id: 'e1', name: 'Club Social', type: 'Club gathering', date: '2026-12-20',
      startTime: '18:00', endTime: '20:00', venueId: null, description: '', capacity: 1,
      registrationOpensAt: null, registrationClosesAt: null,
      status: 'planned', notes: '', linkedTournamentId: null, createdAt: NOW, updatedAt: NOW,
    });
    db.eventParticipants.push({
      id: 'ep3', eventId: 'e1', playerId: 'p3', guestId: null,
      registrationStatus: 'waitlisted', attendanceStatus: 'not-recorded', waitlistPosition: 1,
      offeredAt: null, offerExpiresAt: null, registeredAt: NOW, confirmedAt: null, cancelledAt: null,
      checkedInAt: null, notes: '', createdAt: NOW, updatedAt: NOW,
    });
    await seed(page, db);
    await ensureControlled(page);
    await page.goto('./#/events?event=e1');

    const detail = page.locator('section[aria-label="Event details"]');
    const participants = page.locator('section[aria-label="Event participants"]');
    await expect(participants).toContainText('Waitlisted · 1');

    // Capacity is informational: both additions succeed over capacity.
    for (const name of ['Alex Rivera', 'Maya Chen']) {
      await participants.getByRole('button', { name: 'Register' }).click();
      const addDialog = page.getByRole('dialog', { name: 'Register for event' });
      await addDialog.locator('.list-row', { hasText: name }).getByRole('button', { name: 'Register' }).click();
      await addDialog.getByRole('button', { name: 'Done' }).click();
      await expect(addDialog).toHaveCount(0);
    }
    await expect(participants).toContainText('Confirmed · 1');
    await expect(participants).toContainText('Waitlisted · 2');
    await expect(detail).toContainText('1 of 1 place(s) confirmed');

    // Duplicate prevention: already-added players are not offered again.
    await participants.getByRole('button', { name: 'Register' }).click();
    const duplicateCheck = page.getByRole('dialog', { name: 'Register for event' });
    await expect(duplicateCheck).not.toContainText('Alex Rivera');
    await duplicateCheck.getByRole('button', { name: 'Done' }).click();

    // Attendance update.
    const alex = participants.locator('.list-row', { hasText: 'Alex Rivera' });
    await alex.getByRole('button', { name: 'Attendance' }).click();
    let dialog = page.getByRole('dialog', { name: 'Update Alex Rivera' });
    await dialog.getByRole('radio', { name: 'Checked in' }).check();
    await dialog.getByRole('button', { name: 'Save attendance' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(alex).toContainText('Checked in');

    // Waitlisted records keep their registration state; attendance applies to confirmed entries.
    const waitlisted = participants.locator('.list-row', { hasText: 'Jordan Park' });
    await expect(waitlisted).toContainText('Waitlisted');
    await expect(waitlisted.getByRole('button', { name: 'Attendance' })).toHaveCount(0);

    // Removal needs confirmation and keeps the club player.
    const maya = participants.locator('.list-row', { hasText: 'Maya Chen' });
    await maya.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('dialog', { name: 'Cancel this registration?' }).getByRole('button', { name: 'Keep registration' }).click();
    await expect(maya).toBeVisible();
    await maya.getByRole('button', { name: 'Cancel' }).click();
    await page
      .getByRole('dialog', { name: 'Cancel this registration?' })
      .getByRole('button', { name: 'Cancel registration' })
      .click();
    await expect(participants.locator('.list-row', { hasText: 'Maya Chen' })).toContainText('Cancelled');
    const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), CLUB_DB_KEY);
    expect(stored.players.some((player: { fullName: string }) => player.fullName === 'Maya Chen')).toBe(true);

    // Persistence and offline reload.
    await page.reload();
    await expect(participants).toContainText('Alex Rivera');
    await context.setOffline(true);
    try {
      await page.reload();
      await expect(page.locator('main h1')).toHaveText('Events');
      await expect(participants).toContainText('Alex Rivera');
    } finally {
      await context.setOffline(false);
    }

    // Mobile usability of the attendance dialog.
    await page.setViewportSize({ width: 320, height: 740 });
    await participants.locator('.list-row', { hasText: 'Alex Rivera' }).getByRole('button', { name: 'Attendance' }).click();
    const narrow = page.getByRole('dialog', { name: 'Update Alex Rivera' });
    await expect(narrow).toBeVisible();
    const metrics = await page.evaluate(() => ({
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
    }));
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
    await page.keyboard.press('Escape');
    await expect(narrow).toHaveCount(0);
  });

  test('completes and cancels events while preserving history', async ({ page, context }) => {
    const db = freshDb();
    addPlayer(db, 'p1', { fullName: 'Alex Rivera' });
    db.tournaments.push({
      id: 't1', name: 'Winter Cup', date: '2026-12-20', startTime: '09:00', venueId: null,
      courtIds: [], format: 'doubles', tournamentFormat: 'round-robin', entryMode: 'fixed-doubles',
      scoringSnapshot: { mode: 'side-out', targetScore: 11, winByTwo: true, bestOf: 3 },
      seedingConfig: {}, qualificationRules: {}, status: 'draft',
      rosterLockedAt: null, notes: '', createdAt: NOW, updatedAt: NOW,
    });
    db.events.push(
      {
        id: 'e1', name: 'Club Social', type: 'Club gathering', date: '2026-12-20',
        startTime: '18:00', endTime: '20:00', venueId: null, description: '', capacity: null,
        registrationOpensAt: null, registrationClosesAt: null,
        status: 'planned', notes: '', linkedTournamentId: 't1', createdAt: NOW, updatedAt: NOW,
      },
      {
        id: 'e2', name: 'Practice Night', type: 'Practice', date: '2026-12-21',
        startTime: '18:00', endTime: null, venueId: null, description: '', capacity: null,
        registrationOpensAt: null, registrationClosesAt: null,
        status: 'planned', notes: '', linkedTournamentId: null, createdAt: NOW, updatedAt: NOW,
      },
    );
    db.eventParticipants.push({
      id: 'ep1', eventId: 'e1', playerId: 'p1', guestId: null,
      registrationStatus: 'confirmed', attendanceStatus: 'checked-in', waitlistPosition: null,
      offeredAt: null, offerExpiresAt: null, registeredAt: NOW, confirmedAt: NOW, cancelledAt: null,
      checkedInAt: NOW, notes: '', createdAt: NOW, updatedAt: NOW,
    });
    await seed(page, db);
    await ensureControlled(page);
    await page.goto('./#/events?event=e1');

    const detail = page.locator('section[aria-label="Event details"]');
    const participants = page.locator('section[aria-label="Event participants"]');
    await expect(detail).toContainText('Winter Cup');

    await detail.getByRole('button', { name: 'Start event' }).click();
    await page.getByRole('dialog', { name: 'Start this event?' }).getByRole('button', { name: 'Start event' }).click();
    await expect(detail).toContainText('Active');

    await detail.getByRole('button', { name: 'Complete event' }).click();
    await page
      .getByRole('dialog', { name: 'Complete this event?' })
      .getByRole('button', { name: 'Complete event' })
      .click();
    await expect(detail).toContainText('Completed');
    await expect(detail).toContainText('read-only');
    await expect(detail).toContainText('Winter Cup');
    await expect(participants).toContainText('Alex Rivera');
    await expect(participants.getByRole('button', { name: 'Register' })).toBeDisabled();
    await expect(detail.getByRole('button', { name: 'Edit event' })).toHaveCount(0);

    // History remains findable and shows attendance + tournament summaries.
    await page.getByRole('button', { name: 'All events' }).click();
    await page.getByLabel('Status').selectOption('completed');
    const completedRow = page.getByRole('button', { name: 'Open event Club Social' });
    await expect(completedRow).toContainText('Winter Cup');
    await expect(completedRow).toContainText('1 participant · 1 confirmed');

    // Cancellation preserves the record and locks it.
    await page.getByLabel('Status').selectOption('all');
    await page.getByRole('button', { name: 'Open event Practice Night' }).click();
    await detail.getByRole('button', { name: 'Cancel event' }).click();
    await page
      .getByRole('dialog', { name: 'Cancel this event?' })
      .getByRole('button', { name: 'Cancel event' })
      .click();
    await expect(detail).toContainText('Cancelled');
    await expect(detail).toContainText('read-only');

    await page.reload();
    await expect(detail).toContainText('Cancelled');
    await context.setOffline(true);
    try {
      await page.reload();
      await expect(page.locator('main h1')).toHaveText('Events');
      await expect(detail).toContainText('Cancelled');
    } finally {
      await context.setOffline(false);
    }
  });

  test('event dialogs stay usable at 320–430px', async ({ page }) => {
    const db = freshDb();
    addPlayer(db, 'p1', { fullName: 'Alex Rivera' });
    addPlayer(db, 'p2', { fullName: 'Maya Chen' });
    db.events.push({
      id: 'e1', name: 'Dialog Event', type: 'Practice', date: '2026-12-20',
      startTime: '18:00', endTime: null, venueId: null, description: '', capacity: null,
      registrationOpensAt: null, registrationClosesAt: null,
      status: 'planned', notes: '', linkedTournamentId: null, createdAt: NOW, updatedAt: NOW,
    });
    db.eventParticipants.push({
      id: 'ep1', eventId: 'e1', playerId: 'p1', guestId: null,
      registrationStatus: 'confirmed', attendanceStatus: 'not-recorded', waitlistPosition: null,
      offeredAt: null, offerExpiresAt: null, registeredAt: NOW, confirmedAt: NOW, cancelledAt: null,
      checkedInAt: null, notes: '', createdAt: NOW, updatedAt: NOW,
    });
    await seed(page, db);
    await page.goto('./#/events?event=e1');

    const detail = page.locator('section[aria-label="Event details"]');
    const participants = page.locator('section[aria-label="Event participants"]');

    for (const width of [320, 360, 390, 430]) {
      await page.setViewportSize({ width, height: 740 });

      // Lifecycle confirmation
      await detail.getByRole('button', { name: 'Start event' }).click();
      let dialog = page.getByRole('dialog', { name: 'Start this event?' });
      await expect(dialog).toBeVisible();
      const describedBy = await dialog.getAttribute('aria-describedby');
      expect(describedBy).toBeTruthy();
      await expect(page.locator(`[id="${describedBy}"]`)).toHaveCount(1);
      await expect(dialog.getByRole('button', { name: 'Start event' })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);

      // Attendance update
      await participants.locator('.list-row', { hasText: 'Alex Rivera' }).getByRole('button', { name: 'Attendance' }).click();
      dialog = page.getByRole('dialog', { name: 'Update Alex Rivera' });
      await expect(dialog.getByRole('button', { name: 'Save attendance' })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);

      // Add participant
      await participants.getByRole('button', { name: 'Register' }).click();
      dialog = page.getByRole('dialog', { name: 'Register for event' });
      await expect(dialog.getByRole('button', { name: 'Done' })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);

      // Remove confirmation
      await participants.locator('.list-row', { hasText: 'Alex Rivera' }).getByRole('button', { name: 'Cancel' }).click();
      dialog = page.getByRole('dialog', { name: 'Cancel this registration?' });
      await expect(dialog).toBeVisible();
      const removeDescribed = await dialog.getAttribute('aria-describedby');
      expect(removeDescribed).toBeTruthy();
      await expect(dialog.getByRole('button', { name: 'Cancel registration' })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);

      const metrics = await page.evaluate(() => ({
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
      }));
      expect(metrics.scrollWidth, `${width}px overflow`).toBeLessThanOrEqual(metrics.clientWidth + 1);
    }
  });

  test('renders list and detail at every required width', async ({ page }) => {
    const db = clubWithVenue();
    db.events.push({
      id: 'e1',
      name: 'Responsive Event',
      type: 'Practice',
      date: '2026-12-20',
      startTime: '09:00',
      endTime: '11:00',
      venueId: 'v1',
      description: 'A description long enough to wrap on a narrow phone without forcing horizontal scrolling anywhere.',
      capacity: 8,
      registrationOpensAt: null,
      registrationClosesAt: null,
      status: 'planned',
      notes: 'Notes',
      linkedTournamentId: null,
      createdAt: NOW,
      updatedAt: NOW,
    });
    await seed(page, db);

    for (const width of [320, 360, 390, 430, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: width <= 430 ? 780 : 900 });
      await page.goto('./#/events?event=e1');
      await expect(detail(page)).toContainText('Responsive Event');
      const metrics = await page.evaluate(() => ({
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
        bodyScrollWidth: document.body.scrollWidth,
      }));
      expect(metrics.scrollWidth, `${width}px document overflow`).toBeLessThanOrEqual(metrics.clientWidth + 1);
      expect(metrics.bodyScrollWidth, `${width}px body overflow`).toBeLessThanOrEqual(metrics.clientWidth + 1);
    }

    await page.setViewportSize({ width: 320, height: 780 });
    await page.goto('./#/events');
    await expect(page.getByRole('button', { name: 'Open event Responsive Event' })).toBeVisible();
  });
});
