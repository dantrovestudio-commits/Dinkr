import { beforeEach, describe, expect, it } from 'vitest';
import {
  acceptEventOffer,
  cancelEventRegistration,
  confirmWaitlistedParticipant,
  createEvent,
  declineEventOffer,
  processEventWaitlist,
  registerEventParticipant,
  setEventAttendance,
  setEventStatus,
  updateEvent,
  type EventInput,
} from '../../src/domain/commands/events';
import type { CommandContext, CommandResult } from '../../src/domain/commands/result';
import { deriveEventDetail, deriveEventList } from '../../src/domain/projections/eventBoard';
import type { ClubDatabase } from '../../src/domain/types';
import { validateClubDatabase } from '../../src/domain/validation';
import { addPlayer, freshDb } from './helpers/playerFixtures';
import { applyClubBackup, createClubBackup, validateClubBackup } from '../../src/storage/clubDb';
import { createMemoryLocalStorage } from './helpers/memoryLocalStorage';

const NOW = '2026-12-18T10:00:00.000Z';
const TWO_HOURS_LATER = '2026-12-18T12:00:00.000Z';
const AFTER_OFFER_EXPIRY = '2026-12-18T12:00:01.000Z';
let counter: number;

beforeEach(() => {
  counter = 0;
});

function ctx(now: string = NOW): CommandContext {
  return { now, createId: () => `id-${++counter}` };
}

function ok<T>(result: CommandResult<T>): Extract<CommandResult<T>, { ok: true }> {
  expect(result.ok, result.ok ? '' : result.issues.map((i) => `${i.path}: ${i.message}`).join('; ')).toBe(true);
  if (!result.ok) throw new Error(result.issues.map((i) => `${i.path}: ${i.message}`).join('; '));
  return result;
}

function baseDb(): ClubDatabase {
  const db = freshDb();
  addPlayer(db, 'p1', { fullName: 'Alex Rivera' });
  addPlayer(db, 'p2', { fullName: 'Maya Chen' });
  addPlayer(db, 'p3', { fullName: 'Sam Ortiz' });
  db.venues.push({ id: 'v1', name: 'Riverside', address: '', notes: '', active: true, createdAt: NOW, updatedAt: NOW });
  db.settings.venueIds = ['v1'];
  db.tournaments.push({
    id: 't1',
    name: 'Winter Cup',
    date: '2026-12-20',
    startTime: '09:00',
    venueId: 'v1',
    courtIds: [],
    format: 'doubles',
    tournamentFormat: 'round-robin',
    entryMode: 'fixed-doubles',
    scoringSnapshot: { mode: 'side-out', targetScore: 11, winByTwo: true, bestOf: 3 },
    seedingConfig: {},
    qualificationRules: {},
    status: 'draft',
    rosterLockedAt: null,
    notes: '',
    createdAt: NOW,
    updatedAt: NOW,
  });
  return db;
}

function input(overrides: Partial<EventInput> = {}): EventInput {
  return {
    name: 'Club Night',
    type: 'Club gathering',
    date: '2026-12-20',
    startTime: '18:00',
    endTime: '20:00',
    venueId: 'v1',
    description: 'Monthly club gathering',
    capacity: 16,
    registrationOpensAt: null,
    registrationClosesAt: null,
    notes: 'Bring water',
    linkedTournamentId: 't1',
    ...overrides,
  };
}

function createdEvent(overrides: Partial<EventInput> = {}) {
  const created = ok(createEvent(baseDb(), input(overrides), ctx()));
  return { db: created.db, eventId: created.value };
}

function register(db: ClubDatabase, eventId: string, playerId: string, now: string = NOW) {
  return ok(registerEventParticipant(db, { eventId, playerId }, ctx(now)));
}

function participant(db: ClubDatabase, eventId: string, playerId: string) {
  return db.eventParticipants.find((row) => row.eventId === eventId && row.playerId === playerId)!;
}

