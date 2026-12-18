import { beforeEach, describe, expect, it } from 'vitest';
import {
  addTournamentEntry,
  createTournament,
  removeTournamentEntry,
  updateTournament,
  updateTournamentEntry,
  type TournamentInput,
} from '../../src/domain/commands/tournaments';
import type { CommandContext, CommandResult } from '../../src/domain/commands/result';
import { deriveTournamentDetail, deriveTournamentList } from '../../src/domain/projections/tournamentBoard';
import type { ClubDatabase, ScoringConfig, TournamentFormat } from '../../src/domain/types';
import { validateClubDatabase } from '../../src/domain/validation';
import { applyClubBackup, createClubBackup, validateClubBackup } from '../../src/storage/clubDb';
import { addPlayer, freshDb } from './helpers/playerFixtures';
import { createMemoryLocalStorage } from './helpers/memoryLocalStorage';

const NOW = '2026-12-18T10:00:00.000Z';
const SCORING: ScoringConfig = { mode: 'side-out', targetScore: 11, winByTwo: true, bestOf: 3 };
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
  for (const id of ['p1', 'p2', 'p3', 'p4']) addPlayer(db, id, { fullName: `Player ${id}` });
  addPlayer(db, 'p5', { fullName: 'Inactive Player', status: 'inactive' });
  db.venues.push(
    { id: 'v1', name: 'Riverside', address: '', notes: '', active: true, createdAt: NOW, updatedAt: NOW },
    { id: 'v2', name: 'Northside', address: '', notes: '', active: true, createdAt: NOW, updatedAt: NOW },
  );
  db.courts.push(
    { id: 'c1', venueId: 'v1', name: 'Court 1', sortOrder: 1, active: true, createdAt: NOW, updatedAt: NOW },
    { id: 'c2', venueId: 'v1', name: 'Court 2', sortOrder: 2, active: true, createdAt: NOW, updatedAt: NOW },
    { id: 'c3', venueId: 'v2', name: 'North Court', sortOrder: 1, active: true, createdAt: NOW, updatedAt: NOW },
  );
  db.settings.venueIds = ['v1', 'v2'];
  db.settings.courtIds = ['c1', 'c2', 'c3'];
  for (const id of ['e1', 'e2']) {
    db.events.push({
      id, name: `Event ${id}`, type: 'Club gathering', date: '2026-12-20', startTime: '09:00',
      endTime: null, venueId: 'v1', description: '', capacity: null, status: 'planned', notes: '',
      linkedTournamentId: null, createdAt: NOW, updatedAt: NOW,
    });
  }
  return db;
}

function input(overrides: Partial<TournamentInput> = {}): TournamentInput {
  return {
    name: 'Winter Classic',
    date: '2026-12-20',
    startTime: '09:00',
    venueId: 'v1',
    courtIds: ['c1', 'c2'],
    format: 'doubles',
    tournamentFormat: 'round-robin',
    entryMode: 'fixed-doubles',
    scoring: SCORING,
    notes: 'Club tournament',
    eventId: null,
    ...overrides,
  };
}

function draftTournament(overrides: Partial<TournamentInput> = {}) {
  const created = ok(createTournament(baseDb(), input(overrides), ctx()));
  return { db: created.db, tournamentId: created.value };
}

