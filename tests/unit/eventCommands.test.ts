import { beforeEach, describe, expect, it } from 'vitest';
import {
  addEventParticipant,
  createEvent,
  removeEventParticipant,
  setEventParticipantStatus,
  setEventStatus,
  updateEvent,
  type EventInput,
} from '../../src/domain/commands/events';
import type { CommandContext, CommandResult } from '../../src/domain/commands/result';
import { deriveEventDetail, deriveEventList } from '../../src/domain/projections/eventBoard';
import type { ClubDatabase, EventParticipantStatus } from '../../src/domain/types';import { validateClubDatabase } from '../../src/domain/validation';
import { addMatch, addMatchApplication, addPlayer, freshDb } from './helpers/playerFixtures';
import { applyClubBackup, createClubBackup, validateClubBackup } from '../../src/storage/clubDb';
import { createMemoryLocalStorage } from './helpers/memoryLocalStorage';

const NOW = '2026-12-18T10:00:00.000Z';
let counter: number;

beforeEach(() => {
  counter = 0;
});

function ctx(): CommandContext {
  return { now: NOW, createId: () => `id-${++counter}` };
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
    scoringSnapshot: null,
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
    notes: 'Bring water',
    linkedTournamentId: 't1',
    ...overrides,
  };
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
      { capacity: 0 },
      { capacity: 1.5 },
      { venueId: 'missing' },
      { linkedTournamentId: 'missing' },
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
    const event = updated.db.events[0];
    expect(event).toMatchObject({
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
});

describe('event board projection (M8.1)', () => {
  it('lists events with venue, tournament, participant counts and upcoming state', () => {
    const created = ok(
      createEvent(baseDb(), input({ date: '2099-01-01', startTime: '09:00' }), ctx()),
    );
    const db = created.db;
    db.eventParticipants.push(
      {
        id: 'ep1', eventId: created.value, playerId: 'p1', status: 'registered',
        registeredAt: NOW, checkedInAt: null, createdAt: NOW, updatedAt: NOW,
      },
      {
        id: 'ep2', eventId: created.value, playerId: 'p2', status: 'checked-in',
        registeredAt: NOW, checkedInAt: NOW, createdAt: NOW, updatedAt: NOW,
      },
    );
    const rows = deriveEventList(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      venueName: 'Riverside',
      linkedTournamentName: 'Winter Cup',
      participantCount: 2,
      upcoming: true,
    });
    expect(rows[0].participantCounts).toMatchObject({ registered: 1, 'checked-in': 1 });
  });

  it('returns detail for a known event and null otherwise', () => {
    const created = ok(createEvent(baseDb(), input({ capacity: 1 }), ctx()));
    const db = created.db;
    db.eventParticipants.push({
      id: 'ep1', eventId: created.value, playerId: 'p1', status: 'registered',
      registeredAt: NOW, checkedInAt: null, createdAt: NOW, updatedAt: NOW,
    });
    addMatch(db, { id: 'm1', sideA: ['p1'], sideB: ['p2'], eligible: false });
    db.matches[0] = { ...db.matches[0], eventId: created.value, category: 'event' };

    const detail = deriveEventDetail(db, created.value)!;
    expect(detail.venueName).toBe('Riverside');
    expect(detail.linkedTournamentName).toBe('Winter Cup');
    expect(detail.participants.map((row) => row.playerName)).toEqual(['Alex Rivera']);
    expect(detail.matches.map((match) => match.id)).toEqual(['m1']);
    expect(detail.capacityNote).toMatch(/1 of 1 registered/);
    expect(detail.capacityNote).toMatch(/§18\.4/);
    expect(deriveEventDetail(db, 'missing')).toBeNull();
  });

  it('shows an over-capacity advisory without changing participants or capacity', () => {
    const created = ok(createEvent(baseDb(), input({ capacity: 1 }), ctx()));
    const db = created.db;
    db.eventParticipants.push(
      {
        id: 'ep1', eventId: created.value, playerId: 'p1', status: 'registered',
        registeredAt: NOW, checkedInAt: null, createdAt: NOW, updatedAt: NOW,
      },
      {
        id: 'ep2', eventId: created.value, playerId: 'p2', status: 'checked-in',
        registeredAt: NOW, checkedInAt: NOW, createdAt: NOW, updatedAt: NOW,
      },
    );
    const before = JSON.stringify(db);
    const detail = deriveEventDetail(db, created.value)!;
    expect(detail.capacityNote).toMatch(/over capacity by 1/);
    expect(detail.capacityNote).toMatch(/informational only/);
    expect(detail.participantCounts).toMatchObject({ registered: 1, 'checked-in': 1 });
    expect(detail.capacity).toBe(1);
    expect(JSON.stringify(db)).toBe(before);
  });

  it('never mutates the database', () => {
    const created = ok(createEvent(baseDb(), input(), ctx()));
    const before = JSON.stringify(created.db);
    deriveEventList(created.db);
    deriveEventDetail(created.db, created.value);
    expect(JSON.stringify(created.db)).toBe(before);
  });
});