describe('event commands (M8.1)', () => {
  it('creates a planned event with an audit entry', () => {
    const result = ok(createEvent(baseDb(), input(), ctx()));
    expect(result.db.events[0]).toMatchObject({
      id: result.value,
      name: 'Club Night',
      type: 'Club gathering',
      status: 'planned',
      venueId: 'v1',
      linkedTournamentId: 't1',
      capacity: 16,
      registrationOpensAt: null,
      registrationClosesAt: null,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(result.db.activityLog.at(-1)).toMatchObject({
      action: 'event.create',
      entityType: 'event',
      entityId: result.value,
      timestamp: NOW,
    });
    expect(validateClubDatabase(result.db)).toEqual([]);
  });

  it('creates a minimal event without optional references', () => {
    const result = ok(
      createEvent(
        baseDb(),
        input({ type: '', endTime: null, venueId: null, capacity: null, linkedTournamentId: null, description: '', notes: '' }),
        ctx(),
      ),
    );
    expect(result.db.events[0]).toMatchObject({
      type: '',
      endTime: null,
      venueId: null,
      capacity: null,
      linkedTournamentId: null,
      status: 'planned',
    });
  });

  it('rejects invalid fields and references without changing the database', () => {
    const db = baseDb();
    const before = JSON.stringify(db);
    for (const overrides of [
      { name: '   ' },
      { date: '2026-02-30' },
      { startTime: '25:00' },
      { endTime: '9:00' },
      { capacity: -1 },
      { capacity: 1.5 },
      { venueId: 'missing' },
      { linkedTournamentId: 'missing' },
      { registrationOpensAt: 'not-a-date' },
      { registrationOpensAt: '2026-12-20T10:00:00.000Z', registrationClosesAt: '2026-12-19T10:00:00.000Z' },
    ]) {
      expect(createEvent(db, input(overrides), ctx()).ok, JSON.stringify(overrides)).toBe(false);
    }
    expect(JSON.stringify(db)).toBe(before);
  });

  it('edits an event while preserving its ID, status and creation time', () => {
    const created = ok(createEvent(baseDb(), input(), ctx()));
    const updated = ok(
      updateEvent(
        created.db,
        { ...input({ name: 'Renamed Night', capacity: 24, venueId: null }), eventId: created.value },
        ctx(),
      ),
    );
    expect(updated.db.events[0]).toMatchObject({
      id: created.value,
      name: 'Renamed Night',
      capacity: 24,
      venueId: null,
      status: 'planned',
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(updated.db.activityLog.at(-1)?.action).toBe('event.update');
    expect(validateClubDatabase(updated.db)).toEqual([]);
  });

  it('treats an identical edit as a no-op', () => {
    const created = ok(createEvent(baseDb(), input(), ctx()));
    const result = ok(updateEvent(created.db, { ...input(), eventId: created.value }, ctx()));
    expect(result.db).toBe(created.db);
  });

  it('rejects an end time that is not later than the start time', () => {
    const db = baseDb();
    const before = JSON.stringify(db);
    for (const endTime of ['17:59', '18:00']) {
      const outcome = createEvent(db, input({ startTime: '18:00', endTime }), ctx());
      expect(outcome.ok, endTime).toBe(false);
      if (outcome.ok) continue;
      expect(outcome.issues.some((issue) => issue.path === 'endTime' && /later than the start/.test(issue.message))).toBe(true);
    }
    expect(JSON.stringify(db)).toBe(before);
    expect(createEvent(db, input({ startTime: '18:00', endTime: '18:01' }), ctx()).ok).toBe(true);
  });

  it('rejects an invalid schedule on edit without changing the database', () => {
    const created = ok(createEvent(baseDb(), input(), ctx()));
    const before = JSON.stringify(created.db);
    const outcome = updateEvent(created.db, { ...input({ endTime: '17:00' }), eventId: created.value }, ctx());
    expect(outcome.ok).toBe(false);
    expect(JSON.stringify(created.db)).toBe(before);
  });

  it('rejects unknown events and edits of completed or cancelled events', () => {
    const created = ok(createEvent(baseDb(), input(), ctx()));
    expect(updateEvent(created.db, { ...input(), eventId: 'missing' }, ctx()).ok).toBe(false);

    for (const status of ['completed', 'cancelled'] as const) {
      const db = created.db;
      db.events[0] = { ...db.events[0], status };
      const outcome = updateEvent(db, { ...input({ name: 'Blocked' }), eventId: created.value }, ctx());
      expect(outcome.ok, status).toBe(false);
    }
  });

  it('leaves the database unchanged when an update is rejected', () => {
    const created = ok(createEvent(baseDb(), input(), ctx()));
    const before = JSON.stringify(created.db);
    expect(updateEvent(created.db, { ...input({ date: 'nope' }), eventId: created.value }, ctx()).ok).toBe(false);
    expect(JSON.stringify(created.db)).toBe(before);
  });

  it('rejects reducing capacity below the confirmed count', () => {
    const { db, eventId } = createdEvent({ capacity: 2 });
    const withPlayers = register(register(db, eventId, 'p1').db, eventId, 'p2').db;
    const outcome = updateEvent(withPlayers, { ...input({ capacity: 1 }), eventId }, ctx());
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.issues.some((issue) => /confirmed/.test(issue.message))).toBe(true);
  });
});

describe('event board projection', () => {
  it('lists events with venue, tournament, registration counts and upcoming state', () => {
    const { db, eventId } = createdEvent({ date: '2099-01-01', startTime: '09:00', capacity: 1 });
    const withP1 = register(db, eventId, 'p1').db;
    const withP2 = register(withP1, eventId, 'p2').db;

    const rows = deriveEventList(withP2);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      venueName: 'Riverside',
      linkedTournamentName: 'Winter Cup',
      participantCount: 2,
      confirmedCount: 1,
      waitlistedCount: 1,
      upcoming: true,
    });
    expect(rows[0].registrationCounts).toMatchObject({ confirmed: 1, waitlisted: 1 });
  });

  it('returns detail for a known event and null otherwise', () => {
    const { db, eventId } = createdEvent({ capacity: 1 });
    const registered = register(db, eventId, 'p1');
    const detail = deriveEventDetail(registered.db, eventId)!;
    expect(detail.venueName).toBe('Riverside');
    expect(detail.linkedTournamentName).toBe('Winter Cup');
    expect(detail.participants.map((row) => row.displayName)).toEqual(['Alex Rivera']);
    expect(detail.capacityNote).toMatch(/1 of 1 place\(s\) confirmed/);
    expect(deriveEventDetail(registered.db, 'missing')).toBeNull();
  });

  it('never mutates the database', () => {
    const { db, eventId } = createdEvent();
    const registered = register(db, eventId, 'p1');
    const before = JSON.stringify(registered.db);
    deriveEventList(registered.db);
    deriveEventDetail(registered.db, eventId);
    expect(JSON.stringify(registered.db)).toBe(before);
  });
});

describe('event registration, waitlist and promotion', () => {
  it('confirms registration while capacity is available and audits it', () => {
    const { db, eventId } = createdEvent({ capacity: 2 });
    const added = register(db, eventId, 'p1');
    const row = participant(added.db, eventId, 'p1');
    expect(row).toMatchObject({
      playerId: 'p1',
      guestId: null,
      registrationStatus: 'confirmed',
      attendanceStatus: 'not-recorded',
      waitlistPosition: null,
      registeredAt: NOW,
      confirmedAt: NOW,
      offeredAt: null,
      offerExpiresAt: null,
    });
    expect(added.db.activityLog.at(-1)).toMatchObject({
      action: 'event.participant.register',
      entityType: 'event-participant',
      beforeRef: null,
      afterRef: 'confirmed',
    });
    expect(validateClubDatabase(added.db)).toEqual([]);
  });

  it('waitlists with a monotonic position once capacity is full', () => {
    const { db, eventId } = createdEvent({ capacity: 1 });
    const first = register(db, eventId, 'p1');
    const second = register(first.db, eventId, 'p2');
    const third = register(second.db, eventId, 'p3');
    expect(participant(third.db, eventId, 'p1').registrationStatus).toBe('confirmed');
    expect(participant(third.db, eventId, 'p2')).toMatchObject({ registrationStatus: 'waitlisted', waitlistPosition: 1 });
    expect(participant(third.db, eventId, 'p3')).toMatchObject({ registrationStatus: 'waitlisted', waitlistPosition: 2 });
    expect(validateClubDatabase(third.db)).toEqual([]);
  });

  it('rejects duplicates, unknown references, inactive players and closed events', () => {
    const { db, eventId } = createdEvent();
    const added = register(db, eventId, 'p1');
    expect(registerEventParticipant(added.db, { eventId, playerId: 'p1' }, ctx()).ok).toBe(false);
    expect(registerEventParticipant(added.db, { eventId: 'missing', playerId: 'p1' }, ctx()).ok).toBe(false);
    expect(registerEventParticipant(added.db, { eventId, playerId: 'missing' }, ctx()).ok).toBe(false);

    const inactive = baseDb();
    inactive.players[0].status = 'inactive';
    expect(registerEventParticipant(inactive, { eventId, playerId: 'p1' }, ctx()).ok).toBe(false);

    const closed = { ...added.db, events: added.db.events.map((event) => ({ ...event, status: 'completed' as const })) };
    expect(registerEventParticipant(closed, { eventId, playerId: 'p2' }, ctx()).ok).toBe(false);
  });

  it('enforces the registration window', () => {
    const { db, eventId } = createdEvent({
      registrationOpensAt: '2026-12-18T11:00:00.000Z',
      registrationClosesAt: '2026-12-18T13:00:00.000Z',
    });
    expect(registerEventParticipant(db, { eventId, playerId: 'p1' }, ctx()).ok).toBe(false);
    expect(registerEventParticipant(db, { eventId, playerId: 'p1' }, ctx(TWO_HOURS_LATER)).ok).toBe(true);
    expect(registerEventParticipant(db, { eventId, playerId: 'p1' }, ctx('2026-12-18T14:00:00.000Z')).ok).toBe(false);
  });

  it('registers guests without creating players or ratings, and enforces player XOR guest', () => {
    const { db, eventId } = createdEvent();
    const added = ok(
      registerEventParticipant(
        db,
        { eventId, guest: { displayName: 'Guest Gia', phone: '555', email: 'gia@example.com' } },
        ctx(),
      ),
    );
    expect(added.db.guests).toHaveLength(1);
    expect(added.db.guests[0]).toMatchObject({ displayName: 'Guest Gia', isGuest: true });
    expect(added.db.players).toHaveLength(3);
    const row = added.db.eventParticipants[0];
    expect(row.playerId).toBeNull();
    expect(row.guestId).toBe(added.db.guests[0].id);
    expect(added.db.guests[0]).not.toHaveProperty('rating');
    expect(validateClubDatabase(added.db)).toEqual([]);

    expect(registerEventParticipant(db, { eventId }, ctx()).ok).toBe(false);
    expect(registerEventParticipant(db, { eventId, playerId: 'p1', guest: { displayName: 'Both' } }, ctx()).ok).toBe(false);
    expect(registerEventParticipant(db, { eventId, guestId: 'missing' }, ctx()).ok).toBe(false);
  });

  it('offers a freed place for two hours, then confirms on acceptance', () => {
    const { db, eventId } = createdEvent({ capacity: 1 });
    const first = register(db, eventId, 'p1');
    const second = register(first.db, eventId, 'p2');

    const cancelled = ok(cancelEventRegistration(second.db, { participantId: participant(second.db, eventId, 'p1').id }, ctx()));
    const offer = participant(cancelled.db, eventId, 'p2');
    expect(offer.registrationStatus).toBe('offered');
    expect(offer.offeredAt).toBe(NOW);
    expect(offer.offerExpiresAt).toBe(TWO_HOURS_LATER);
    expect(cancelled.db.activityLog.some((entry) => entry.action === 'event.offer.create')).toBe(true);
    expect(validateClubDatabase(cancelled.db)).toEqual([]);

    const accepted = ok(acceptEventOffer(cancelled.db, { participantId: offer.id }, ctx()));
    expect(participant(accepted.db, eventId, 'p2')).toMatchObject({
      registrationStatus: 'confirmed',
      waitlistPosition: null,
      confirmedAt: NOW,
      offeredAt: null,
      offerExpiresAt: null,
    });
    expect(validateClubDatabase(accepted.db)).toEqual([]);
  });

  it('declines an offer and passes the place to the next waitlisted participant', () => {
    const { db, eventId } = createdEvent({ capacity: 1 });
    let current = register(db, eventId, 'p1').db;
    current = register(current, eventId, 'p2').db;
    current = register(current, eventId, 'p3').db;
    const cancelled = ok(cancelEventRegistration(current, { participantId: participant(current, eventId, 'p1').id }, ctx()));
    const p2 = participant(cancelled.db, eventId, 'p2');
    expect(p2.registrationStatus).toBe('offered');

    const declined = ok(declineEventOffer(cancelled.db, { participantId: p2.id }, ctx()));
    expect(participant(declined.db, eventId, 'p2').registrationStatus).toBe('waitlisted');
    expect(participant(declined.db, eventId, 'p3').registrationStatus).toBe('offered');
    expect(validateClubDatabase(declined.db)).toEqual([]);
  });

  it('expires an unanswered offer on the next action and offers the next place', () => {
    const { db, eventId } = createdEvent({ capacity: 1 });
    let current = register(db, eventId, 'p1').db;
    current = register(current, eventId, 'p2').db;
    current = register(current, eventId, 'p3').db;
    const cancelled = ok(cancelEventRegistration(current, { participantId: participant(current, eventId, 'p1').id }, ctx()));
    expect(participant(cancelled.db, eventId, 'p2').registrationStatus).toBe('offered');

    const processed = ok(processEventWaitlist(cancelled.db, { eventId }, ctx(AFTER_OFFER_EXPIRY)));
    expect(participant(processed.db, eventId, 'p2').registrationStatus).toBe('waitlisted');
    expect(participant(processed.db, eventId, 'p2').offeredAt).toBeNull();
    expect(participant(processed.db, eventId, 'p3').registrationStatus).toBe('offered');
    expect(processed.db.activityLog.some((entry) => entry.action === 'event.offer.expire')).toBe(true);
    expect(validateClubDatabase(processed.db)).toEqual([]);
  });

  it('processes a capacity increase through the promotion workflow', () => {
    const { db, eventId } = createdEvent({ capacity: 1 });
    const first = register(db, eventId, 'p1');
    const second = register(first.db, eventId, 'p2');
    expect(participant(second.db, eventId, 'p2').registrationStatus).toBe('waitlisted');

    const updated = ok(updateEvent(second.db, { ...input({ capacity: 2 }), eventId }, ctx()));
    expect(participant(updated.db, eventId, 'p2').registrationStatus).toBe('offered');
    expect(validateClubDatabase(updated.db)).toEqual([]);
  });

  it('permits direct confirmation inside the final two hours', () => {
    const { db, eventId } = createdEvent({ capacity: 1 });
    const first = register(db, eventId, 'p1');
    const second = register(first.db, eventId, 'p2');
    // 2026-12-20T17:00 local is less than two hours before the 18:00 start.
    const lateNow = new Date(2026, 11, 20, 17, 0, 0).toISOString();
    const cancelled = ok(
      cancelEventRegistration(second.db, { participantId: participant(second.db, eventId, 'p1').id }, ctx(lateNow)),
    );
    const offer = participant(cancelled.db, eventId, 'p2');
    expect(offer.registrationStatus).toBe('offered');
    const confirmed = ok(confirmWaitlistedParticipant(cancelled.db, { participantId: offer.id }, ctx(lateNow)));
    expect(participant(confirmed.db, eventId, 'p2').registrationStatus).toBe('confirmed');
    expect(validateClubDatabase(confirmed.db)).toEqual([]);
  });

  it('rejects direct confirmation outside the final two hours', () => {
    const { db, eventId } = createdEvent({ capacity: 1 });
    const first = register(db, eventId, 'p1');
    const second = register(first.db, eventId, 'p2');
    const cancelled = ok(cancelEventRegistration(second.db, { participantId: participant(second.db, eventId, 'p1').id }, ctx()));
    const offer = participant(cancelled.db, eventId, 'p2');
    // A pending offer reserves the place, so direct confirmation is only the
    // in-window alternative; outside it the command refuses.
    const outcome = confirmWaitlistedParticipant(cancelled.db, { participantId: offer.id }, ctx());
    expect(outcome.ok).toBe(false);
  });

  it('keeps attendance separate from registration', () => {
    const { db, eventId } = createdEvent({ capacity: 1 });
    const registered = register(db, eventId, 'p1');
    const id = participant(registered.db, eventId, 'p1').id;

    let current = ok(setEventAttendance(registered.db, { participantId: id, attendanceStatus: 'checked-in' }, ctx())).db;
    expect(current.eventParticipants[0]).toMatchObject({ registrationStatus: 'confirmed', attendanceStatus: 'checked-in', checkedInAt: NOW });

    current = ok(setEventAttendance(current, { participantId: id, attendanceStatus: 'late' }, ctx())).db;
    expect(current.eventParticipants[0]).toMatchObject({ registrationStatus: 'confirmed', attendanceStatus: 'late', checkedInAt: NOW });

    current = ok(setEventAttendance(current, { participantId: id, attendanceStatus: 'no-show' }, ctx())).db;
    expect(current.eventParticipants[0]).toMatchObject({ registrationStatus: 'confirmed', attendanceStatus: 'no-show' });

    // Attendance cannot be recorded for a waitlisted registration.
    const waitDb = register(register(db, eventId, 'p1', NOW).db, eventId, 'p2').db;
    const waitId = participant(waitDb, eventId, 'p2').id;
    expect(setEventAttendance(waitDb, { participantId: waitId, attendanceStatus: 'checked-in' }, ctx()).ok).toBe(false);
  });

  it('preserves cancelled history and never reuses waitlist positions', () => {
    const { db, eventId } = createdEvent({ capacity: 1 });
    const first = register(db, eventId, 'p1');
    const second = register(first.db, eventId, 'p2');
    const waitRow = participant(second.db, eventId, 'p2');
    expect(waitRow.waitlistPosition).toBe(1);

    const cancelled = ok(cancelEventRegistration(second.db, { participantId: waitRow.id }, ctx()));
    expect(cancelled.db.eventParticipants).toHaveLength(2);
    expect(participant(cancelled.db, eventId, 'p2')).toMatchObject({
      registrationStatus: 'cancelled',
      waitlistPosition: 1,
    });

    // Re-registering creates a new historical row with the next position.
    const reregistered = register(cancelled.db, eventId, 'p2');
    const rows = reregistered.db.eventParticipants.filter((row) => row.playerId === 'p2');
    expect(rows).toHaveLength(2);
    expect(rows[1].waitlistPosition).toBe(2);
    expect(validateClubDatabase(reregistered.db)).toEqual([]);
  });

  it('leaves the database unchanged after rejected registration commands', () => {
    const { db, eventId } = createdEvent();
    const added = register(db, eventId, 'p1');
    const before = JSON.stringify(added.db);
    expect(registerEventParticipant(added.db, { eventId, playerId: 'p1' }, ctx()).ok).toBe(false);
    expect(registerEventParticipant(added.db, { eventId: 'missing', playerId: 'p1' }, ctx()).ok).toBe(false);
    expect(acceptEventOffer(added.db, { participantId: 'missing' }, ctx()).ok).toBe(false);
    expect(cancelEventRegistration(added.db, { participantId: 'missing' }, ctx()).ok).toBe(false);
    expect(JSON.stringify(added.db)).toBe(before);
  });
});

describe('event lifecycle', () => {
  it('starts and completes an event while preserving identity and history', () => {
    const created = ok(createEvent(baseDb(), input(), ctx()));
    const registered = register(created.db, created.value, 'p1');
    const active = ok(setEventStatus(registered.db, { eventId: created.value, status: 'active' }, ctx()));
    const completed = ok(setEventStatus(active.db, { eventId: created.value, status: 'completed' }, ctx()));
    expect(completed.db.events[0]).toMatchObject({ id: created.value, status: 'completed', createdAt: NOW, linkedTournamentId: 't1' });
    expect(completed.db.activityLog.at(-1)?.action).toBe('event.complete');
    expect(deriveEventDetail(completed.db, created.value)?.linkedTournamentName).toBe('Winter Cup');
    expect(completed.db.eventParticipants).toHaveLength(1);
    expect(validateClubDatabase(completed.db)).toEqual([]);
  });

  it('cancels a planned or active event and keeps its records', () => {
    const { db, eventId } = createdEvent();
    const registered = register(db, eventId, 'p1');
    const cancelled = ok(setEventStatus(registered.db, { eventId, status: 'cancelled' }, ctx()));
    expect(cancelled.db.events[0].status).toBe('cancelled');
    expect(cancelled.db.eventParticipants).toHaveLength(1);
    expect(cancelled.db.activityLog.at(-1)?.action).toBe('event.cancel');
  });

  it('rejects invalid lifecycle transitions without changing the database', () => {
    const { db, eventId } = createdEvent();
    const before = JSON.stringify(db);
    expect(setEventStatus(db, { eventId, status: 'completed' }, ctx()).ok).toBe(false);
    const active = ok(setEventStatus(db, { eventId, status: 'active' }, ctx()));
    expect(setEventStatus(active.db, { eventId, status: 'planned' }, ctx()).ok).toBe(false);
    const completed = ok(setEventStatus(active.db, { eventId, status: 'completed' }, ctx()));
    expect(setEventStatus(completed.db, { eventId, status: 'active' }, ctx()).ok).toBe(false);
    expect(setEventStatus(completed.db, { eventId, status: 'cancelled' }, ctx()).ok).toBe(false);
    expect(JSON.stringify(db)).toBe(before);
  });

  it('treats a repeated status as a no-op and rejects unknown events', () => {
    const { db, eventId } = createdEvent();
    const result = ok(setEventStatus(db, { eventId, status: 'planned' }, ctx()));
    expect(result.db).toBe(db);
    expect(setEventStatus(db, { eventId: 'missing', status: 'active' }, ctx()).ok).toBe(false);
  });

  it('stops new registrations once an event is completed', () => {
    const { db, eventId } = createdEvent();
    const active = ok(setEventStatus(db, { eventId, status: 'active' }, ctx()));
    const completed = ok(setEventStatus(active.db, { eventId, status: 'completed' }, ctx()));
    expect(registerEventParticipant(completed.db, { eventId, playerId: 'p2' }, ctx()).ok).toBe(false);
    expect(cancelEventRegistration(completed.db, { participantId: 'missing' }, ctx()).ok).toBe(false);
  });
});

describe('event hardening', () => {
  it('editing an event preserves participants and the linked tournament', () => {
    const created = ok(createEvent(baseDb(), input(), ctx()));
    const registered = register(created.db, created.value, 'p1');
    const id = participant(registered.db, created.value, 'p1').id;
    const checked = ok(setEventAttendance(registered.db, { participantId: id, attendanceStatus: 'checked-in' }, ctx()));
    const updated = ok(updateEvent(checked.db, { ...input({ name: 'Renamed Social' }), eventId: created.value }, ctx()));
    expect(updated.db.events[0]).toMatchObject({
      id: created.value,
      name: 'Renamed Social',
      linkedTournamentId: 't1',
      createdAt: NOW,
    });
    expect(updated.db.eventParticipants).toEqual(checked.db.eventParticipants);
  });

  it('lifecycle changes never touch matches or ratings', () => {
    const { db, eventId } = createdEvent();
    const before = {
      matches: JSON.stringify(db.matches),
      ledger: JSON.stringify(db.ratingApplications),
      ratings: JSON.stringify(db.players.map((player) => player.rating)),
    };
    const active = ok(setEventStatus(db, { eventId, status: 'active' }, ctx()));
    const completed = ok(setEventStatus(active.db, { eventId, status: 'completed' }, ctx()));
    expect(JSON.stringify(completed.db.matches)).toBe(before.matches);
    expect(JSON.stringify(completed.db.ratingApplications)).toBe(before.ledger);
    expect(JSON.stringify(completed.db.players.map((player) => player.rating))).toBe(before.ratings);
  });

  it('round-trips an event, player and guest through backup and restore', () => {
    const created = ok(createEvent(baseDb(), input(), ctx()));
    const withPlayer = register(created.db, created.value, 'p1');
    const withGuest = ok(
      registerEventParticipant(withPlayer.db, { eventId: created.value, guest: { displayName: 'Guest Gia' } }, ctx()),
    );
    const backup = createClubBackup(withGuest.db, '2026-12-18T12:00:00.000Z');
    const check = validateClubBackup(JSON.stringify(backup));
    expect(check.ok).toBe(true);
    if (!check.ok) return;

    const applied = applyClubBackup(check.backup, createMemoryLocalStorage());
    expect(applied.ok).toBe(true);
    expect(applied.db!.events[0]).toMatchObject({ id: created.value, name: 'Club Night', linkedTournamentId: 't1' });
    expect(applied.db!.eventParticipants).toHaveLength(2);
    expect(applied.db!.eventParticipants.some((row) => row.playerId === 'p1')).toBe(true);
    expect(applied.db!.eventParticipants.some((row) => row.guestId !== null)).toBe(true);
    expect(applied.db!.guests).toHaveLength(1);
  });
});
