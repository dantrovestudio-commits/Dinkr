import { beforeEach, describe, expect, it } from 'vitest';
import {
  addTournamentEntry,
  createTournament,
  generateRoundRobin,
  removeTournamentEntry,
  updateTournament,
  updateTournamentEntry,
  type TournamentInput,
} from '../../src/domain/commands/tournaments';
import type { CommandContext, CommandResult } from '../../src/domain/commands/result';
import { deriveRoundRobin, deriveTournamentDetail, deriveTournamentList } from '../../src/domain/projections/tournamentBoard';
import type { ClubDatabase, Match, ScoringConfig, TournamentFormat, TournamentMatchReference } from '../../src/domain/types';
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
      endTime: null, venueId: 'v1', description: '', capacity: null,
      registrationOpensAt: null, registrationClosesAt: null,
      status: 'planned', notes: '',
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
        { ...input({ name: 'Winter Classic II', courtIds: ['c1'], scoring: { mode: 'side-out', targetScore: 11, winByTwo: true, bestOf: 1 } }), tournamentId },
        ctx(),
      ),
    );
    expect(updated.db.tournaments[0]).toMatchObject({
      id: tournamentId,
      name: 'Winter Classic II',
      courtIds: ['c1'],
      scoringSnapshot: { mode: 'side-out', targetScore: 11, winByTwo: true, bestOf: 1 },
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

function playersDb(): ClubDatabase {
  const db = baseDb();
  for (const id of ['p6', 'p7', 'p8', 'p9', 'p10']) addPlayer(db, id, { fullName: `Player ${id}` });
  return db;
}

function addEntries(
  db: ClubDatabase,
  tournamentId: string,
  entries: Array<{ playerIds: string[]; name: string; seed: number | null }>,
): ClubDatabase {
  let current = db;
  for (const entry of entries) {
    current = ok(addTournamentEntry(current, { tournamentId, ...entry }, ctx())).db;
  }
  return current;
}

describe('round robin generation (M9.2)', () => {
  it('generates a complete deterministic fixture set for fixed doubles', () => {
    const created = ok(
      createTournament(playersDb(), input({ tournamentFormat: 'round-robin' }), ctx()),
    );
    const db = addEntries(created.db, created.value, [
      { playerIds: ['p1', 'p2'], name: 'Team A', seed: null },
      { playerIds: ['p3', 'p4'], name: 'Team B', seed: null },
      { playerIds: ['p6', 'p7'], name: 'Team C', seed: null },
      { playerIds: ['p8', 'p9'], name: 'Team D', seed: null },
    ]);

    const generated = ok(generateRoundRobin(db, { tournamentId: created.value }, ctx()));
    expect(generated.value).toEqual({ rounds: 3, matches: 6, byes: 0 });
    expect(generated.db.matches.filter((m) => m.tournamentId === created.value)).toHaveLength(6);
    expect(generated.db.tournamentMatchReferences.filter((r) => r.tournamentId === created.value)).toHaveLength(6);
    expect(generated.db.tournamentEntries).toHaveLength(4);
    expect(generated.db.activityLog.at(-1)?.action).toBe('tournament.round-robin.generate');

    const match = generated.db.matches.find((m) => m.tournamentId === created.value)!;
    expect(match).toMatchObject({ category: 'tournament', status: 'scheduled', courtId: null, scheduledOrder: null });
    expect(match.ratingEligibility.eligible).toBe(false);
    expect(match.sides.A.players).toHaveLength(2);

    const view = deriveRoundRobin(generated.db, created.value)!;
    expect(view).toMatchObject({ generated: true, totalRounds: 3, totalMatches: 6, stale: false, hasResults: false });
    expect(view.rounds.every((round) => round.matches.length === 2 && round.byeEntryName === null)).toBe(true);
    expect(validateClubDatabase(generated.db)).toEqual([]);
  });

  it('distributes one BYE per round and per entry for an odd roster', () => {
    const created = ok(
      createTournament(playersDb(), input({ format: 'singles', entryMode: 'singles', tournamentFormat: 'round-robin' }), ctx()),
    );
    const db = addEntries(created.db, created.value, [
      { playerIds: ['p1'], name: 'Entry 1', seed: null },
      { playerIds: ['p2'], name: 'Entry 2', seed: null },
      { playerIds: ['p3'], name: 'Entry 3', seed: null },
      { playerIds: ['p4'], name: 'Entry 4', seed: null },
      { playerIds: ['p6'], name: 'Entry 5', seed: null },
    ]);
    const generated = ok(generateRoundRobin(db, { tournamentId: created.value }, ctx()));
    expect(generated.value).toEqual({ rounds: 5, matches: 10, byes: 5 });

    const view = deriveRoundRobin(generated.db, created.value)!;
    expect(view.rounds).toHaveLength(5);
    const byes = view.rounds.map((round) => round.byeEntryName);
    expect(byes.every((bye) => bye !== null)).toBe(true);
    expect(new Set(byes).size).toBe(5);
    for (const round of view.rounds) expect(round.matches).toHaveLength(2);
  });

  it('respects manual seed ordering without rating-based seeding', () => {
    const created = ok(
      createTournament(playersDb(), input({ format: 'singles', entryMode: 'singles', tournamentFormat: 'round-robin' }), ctx()),
    );
    const db = addEntries(created.db, created.value, [
      { playerIds: ['p1'], name: 'Entry P1', seed: 2 },
      { playerIds: ['p2'], name: 'Entry P2', seed: 1 },
      { playerIds: ['p3'], name: 'Entry P3', seed: null },
    ]);
    const view = deriveRoundRobin(ok(generateRoundRobin(db, { tournamentId: created.value }, ctx())).db, created.value)!;
    // Ordered [seed 1, seed 2, unseeded]: round 1 pairs seed2 with unseeded and byes seed1.
    expect(view.rounds[0].matches[0]).toMatchObject({ sideAName: 'Entry P1', sideBName: 'Entry P3' });
    expect(view.rounds[0].byeEntryName).toBe('Entry P2');
  });

  it('rejects unsupported formats, missing scoring, closed tournaments and short rosters', () => {
    const created = ok(createTournament(playersDb(), input({ tournamentFormat: 'round-robin' }), ctx()));
    const db = addEntries(created.db, created.value, [
      { playerIds: ['p1', 'p2'], name: 'Team A', seed: null },
      { playerIds: ['p3', 'p4'], name: 'Team B', seed: null },
    ]);
    const patch = (next: ClubDatabase): ClubDatabase => next;
    expect(generateRoundRobin(patch({ ...db, tournaments: db.tournaments.map((t) => ({ ...t, tournamentFormat: 'swiss' })) }), { tournamentId: created.value }, ctx()).ok).toBe(false);
    expect(generateRoundRobin(patch({ ...db, tournaments: db.tournaments.map((t) => ({ ...t, scoringSnapshot: null })) }), { tournamentId: created.value }, ctx()).ok).toBe(false);
    expect(generateRoundRobin(patch({ ...db, tournaments: db.tournaments.map((t) => ({ ...t, status: 'in-progress' as const })) }), { tournamentId: created.value }, ctx()).ok).toBe(false);

    const short = ok(createTournament(playersDb(), input({ tournamentFormat: 'round-robin' }), ctx()));
    const one = addEntries(short.db, short.value, [{ playerIds: ['p1', 'p2'], name: 'Only', seed: null }]);
    expect(generateRoundRobin(one, { tournamentId: short.value }, ctx()).ok).toBe(false);
  });

  it('rejects duplicate seeds, inactive players and invalid entries without mutating data', () => {
    const created = ok(createTournament(playersDb(), input({ tournamentFormat: 'round-robin' }), ctx()));
    const db = addEntries(created.db, created.value, [
      { playerIds: ['p1', 'p2'], name: 'Team A', seed: 1 },
      { playerIds: ['p3', 'p4'], name: 'Team B', seed: 2 },
    ]);

    const duplicateSeeds: ClubDatabase = {
      ...db,
      tournamentEntries: db.tournamentEntries.map((entry) => ({ ...entry, seed: 1 })),
    };
    const before = JSON.stringify(duplicateSeeds);
    expect(generateRoundRobin(duplicateSeeds, { tournamentId: created.value }, ctx()).ok).toBe(false);
    expect(JSON.stringify(duplicateSeeds)).toBe(before);

    const inactive: ClubDatabase = {
      ...db,
      players: db.players.map((player) => (player.id === 'p1' ? { ...player, status: 'inactive' as const } : player)),
    };
    expect(generateRoundRobin(inactive, { tournamentId: created.value }, ctx()).ok).toBe(false);

    const missingPlayer: ClubDatabase = {
      ...db,
      tournamentEntries: db.tournamentEntries.map((entry) =>
        entry.name === 'Team A' ? { ...entry, playerIds: ['p1', 'ghost'] } : entry,
      ),
    };
    expect(generateRoundRobin(missingPlayer, { tournamentId: created.value }, ctx()).ok).toBe(false);
  });

  it('protects existing fixtures, snapshots on replacement and blocks regeneration after results', () => {
    const created = ok(createTournament(playersDb(), input({ tournamentFormat: 'round-robin' }), ctx()));
    const db = addEntries(created.db, created.value, [
      { playerIds: ['p1', 'p2'], name: 'Team A', seed: null },
      { playerIds: ['p3', 'p4'], name: 'Team B', seed: null },
      { playerIds: ['p6', 'p7'], name: 'Team C', seed: null },
    ]);
    const first = ok(generateRoundRobin(db, { tournamentId: created.value }, ctx()));
    expect(generateRoundRobin(first.db, { tournamentId: created.value }, ctx()).ok).toBe(false);

    const replaced = ok(generateRoundRobin(first.db, { tournamentId: created.value, replaceExisting: true }, ctx()));
    expect(replaced.db.tournamentSnapshots).toHaveLength(1);
    expect(replaced.db.tournamentSnapshots[0].operation).toBe('round-robin-regenerate');
    expect(replaced.db.matches.filter((m) => m.tournamentId === created.value)).toHaveLength(3);
    expect(replaced.db.tournamentMatchReferences.filter((r) => r.tournamentId === created.value)).toHaveLength(3);

    const withResult: ClubDatabase = {
      ...replaced.db,
      matches: replaced.db.matches.map((match, index) =>
        index === 0 ? { ...match, status: 'void' as const, voidReason: 'Test', voidedAt: NOW } : match,
      ),
    };
    expect(generateRoundRobin(withResult, { tournamentId: created.value, replaceExisting: true }, ctx()).ok).toBe(false);
  });

  it('marks stored fixtures stale when the active roster changes', () => {
    const created = ok(createTournament(playersDb(), input({ tournamentFormat: 'round-robin' }), ctx()));
    const db = addEntries(created.db, created.value, [
      { playerIds: ['p1', 'p2'], name: 'Team A', seed: null },
      { playerIds: ['p3', 'p4'], name: 'Team B', seed: null },
    ]);
    const generated = ok(generateRoundRobin(db, { tournamentId: created.value }, ctx()));
    expect(deriveRoundRobin(generated.db, created.value)!.stale).toBe(false);

    const withExtra = ok(
      addTournamentEntry(generated.db, { tournamentId: created.value, playerIds: ['p6', 'p7'], name: 'Team C', seed: null }, ctx()),
    ).db;
    const view = deriveRoundRobin(withExtra, created.value)!;
    expect(view.stale).toBe(true);
    expect(view.totalMatches).toBe(1);
    expect(view.expectedMatches).toBe(3);
    expect(view.staleReason).toMatch(/roster changed/i);
  });

  it('produces identical fixtures for identical inputs', () => {
    const created = ok(createTournament(playersDb(), input({ tournamentFormat: 'round-robin' }), ctx()));
    const db = addEntries(created.db, created.value, [
      { playerIds: ['p1', 'p2'], name: 'Team A', seed: null },
      { playerIds: ['p3', 'p4'], name: 'Team B', seed: null },
      { playerIds: ['p6', 'p7'], name: 'Team C', seed: null },
    ]);
    const run = () => {
      counter = 0;
      return ok(generateRoundRobin(db, { tournamentId: created.value }, ctx())).db;
    };
    const first = run();
    const second = run();
    expect(first.matches).toEqual(second.matches);
    expect(first.tournamentMatchReferences).toEqual(second.tournamentMatchReferences);
  });

  it('round-trips generated fixtures through backup and restore', () => {
    const created = ok(createTournament(playersDb(), input({ tournamentFormat: 'round-robin' }), ctx()));
    const db = addEntries(created.db, created.value, [
      { playerIds: ['p1', 'p2'], name: 'Team A', seed: null },
      { playerIds: ['p3', 'p4'], name: 'Team B', seed: null },
    ]);
    const generated = ok(generateRoundRobin(db, { tournamentId: created.value }, ctx()));
    const backup = createClubBackup(generated.db, '2026-12-18T12:00:00.000Z');
    const check = validateClubBackup(JSON.stringify(backup));
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    const applied = applyClubBackup(check.backup, createMemoryLocalStorage());
    expect(applied.ok).toBe(true);
    expect(applied.db!.tournamentMatchReferences.filter((r) => r.tournamentId === created.value)).toHaveLength(1);
    expect(applied.db!.matches.filter((m) => m.tournamentId === created.value)).toHaveLength(1);
    expect(deriveRoundRobin(applied.db!, created.value)!.totalRounds).toBe(1);
  });

  it('replaces only round-robin fixtures and preserves unrelated tournament data', () => {
    const created = ok(createTournament(playersDb(), input({ tournamentFormat: 'round-robin' }), ctx()));
    const db = addEntries(created.db, created.value, [
      { playerIds: ['p1', 'p2'], name: 'Team A', seed: null },
      { playerIds: ['p3', 'p4'], name: 'Team B', seed: null },
      { playerIds: ['p6', 'p7'], name: 'Team C', seed: null },
    ]);
    const first = ok(generateRoundRobin(db, { tournamentId: created.value }, ctx()));
    const entries = first.db.tournamentEntries.filter((entry) => entry.tournamentId === created.value);
    const template = first.db.matches.find((match) => match.tournamentId === created.value)!;

    const unrelatedMatch: Match = { ...template, id: 'manual-final' };
    const unrelatedRef: TournamentMatchReference = {
      id: 'manual-final-ref',
      tournamentId: created.value,
      matchId: 'manual-final',
      stage: 'final',
      round: 1,
      poolId: null,
      slotA: { type: 'entrant', entryId: entries[0].id },
      slotB: { type: 'entrant', entryId: entries[1].id },
    };
    const withUnrelated: ClubDatabase = {
      ...first.db,
      matches: [...first.db.matches, unrelatedMatch],
      tournamentMatchReferences: [...first.db.tournamentMatchReferences, unrelatedRef],
    };
    const oldRoundRobinIds = first.db.tournamentMatchReferences
      .filter((reference) => reference.tournamentId === created.value && reference.stage === 'round-robin')
      .map((reference) => reference.matchId);
    expect(oldRoundRobinIds).toHaveLength(3);

    const regenerated = ok(
      generateRoundRobin(withUnrelated, { tournamentId: created.value, replaceExisting: true }, ctx()),
    );
    expect(regenerated.db.matches.some((match) => match.id === 'manual-final')).toBe(true);
    expect(regenerated.db.tournamentMatchReferences.some((reference) => reference.id === 'manual-final-ref')).toBe(true);
    expect(regenerated.db.matches.filter((match) => oldRoundRobinIds.includes(match.id))).toEqual([]);
    const newRoundRobin = regenerated.db.tournamentMatchReferences.filter(
      (reference) => reference.tournamentId === created.value && reference.stage === 'round-robin',
    );
    expect(newRoundRobin).toHaveLength(3);
    expect(newRoundRobin.some((reference) => oldRoundRobinIds.includes(reference.matchId))).toBe(false);

    // The snapshot still captures the complete pre-replacement state.
    const snapshot = regenerated.db.tournamentSnapshots.at(-1)!;
    expect(snapshot.payload.tournament.id).toBe(created.value);
    expect(snapshot.payload.matches.some((match) => match.id === 'manual-final')).toBe(true);
    expect(snapshot.payload.matchReferences.some((reference) => reference.id === 'manual-final-ref')).toBe(true);
    expect(snapshot.payload.matches.some((match) => oldRoundRobinIds.includes(match.id))).toBe(true);
  });
});