describe('event participant commands (M8.2)', () => {
  function eventWithParticipant(status: EventParticipantStatus = 'registered') {
    const created = ok(createEvent(baseDb(), input(), ctx()));
    const added = ok(addEventParticipant(created.db, { eventId: created.value, playerId: 'p1' }, ctx()));
    const db: ClubDatabase = {
      ...added.db,
      eventParticipants: added.db.eventParticipants.map((participant) =>
        participant.id === added.value ? { ...participant, status } : participant,
      ),
    };
    return { db, eventId: created.value, participantId: added.value };
  }

  it('registers an existing active player with audit refs', () => {
    const created = ok(createEvent(baseDb(), input(), ctx()));
    const added = ok(addEventParticipant(created.db, { eventId: created.value, playerId: 'p1' }, ctx()));
    expect(added.db.eventParticipants[0]).toMatchObject({
      id: added.value,
      eventId: created.value,
      playerId: 'p1',
      status: 'registered',
      registeredAt: NOW,
      checkedInAt: null,
    });
    expect(added.db.activityLog.at(-1)).toMatchObject({
      action: 'event.participant.add',
      entityType: 'event-participant',
      entityId: added.value,
      beforeRef: null,
      afterRef: 'registered',
    });
    expect(validateClubDatabase(added.db)).toEqual([]);
  });

  it('rejects duplicates, unknown references, inactive players and closed events', () => {
    const created = ok(createEvent(baseDb(), input(), ctx()));
    const added = ok(addEventParticipant(created.db, { eventId: created.value, playerId: 'p1' }, ctx()));
    expect(addEventParticipant(added.db, { eventId: created.value, playerId: 'p1' }, ctx()).ok).toBe(false);
    expect(addEventParticipant(added.db, { eventId: 'missing', playerId: 'p1' }, ctx()).ok).toBe(false);
    expect(addEventParticipant(added.db, { eventId: created.value, playerId: 'missing' }, ctx()).ok).toBe(false);

    const inactive = baseDb();
    inactive.players[0].status = 'inactive';
    expect(addEventParticipant(inactive, { eventId: created.value, playerId: 'p1' }, ctx()).ok).toBe(false);

    const closed = created.db;
    closed.events[0] = { ...closed.events[0], status: 'completed' };
    expect(addEventParticipant(closed, { eventId: created.value, playerId: 'p1' }, ctx()).ok).toBe(false);
  });

  it('removes a participant without removing the club player', () => {
    const { db, participantId } = eventWithParticipant('checked-in');
    const removed = ok(removeEventParticipant(db, { participantId }, ctx()));
    expect(removed.db.eventParticipants).toEqual([]);
    expect(removed.db.players.map((player) => player.id)).toContain('p1');
    expect(removed.db.activityLog.at(-1)).toMatchObject({
      action: 'event.participant.remove',
      beforeRef: 'checked-in',
      afterRef: null,
    });
    expect(validateClubDatabase(removed.db)).toEqual([]);
    expect(removeEventParticipant(removed.db, { participantId }, ctx()).ok).toBe(false);
  });

  it('supports every allowed transition and rejects every other pair', () => {
    const statuses: EventParticipantStatus[] = ['registered', 'checked-in', 'late', 'withdrawn', 'no-show', 'waitlisted'];
    for (const from of statuses) {
      for (const to of statuses) {
        const { db, participantId } = eventWithParticipant(from);
        const outcome = setEventParticipantStatus(db, { participantId, status: to }, ctx());
        if (from === to) {
          expect(outcome.ok, `${from} -> ${to} no-op`).toBe(true);
          if (outcome.ok) expect(outcome.db).toBe(db);
          continue;
        }
        const allowed =
          (from === 'registered' && ['checked-in', 'late', 'withdrawn', 'no-show'].includes(to)) ||
          (from === 'checked-in' && ['registered', 'late', 'withdrawn', 'no-show'].includes(to)) ||
          (from === 'late' && ['registered', 'checked-in', 'withdrawn', 'no-show'].includes(to)) ||
          ((from === 'withdrawn' || from === 'no-show') && to === 'registered');
        expect(outcome.ok, `${from} -> ${to}`).toBe(allowed);
        if (outcome.ok) {
          expect(outcome.db.eventParticipants[0].status).toBe(to);
          expect(outcome.db.activityLog.at(-1)).toMatchObject({ beforeRef: from, afterRef: to });
          expect(validateClubDatabase(outcome.db)).toEqual([]);
        }
      }
    }
  });

  it('records check-in timestamps without erasing them on later results', () => {
    const { db, participantId } = eventWithParticipant('registered');
    let next = ok(setEventParticipantStatus(db, { participantId, status: 'checked-in' }, ctx())).db;
    expect(next.eventParticipants[0].checkedInAt).toBe(NOW);

    next = ok(setEventParticipantStatus(next, { participantId, status: 'late' }, ctx())).db;
    expect(next.eventParticipants[0].checkedInAt).toBe(NOW);

    next = ok(setEventParticipantStatus(next, { participantId, status: 'withdrawn', reason: 'Left early' }, ctx())).db;
    expect(next.eventParticipants[0].checkedInAt).toBe(NOW);
    expect(next.activityLog.at(-1)?.summary).toContain('Left early');

    next = ok(setEventParticipantStatus(next, { participantId, status: 'registered' }, ctx())).db;
    expect(next.eventParticipants[0].checkedInAt).toBeNull();
  });

  it('preserves waitlisted records and offers no waitlist operations', () => {
    const { db, eventId, participantId } = eventWithParticipant('waitlisted');
    const detail = deriveEventDetail(db, eventId)!;
    expect(detail.participantCounts.waitlisted).toBe(1);
    expect(detail.participants[0].participant.status).toBe('waitlisted');

    expect(setEventParticipantStatus(db, { participantId, status: 'registered' }, ctx()).ok).toBe(false);
    expect(setEventParticipantStatus(db, { participantId, status: 'checked-in' }, ctx()).ok).toBe(false);
    // Duplicate registration is still rejected while the record exists.
    expect(addEventParticipant(db, { eventId, playerId: 'p1' }, ctx()).ok).toBe(false);
  });

  it('allows capacity overflow because §18.4 is unresolved', () => {
    const created = ok(createEvent(baseDb(), input({ capacity: 1 }), ctx()));
    const first = ok(addEventParticipant(created.db, { eventId: created.value, playerId: 'p1' }, ctx()));
    const second = ok(addEventParticipant(first.db, { eventId: created.value, playerId: 'p2' }, ctx()));
    expect(second.db.eventParticipants).toHaveLength(2);
    expect(deriveEventDetail(second.db, created.value)!.capacityNote).toMatch(/over capacity by 1/);
  });

  it('leaves the database unchanged after rejected participant commands', () => {
    const { db, participantId } = eventWithParticipant('waitlisted');
    const before = JSON.stringify(db);
    expect(setEventParticipantStatus(db, { participantId, status: 'checked-in' }, ctx()).ok).toBe(false);
    expect(addEventParticipant(db, { eventId: 'missing', playerId: 'p1' }, ctx()).ok).toBe(false);
    expect(removeEventParticipant(db, { participantId: 'missing' }, ctx()).ok).toBe(false);
    expect(JSON.stringify(db)).toBe(before);
  });
});