describe('tournament commands (M9.1)', () => {
  it('creates a draft tournament with setup fields and audit', () => {
    const result = ok(createTournament(baseDb(), input(), ctx()));
    expect(result.db.tournaments[0]).toMatchObject({
      id: result.value,
      name: 'Winter Classic',
      date: '2026-12-20',
      venueId: 'v1',
      courtIds: ['c1', 'c2'],
      format: 'doubles',
      tournamentFormat: 'round-robin',
      entryMode: 'fixed-doubles',
      scoringSnapshot: SCORING,
      seedingConfig: {},
      qualificationRules: {},
      status: 'draft',
      rosterLockedAt: null,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(result.db.activityLog.at(-1)).toMatchObject({
      action: 'tournament.create',
      entityType: 'tournament',
      entityId: result.value,
    });
    expect(validateClubDatabase(result.db)).toEqual([]);
  });

  it('rejects invalid fields and references without changing the database', () => {
    const db = baseDb();
    const before = JSON.stringify(db);
    const invalid: Array<Partial<TournamentInput>> = [
      { name: '   ' },
      { date: '2026-02-30' },
      { startTime: '25:00' },
      { venueId: 'missing' },
      { courtIds: ['c1', 'c1'] },
      { courtIds: ['c3'] },
      { courtIds: ['c1'], venueId: null },
      { tournamentFormat: 'bogus' as TournamentFormat },
      { entryMode: 'singles' },
      { scoring: { ...SCORING, bestOf: 2 } },
      { eventId: 'missing' },
    ];
    for (const overrides of invalid) {
      expect(createTournament(db, input(overrides), ctx()).ok, JSON.stringify(overrides)).toBe(false);
    }
    expect(JSON.stringify(db)).toBe(before);
  });

  it('edits a draft tournament while preserving identity, status and entries', () => {
    const { db, tournamentId } = draftTournament();
    const entry = ok(
      addTournamentEntry(db, { tournamentId, playerIds: ['p1', 'p2'], name: 'Team One', seed: 1 }, ctx()),
    );
    const updated = ok(
      updateTournament(
        entry.db,
        { ...input({ name: 'Winter Classic II', courtIds: ['c1'], scoring: null }), tournamentId },
        ctx(),
      ),
    );
    expect(updated.db.tournaments[0]).toMatchObject({
      id: tournamentId,
      name: 'Winter Classic II',
      courtIds: ['c1'],
      scoringSnapshot: null,
      status: 'draft',
      createdAt: NOW,
    });
    expect(updated.db.tournamentEntries).toHaveLength(1);
    expect(updated.db.activityLog.at(-1)?.action).toBe('tournament.update');
  });

  it('locks editing outside draft and treats identical edits as no-ops', () => {
    const { db, tournamentId } = draftTournament();
    const same = ok(updateTournament(db, { ...input(), tournamentId }, ctx()));
    expect(same.db).toBe(db);

    const started = { ...db, tournaments: db.tournaments.map((t) => (t.id === tournamentId ? { ...t, status: 'in-progress' as const } : t)) };
    expect(updateTournament(started, { ...input({ name: 'Nope' }), tournamentId }, ctx()).ok).toBe(false);
    expect(updateTournament(db, { ...input({ name: 'Nope' }), tournamentId: 'missing' }, ctx()).ok).toBe(false);
  });

  it('adds singles and fixed-doubles entries with validation', () => {
    const singles = draftTournament({ format: 'singles', entryMode: 'singles' });
    const single = ok(addTournamentEntry(singles.db, { tournamentId: singles.tournamentId, playerIds: ['p1'], name: 'Player p1', seed: 1 }, ctx()));
    expect(single.db.tournamentEntries[0]).toMatchObject({
      tournamentId: singles.tournamentId,
      playerIds: ['p1'],
      seed: 1,
      status: 'active',
      poolId: null,
    });

    const { db, tournamentId } = draftTournament();
    expect(addTournamentEntry(db, { tournamentId, playerIds: ['p1'], name: 'Too few', seed: null }, ctx()).ok).toBe(false);
    expect(addTournamentEntry(db, { tournamentId, playerIds: ['p1', 'p1'], name: 'Duplicate', seed: null }, ctx()).ok).toBe(false);
    expect(addTournamentEntry(db, { tournamentId, playerIds: ['p1', 'p5'], name: 'Inactive', seed: null }, ctx()).ok).toBe(false);
    expect(addTournamentEntry(db, { tournamentId, playerIds: ['p1', 'ghost'], name: 'Unknown', seed: null }, ctx()).ok).toBe(false);
    expect(addTournamentEntry(db, { tournamentId, playerIds: ['p1', 'p2'], name: 'Bad seed', seed: 0 }, ctx()).ok).toBe(false);

    const first = ok(addTournamentEntry(db, { tournamentId, playerIds: ['p1', 'p2'], name: 'Team One', seed: 1 }, ctx()));
    expect(addTournamentEntry(first.db, { tournamentId, playerIds: ['p1', 'p3'], name: 'Team Two', seed: null }, ctx()).ok).toBe(false);
    expect(addTournamentEntry(first.db, { tournamentId, playerIds: ['p3', 'p4'], name: 'Team Two', seed: 1 }, ctx()).ok).toBe(false);
    expect(addTournamentEntry(first.db, { tournamentId, playerIds: ['p3', 'p4'], name: 'Team Two', seed: 2 }, ctx()).ok).toBe(true);
  });

  it('edits and removes draft entries with reference guards', () => {
    const { db, tournamentId } = draftTournament();
    const added = ok(addTournamentEntry(db, { tournamentId, playerIds: ['p1', 'p2'], name: 'Team One', seed: 1 }, ctx()));
    const entryId = added.value;

    const updated = ok(
      updateTournamentEntry(added.db, { entryId, playerIds: ['p3', 'p4'], name: 'Team Renamed', seed: 3 }, ctx()),
    );
    expect(updated.db.tournamentEntries[0]).toMatchObject({
      id: entryId,
      name: 'Team Renamed',
      playerIds: ['p3', 'p4'],
      seed: 3,
      status: 'active',
    });
    expect(ok(updateTournamentEntry(updated.db, { entryId, playerIds: ['p3', 'p4'], name: 'Team Renamed', seed: 3 }, ctx())).db).toBe(updated.db);

    const removed = ok(removeTournamentEntry(updated.db, { entryId }, ctx()));
    expect(removed.db.tournamentEntries).toEqual([]);
    expect(removed.db.activityLog.at(-1)?.action).toBe('tournament.entry.remove');

    const pooled = added.db;
    pooled.tournamentPools.push({ id: 'pool1', tournamentId, name: 'Pool A', entryIds: [entryId] });
    pooled.tournamentEntries[0] = { ...pooled.tournamentEntries[0], poolId: 'pool1' };
    expect(removeTournamentEntry(pooled, { entryId }, ctx()).ok).toBe(false);
  });

  it('links, moves and clears an event without disturbing other links', () => {
    const created = ok(createTournament(baseDb(), input({ eventId: 'e1' }), ctx()));
    const tournamentId = created.value;
    expect(created.db.events.find((e) => e.id === 'e1')?.linkedTournamentId).toBe(tournamentId);

    const moved = ok(updateTournament(created.db, { ...input({ eventId: 'e2' }), tournamentId }, ctx()));
    expect(moved.db.events.find((e) => e.id === 'e1')?.linkedTournamentId).toBeNull();
    expect(moved.db.events.find((e) => e.id === 'e2')?.linkedTournamentId).toBe(tournamentId);

    const cleared = ok(updateTournament(moved.db, { ...input({ eventId: null }), tournamentId }, ctx()));
    expect(cleared.db.events.find((e) => e.id === 'e2')?.linkedTournamentId).toBeNull();

    // An event already owned by another tournament cannot be stolen.
    const other = ok(createTournament(cleared.db, input({ name: 'Other', eventId: 'e1' }), ctx()));
    expect(updateTournament(other.db, { ...input({ eventId: 'e1' }), tournamentId }, ctx()).ok).toBe(false);
  });

  it('keeps entry changes draft-only', () => {    const { db, tournamentId } = draftTournament();
    const added = ok(addTournamentEntry(db, { tournamentId, playerIds: ['p1', 'p2'], name: 'Team One', seed: null }, ctx()));
    const started = {
      ...added.db,
      tournaments: added.db.tournaments.map((t) => (t.id === tournamentId ? { ...t, status: 'in-progress' as const } : t)),
    };
    expect(addTournamentEntry(started, { tournamentId, playerIds: ['p3', 'p4'], name: 'Team Two', seed: null }, ctx()).ok).toBe(false);
    expect(updateTournamentEntry(started, { entryId: added.value, playerIds: ['p3', 'p4'], name: 'X', seed: null }, ctx()).ok).toBe(false);
    expect(removeTournamentEntry(started, { entryId: added.value }, ctx()).ok).toBe(false);
  });
});

describe('tournament board projection (M9.1)', () => {
  it('lists and details tournaments with entries, seeds and linked events', () => {
    const created = ok(createTournament(baseDb(), input({ eventId: 'e1' }), ctx()));
    const tournamentId = created.value;
    const seeded = ok(addTournamentEntry(created.db, { tournamentId, playerIds: ['p1', 'p2'], name: 'Team Seeded', seed: 2 }, ctx()));
    const unseeded = ok(addTournamentEntry(seeded.db, { tournamentId, playerIds: ['p3', 'p4'], name: 'Team Unseeded', seed: null }, ctx()));

    const rows = deriveTournamentList(unseeded.db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ venueName: 'Riverside', courtCount: 2, entryCount: 2, seededCount: 1, unseededCount: 1 });
    expect(rows[0].linkedEventNames).toEqual(['Event e1']);

    const detail = deriveTournamentDetail(unseeded.db, tournamentId)!;
    expect(detail.entries.map((row) => row.entry.name)).toEqual(['Team Seeded', 'Team Unseeded']);
    expect(detail.entries[0]).toMatchObject({ seeded: true, playerNames: ['Player p1', 'Player p2'] });
    expect(detail.entries[1]).toMatchObject({ seeded: false });
    expect(detail.linkedEvents.map((event) => event.id)).toEqual(['e1']);
    expect(detail.courts.map((court) => court.id)).toEqual(['c1', 'c2']);
    expect(deriveTournamentDetail(unseeded.db, 'missing')).toBeNull();
  });

  it('never mutates the database', () => {
    const created = ok(createTournament(baseDb(), input(), ctx()));
    const before = JSON.stringify(created.db);
    deriveTournamentList(created.db);
    deriveTournamentDetail(created.db, created.value);
    expect(JSON.stringify(created.db)).toBe(before);
  });
});

describe('tournament backup compatibility (M9.1)', () => {
  it('round-trips a tournament and its entries through backup and restore', () => {
    const { db, tournamentId } = draftTournament();
    const withEntry = ok(
      addTournamentEntry(db, { tournamentId, playerIds: ['p1', 'p2'], name: 'Team One', seed: 1 }, ctx()),
    );
    const backup = createClubBackup(withEntry.db, '2026-12-18T12:00:00.000Z');
    const check = validateClubBackup(JSON.stringify(backup));
    expect(check.ok).toBe(true);
    if (!check.ok) return;

    const applied = applyClubBackup(check.backup, createMemoryLocalStorage());
    expect(applied.ok).toBe(true);
    expect(applied.db!.tournaments[0]).toMatchObject({ id: tournamentId, name: 'Winter Classic', status: 'draft' });
    expect(applied.db!.tournamentEntries[0]).toMatchObject({ tournamentId, name: 'Team One', seed: 1 });
  });
});
