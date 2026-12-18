import { beforeEach, describe, expect, it } from 'vitest';
import { createEvent, updateEvent, type EventInput } from '../../src/domain/commands/events';
import type { CommandContext, CommandResult } from '../../src/domain/commands/result';
import { deriveEventDetail, deriveEventList } from '../../src/domain/projections/eventBoard';
import type { ClubDatabase } from '../../src/domain/types';
import { validateClubDatabase } from '../../src/domain/validation';
import { addMatch, addPlayer, freshDb } from './helpers/playerFixtures';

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