describe('event lifecycle (M8.3)', () => {
  function activeEvent() {
    const created = ok(createEvent(baseDb(), input(), ctx()));
    const added = ok(addEventParticipant(created.db, { eventId: created.value, playerId: 'p1' }, ctx()));
    const active = ok(setEventStatus(added.db, { eventId: created.value, status: 'active' }, ctx()));
    return { db: active.db, eventId: created.value, participantId: added.value };
  }

  it('starts and completes an event while preserving identity and history', () => {
    const { db, eventId } = activeEvent();
    const completed = ok(setEventStatus(db, { eventId, status: 'completed' }, ctx()));
    const event = completed.db.events[0];
    expect(event).toMatchObject({ id: eventId, status: 'completed', createdAt: NOW, linkedTournamentId: 't1' });
    expect(completed.db.activityLog.at(-1)?.action).toBe('event.complete');
    expect(deriveEventDetail(completed.db, eventId)?.linkedTournamentName).toBe('Winter Cup');
    expect(completed.db.eventParticipants).toHaveLength(1);
    expect(validateClubDatabase(completed.db)).toEqual([]);
  });

  it('cancels a planned or active event and keeps its records', () => {
    const created = ok(createEvent(baseDb(), input(), ctx()));
    const added = ok(addEventParticipant(created.db, { eventId: created.value, playerId: 'p1' }, ctx()));
    const cancelled = ok(setEventStatus(added.db, { eventId: created.value, status: 'cancelled' }, ctx()));
    expect(cancelled.db.events[0].status).toBe('cancelled');
    expect(cancelled.db.eventParticipants).toHaveLength(1);
    expect(cancelled.db.activityLog.at(-1)?.action).toBe('event.cancel');

    const { db, eventId } = activeEvent();
    expect(ok(setEventStatus(db, { eventId, status: 'cancelled' }, ctx())).db.events[0].status).toBe('cancelled');
  });

  it('rejects invalid lifecycle transitions without changing the database', () => {
    const created = ok(createEvent(baseDb(), input(), ctx()));
    const before = JSON.stringify(created.db);
    // A planned event cannot complete directly, and terminal states cannot move.
    expect(setEventStatus(created.db, { eventId: created.value, status: 'completed' }, ctx()).ok).toBe(false);
    const active = ok(setEventStatus(created.db, { eventId: created.value, status: 'active' }, ctx()));
    expect(setEventStatus(active.db, { eventId: created.value, status: 'planned' }, ctx()).ok).toBe(false);
    const completed = ok(setEventStatus(active.db, { eventId: created.value, status: 'completed' }, ctx()));
    expect(setEventStatus(completed.db, { eventId: created.value, status: 'active' }, ctx()).ok).toBe(false);
    expect(setEventStatus(completed.db, { eventId: created.value, status: 'cancelled' }, ctx()).ok).toBe(false);
    expect(JSON.stringify(created.db)).toBe(before);
  });

  it('treats a repeated status as a no-op and rejects unknown events', () => {
    const created = ok(createEvent(baseDb(), input(), ctx()));
    const result = ok(setEventStatus(created.db, { eventId: created.value, status: 'planned' }, ctx()));
    expect(result.db).toBe(created.db);
    expect(setEventStatus(created.db, { eventId: 'missing', status: 'active' }, ctx()).ok).toBe(false);
  });

  it('makes completed events read-only for participants', () => {
    const { db, eventId, participantId } = activeEvent();
    const completed = ok(setEventStatus(db, { eventId, status: 'completed' }, ctx()));
    expect(setEventParticipantStatus(completed.db, { participantId, status: 'checked-in' }, ctx()).ok).toBe(false);
    expect(addEventParticipant(completed.db, { eventId, playerId: 'p2' }, ctx()).ok).toBe(false);
    expect(removeEventParticipant(completed.db, { participantId }, ctx()).ok).toBe(false);
    expect(deriveEventDetail(completed.db, eventId)?.participants).toHaveLength(1);
  });
});

