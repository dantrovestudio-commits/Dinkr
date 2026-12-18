import { expect, test, type Page } from '@playwright/test';
import type { ClubDatabase } from '../../src/domain/types';
import { freshDb } from '../unit/helpers/playerFixtures';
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
    await expect(detail(page)).toContainText('informational only');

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