describe('event hardening (M8.4)', () => {
  it('editing an event preserves participants, attendance and the linked tournament', () => {
    const created = ok(createEvent(baseDb(), input(), ctx()));
    const added = ok(addEventParticipant(created.db, { eventId: created.value, playerId: 'p1' }, ctx()));
    const checked = ok(setEventParticipantStatus(added.db, { participantId: added.value, status: 'checked-in' }, ctx()));
    const updated = ok(
      updateEvent(checked.db, { ...input({ name: 'Renamed Social' }), eventId: created.value }, ctx()),
    );
    expect(updated.db.events[0]).toMatchObject({
      id: created.value,
      name: 'Renamed Social',
      linkedTournamentId: 't1',
      createdAt: NOW,
    });
    expect(updated.db.eventParticipants).toEqual(checked.db.eventParticipants);
  });

  it('lifecycle changes never touch matches or ratings', () => {
    const created = ok(createEvent(baseDb(), input(), ctx()));
    addMatch(created.db, { id: 'm1', sideA: ['p1'], sideB: ['p2'], eligible: true });
    addMatchApplication(created.db, 'm1', 'p1');
    const before = {
      matches: JSON.stringify(created.db.matches),
      ledger: JSON.stringify(created.db.ratingApplications),
      ratings: JSON.stringify(created.db.players.map((player) => player.rating)),
    };

    const active = ok(setEventStatus(created.db, { eventId: created.value, status: 'active' }, ctx()));
    const completed = ok(setEventStatus(active.db, { eventId: created.value, status: 'completed' }, ctx()));
    expect(JSON.stringify(completed.db.matches)).toBe(before.matches);
    expect(JSON.stringify(completed.db.ratingApplications)).toBe(before.ledger);
    expect(JSON.stringify(completed.db.players.map((player) => player.rating))).toBe(before.ratings);
  });

  it('round-trips an event and its participants through backup and restore', () => {
    const created = ok(createEvent(baseDb(), input(), ctx()));
    const added = ok(addEventParticipant(created.db, { eventId: created.value, playerId: 'p1' }, ctx()));
    const backup = createClubBackup(added.db, '2026-12-18T12:00:00.000Z');
    const check = validateClubBackup(JSON.stringify(backup));
    expect(check.ok).toBe(true);
    if (!check.ok) return;

    const applied = applyClubBackup(check.backup, createMemoryLocalStorage());
    expect(applied.ok).toBe(true);
    expect(applied.db!.events[0]).toMatchObject({ id: created.value, name: 'Club Night', linkedTournamentId: 't1' });
    expect(applied.db!.eventParticipants[0]).toMatchObject({
      eventId: created.value,
      playerId: 'p1',
      status: 'registered',
    });
  });
});
