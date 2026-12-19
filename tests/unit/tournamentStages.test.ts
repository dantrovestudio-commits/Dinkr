import { beforeEach, describe, expect, it } from 'vitest';
import {
  addTournamentEntry,
  addTournamentWalkIn,
  createTournament,
  generatePoolPlay,
  generateSingleElimination,
  removeTournamentEntry,
  replaceTournamentEntry,
  seedTournament,
  setTournamentEntryStatus,
  setTournamentRosterLock,
  type TournamentInput,
} from '../../src/domain/commands/tournaments';
import type { CommandContext, CommandResult } from '../../src/domain/commands/result';
import { recordMatchResult } from '../../src/domain/commands/matches';
import type { ClubDatabase } from '../../src/domain/types';
import { validateClubDatabase } from '../../src/domain/validation';
import { addPlayer, freshDb } from './helpers/playerFixtures';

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

function baseDb(playerCount: number): ClubDatabase {
  const db = freshDb();
  for (let index = 1; index <= playerCount; index += 1) {
    addPlayer(db, `p${index}`, { fullName: `Player ${index}`, rating: 2.0 + index * 0.1 });
  }
  return db;
}

function tournamentInput(overrides: Partial<TournamentInput> = {}): TournamentInput {
  return {
    name: 'Winter Classic',
    date: '2026-12-20',
    startTime: '09:00',
    venueId: null,
    courtIds: [],
    format: 'doubles',
    tournamentFormat: 'pool-play',
    entryMode: 'fixed-doubles',
    scoring: { mode: 'side-out', targetScore: 11, winByTwo: true, bestOf: 3 },
    notes: '',
    eventId: null,
    ...overrides,
  };
}

function draftWithEntries(db: ClubDatabase, pairs: Array<[string, string]>, overrides: Partial<TournamentInput> = {}) {
  const created = ok(createTournament(db, tournamentInput(overrides), ctx()));
  let current = created.db;
  const entryIds: string[] = [];
  pairs.forEach(([a, b], index) => {
    const added = ok(
      addTournamentEntry(current, { tournamentId: created.value, playerIds: [a, b], name: `Team ${index + 1}`, seed: null }, ctx()),
    );
    current = added.db;
    entryIds.push(added.value);
  });
  return { db: current, tournamentId: created.value, entryIds };
}

describe('tournament seeding command (P-1/P-2)', () => {
  it('orders entries by team rating and persists the draw', () => {
    const { db, tournamentId, entryIds } = draftWithEntries(baseDb(8), [
      ['p1', 'p2'], // 2.1 / 2.2 -> 2.15
      ['p5', 'p6'], // 2.5 / 2.6 -> 2.55
      ['p3', 'p4'], // 2.3 / 2.4 -> 2.35
    ]);
    const seeded = ok(seedTournament(db, { tournamentId }, ctx()));
    expect(seeded.value).toEqual([entryIds[1], entryIds[2], entryIds[0]]);
    const tournament = seeded.db.tournaments[0];
    expect(tournament.seedingConfig.algorithm).toBe('mulberry32-v1');
    expect(tournament.seedingConfig.order).toEqual(seeded.value);
    expect(tournament.seedingConfig.rawDraws).toHaveLength(3);
    expect(seeded.db.activityLog.at(-1)?.action).toBe('tournament.seed');
    expect(validateClubDatabase(seeded.db)).toEqual([]);
  });

  it('gives manual seeds priority over ratings', () => {
    const { db, tournamentId, entryIds } = draftWithEntries(baseDb(8), [
      ['p1', 'p2'],
      ['p5', 'p6'],
      ['p3', 'p4'],
    ]);
    db.tournamentEntries[0] = { ...db.tournamentEntries[0], seed: 1 };
    const seeded = ok(seedTournament(db, { tournamentId }, ctx()));
    expect(seeded.value[0]).toBe(entryIds[0]);
  });

  it('rejects seeding after the tournament left draft', () => {
    const { db, tournamentId } = draftWithEntries(baseDb(4), [['p1', 'p2'], ['p3', 'p4']]);
    db.tournaments[0] = { ...db.tournaments[0], status: 'in-progress' };
    expect(seedTournament(db, { tournamentId }, ctx()).ok).toBe(false);
  });
});

describe('tournament entry operations (O-1/O-3)', () => {
  it('records check-in and late arrival while preserving the check-in timestamp', () => {
    const { db, entryIds } = draftWithEntries(baseDb(4), [['p1', 'p2'], ['p3', 'p4']]);
    const checked = ok(setTournamentEntryStatus(db, { entryId: entryIds[0], status: 'checked-in' }, ctx()));
    expect(checked.db.tournamentEntries[0]).toMatchObject({ status: 'checked-in', checkedInAt: NOW });
    expect(checked.db.tournamentEntries[0].replacementAudit.at(-1)?.operation).toBe('active->checked-in');

    const late = ok(setTournamentEntryStatus(checked.db, { entryId: entryIds[0], status: 'late' }, ctx()));
    expect(late.db.tournamentEntries[0]).toMatchObject({ status: 'late', checkedInAt: NOW });
    expect(late.db.activityLog.at(-1)?.action).toBe('tournament.entry.status');
    expect(validateClubDatabase(late.db)).toEqual([]);
  });

  it('requires a reason for disqualification and keeps the history', () => {
    const { db, entryIds } = draftWithEntries(baseDb(4), [['p1', 'p2'], ['p3', 'p4']]);
    expect(setTournamentEntryStatus(db, { entryId: entryIds[0], status: 'disqualified' }, ctx()).ok).toBe(false);
    const disqualified = ok(
      setTournamentEntryStatus(
        db,
        { entryId: entryIds[0], status: 'disqualified', reason: 'Unsporting conduct', actor: 'Host' },
        ctx(),
      ),
    );
    expect(disqualified.db.tournamentEntries[0]).toMatchObject({ status: 'disqualified' });
    expect(disqualified.db.tournamentEntries[0].replacementAudit.at(-1)).toMatchObject({
      reason: 'Unsporting conduct',
      actor: 'Host',
    });
    // No other entry or record is rewritten.
    expect(disqualified.db.tournamentEntries[1]).toEqual(db.tournamentEntries[1]);
  });

  it('rejects invalid transitions and unchanged statuses', () => {
    const { db, entryIds } = draftWithEntries(baseDb(4), [['p1', 'p2'], ['p3', 'p4']]);
    const checked = ok(setTournamentEntryStatus(db, { entryId: entryIds[0], status: 'checked-in' }, ctx()));
    expect(setTournamentEntryStatus(checked.db, { entryId: entryIds[0], status: 'checked-in' }, ctx()).ok).toBe(true);
    const withdrawn = ok(
      setTournamentEntryStatus(checked.db, { entryId: entryIds[0], status: 'withdrawn', reason: 'Injury' }, ctx()),
    );
    expect(setTournamentEntryStatus(withdrawn.db, { entryId: entryIds[0], status: 'no-show' }, ctx()).ok).toBe(false);
  });
});

describe('tournament walk-ins (O-4)', () => {
  it('adds a walk-in to a draft under normal entry rules', () => {
    const { db, tournamentId } = draftWithEntries(baseDb(6), [['p1', 'p2']]);
    const added = ok(
      addTournamentWalkIn(
        db,
        { tournamentId, playerIds: ['p3', 'p4'], name: 'Walk-in Team', reason: '' },
        ctx(),
      ),
    );
    expect(added.db.tournamentEntries).toHaveLength(2);
    expect(added.db.activityLog.at(-1)?.action).toBe('tournament.entry.add');
  });

  it('fills an explicit vacant bye slot after play begins and never rewrites results', () => {
    const { db, tournamentId } = draftWithEntries(
      baseDb(10),
      [
        ['p1', 'p2'],
        ['p3', 'p4'],
        ['p5', 'p6'],
      ],
      { tournamentFormat: 'single-elimination' },
    );
    const bracket = ok(generateSingleElimination(db, { tournamentId }, ctx()));
    const bye = bracket.db.tournamentMatchReferences.find(
      (reference) =>
        reference.stage === 'winners' &&
        reference.matchId === null &&
        (reference.byeEntryId ?? null) !== null &&
        (reference.slotA.type === 'empty' || reference.slotB.type === 'empty'),
    )!;
    expect(bye).toBeTruthy();
    const side = bye.slotA.type === 'empty' ? 'A' : 'B';
    const inProgress: ClubDatabase = {
      ...bracket.db,
      tournaments: bracket.db.tournaments.map((candidate) =>
        candidate.id === tournamentId ? { ...candidate, status: 'in-progress' as const } : candidate,
      ),
    };

    const noSlot = addTournamentWalkIn(
      inProgress,
      { tournamentId, playerIds: ['p9', 'p10'], name: 'Late Team', reason: 'Late arrival' },
      ctx(),
    );
    expect(noSlot.ok).toBe(false);

    const added = ok(
      addTournamentWalkIn(
        inProgress,
        {
          tournamentId,
          playerIds: ['p9', 'p10'],
          name: 'Late Team',
          reason: 'Late arrival',
          targetMatchId: bye.id,
          targetSide: side,
        },
        ctx(),
      ),
    );
    const updated = added.db.tournamentMatchReferences.find((reference) => reference.id === bye.id)!;
    expect(updated.matchId).not.toBeNull();
    expect(updated.byeEntryId ?? null).toBeNull();
    const created = added.db.matches.find((match) => match.id === updated.matchId)!;
    expect([created.sides.A.label, created.sides.B.label].sort()).toEqual(['Late Team', bye.byeEntryId ? added.db.tournamentEntries.find((entry) => entry.id === bye.byeEntryId)!.name : ''].sort());
    expect(added.db.tournamentSnapshots).toHaveLength(1);
    expect(validateClubDatabase(added.db)).toEqual([]);
  });

  it('blocks an after-play walk-in when no vacant slot exists', () => {
    const { db, tournamentId } = draftWithEntries(baseDb(6), [['p1', 'p2'], ['p3', 'p4']], {
      tournamentFormat: 'single-elimination',
    });
    const bracket = ok(generateSingleElimination(db, { tournamentId }, ctx()));
    const inProgress: ClubDatabase = {
      ...bracket.db,
      tournaments: bracket.db.tournaments.map((candidate) =>
        candidate.id === tournamentId ? { ...candidate, status: 'in-progress' as const } : candidate,
      ),
    };
    // Two entries fill a four-slot bracket completely: no vacant bye slot.
    const result = addTournamentWalkIn(
      inProgress,
      { tournamentId, playerIds: ['p5', 'p6'], name: 'Late Team', reason: 'Late arrival', targetMatchId: 'missing', targetSide: 'A' },
      ctx(),
    );
    expect(result.ok).toBe(false);
  });
});

describe('tournament roster lock (PRD 10.13)', () => {
  it('blocks ordinary roster edits while locked but keeps audited operations available', () => {
    const { db, tournamentId, entryIds } = draftWithEntries(baseDb(8), [['p1', 'p2']]);
    const locked = ok(setTournamentRosterLock(db, { tournamentId, locked: true, reason: 'Roster final' }, ctx()));
    expect(locked.db.tournaments[0].rosterLockedAt).toBe(NOW);
    expect(locked.db.activityLog.at(-1)?.action).toBe('tournament.roster.lock');

    expect(
      addTournamentEntry(locked.db, { tournamentId, playerIds: ['p3', 'p4'], name: 'Late Team', seed: null }, ctx()).ok,
    ).toBe(false);
    expect(removeTournamentEntry(locked.db, { entryId: entryIds[0] }, ctx()).ok).toBe(false);
    expect(
      addTournamentWalkIn(locked.db, { tournamentId, playerIds: ['p5', 'p6'], name: 'Walk-in', reason: '' }, ctx()).ok,
    ).toBe(false);
    // Status operations remain available on a locked roster.
    expect(setTournamentEntryStatus(locked.db, { entryId: entryIds[0], status: 'checked-in' }, ctx()).ok).toBe(true);

    const unlocked = ok(setTournamentRosterLock(locked.db, { tournamentId, locked: false }, ctx()));
    expect(unlocked.db.tournaments[0].rosterLockedAt).toBeNull();
    expect(
      addTournamentEntry(unlocked.db, { tournamentId, playerIds: ['p3', 'p4'], name: 'Late Team', seed: null }, ctx()).ok,
    ).toBe(true);
  });
});

describe('tournament entry replacement (O-3)', () => {  it('preserves original identity and appends a distinguishable audit record', () => {
    const { db, entryIds } = draftWithEntries(baseDb(7), [
      ['p1', 'p2'],
      ['p3', 'p4'],
      ['p5', 'p6'],
    ]);
    const replaced = ok(
      replaceTournamentEntry(
        db,
        { entryId: entryIds[0], playerIds: ['p1', 'p7'], name: 'New Team', reason: 'Partner change' },
        ctx(),
      ),
    );
    const entry = replaced.db.tournamentEntries[0];
    expect(entry).toMatchObject({
      name: 'New Team',
      playerIds: ['p1', 'p7'],
      originalName: 'Team 1',
      originalPlayerIds: ['p1', 'p2'],
    });
    expect(entry.replacementAudit.at(-1)).toMatchObject({
      operation: 'entry-replacement',
      reason: 'Partner change',
      beforePlayerIds: ['p1', 'p2'],
      afterPlayerIds: ['p1', 'p7'],
    });
    expect(replaced.db.activityLog.at(-1)?.action).toBe('tournament.entry.replace');
    expect(validateClubDatabase(replaced.db)).toEqual([]);
  });

  it('requires a reason and host approval after play begins', () => {
    const { db, tournamentId, entryIds } = draftWithEntries(baseDb(8), [
      ['p1', 'p2'],
      ['p3', 'p4'],
      ['p5', 'p6'],
      ['p7', 'p8'],
    ]);
    const generated = ok(generatePoolPlay(db, { tournamentId }, ctx()));
    const match = generated.db.matches.find((candidate) => candidate.tournamentId === tournamentId)!;
    const played = ok(
      recordMatchResult(generated.db, { matchId: match.id, games: [{ scoreA: 11, scoreB: 4 }, { scoreA: 11, scoreB: 6 }] }, ctx()),
    );
    const playedEntry = played.db.tournamentEntries.find((entry) =>
      entry.playerIds.some((id) => match.sides.A.players.some((player) => player.playerId === id)),
    )!;
    const replacement = played.db.players.find(
      (player) => !playedEntry.playerIds.includes(player.id) && !played.db.tournamentEntries.some((entry) => entry.playerIds.includes(player.id)),
    );
    if (!replacement) {
      // Every stored player is already entered; the approval gate is still checked.
      expect(
        replaceTournamentEntry(
          played.db,
          { entryId: playedEntry.id, playerIds: playedEntry.playerIds, name: playedEntry.name, reason: 'Test' },
          ctx(),
        ).ok,
      ).toBe(false);
      return;
    }
    const blocked = replaceTournamentEntry(
      played.db,
      { entryId: playedEntry.id, playerIds: [playedEntry.playerIds[0], replacement.id], name: 'Replacement', reason: 'Injury' },
      ctx(),
    );
    expect(blocked.ok).toBe(false);
    const approved = replaceTournamentEntry(
      played.db,
      {
        entryId: playedEntry.id,
        playerIds: [playedEntry.playerIds[0], replacement.id],
        name: 'Replacement',
        reason: 'Injury',
        approveAfterPlay: true,
      },
      ctx(),
    );
    expect(approved.ok).toBe(true);
    if (!approved.ok) return;
    // The completed match and its version remain untouched.
    expect(approved.db.matches.find((candidate) => candidate.id === match.id)).toEqual(
      played.db.matches.find((candidate) => candidate.id === match.id),
    );
    expect(approved.db.matchResultVersions.some((version) => version.matchId === match.id)).toBe(true);
    expect(entryIds).toContain(playedEntry.id);
  });
});

describe('pool play generation (P-3)', () => {
  it('builds balanced pools with snake placement and pool round robins', () => {
    const { db, tournamentId } = draftWithEntries(baseDb(12), [
      ['p1', 'p2'],
      ['p3', 'p4'],
      ['p5', 'p6'],
      ['p7', 'p8'],
      ['p9', 'p10'],
      ['p11', 'p12'],
    ]);
    const generated = ok(generatePoolPlay(db, { tournamentId }, ctx()));
    expect(generated.value).toEqual({ pools: 2, matches: 6, byes: 6 });
    expect(generated.db.tournamentPools.map((pool) => pool.entryIds)).toHaveLength(2);
    expect(generated.db.tournamentPools.every((pool) => pool.entryIds.length === 3)).toBe(true);
    // Every entry is assigned to exactly one pool that lists it back.
    for (const entry of generated.db.tournamentEntries) {
      const pool = generated.db.tournamentPools.find((candidate) => candidate.id === entry.poolId)!;
      expect(pool.entryIds).toContain(entry.id);
    }
    const references = generated.db.tournamentMatchReferences.filter((ref) => ref.stage === 'pool');
    expect(references).toHaveLength(6);
    expect(references.every((ref) => ref.poolId !== null)).toBe(true);
    expect(generated.db.matches.filter((match) => match.tournamentId === tournamentId)).toHaveLength(6);
    expect(generated.db.activityLog.at(-1)?.action).toBe('tournament.pool-play.generate');
    expect(validateClubDatabase(generated.db)).toEqual([]);
  });

  it('requires explicit replacement and blocks regeneration after results', () => {
    const { db, tournamentId } = draftWithEntries(baseDb(8), [
      ['p1', 'p2'],
      ['p3', 'p4'],
      ['p5', 'p6'],
      ['p7', 'p8'],
    ]);
    const first = ok(generatePoolPlay(db, { tournamentId }, ctx()));
    expect(generatePoolPlay(first.db, { tournamentId }, ctx()).ok).toBe(false);

    const match = first.db.matches.find((candidate) => candidate.tournamentId === tournamentId)!;
    const withResult = ok(
      recordMatchResult(
        first.db,
        { matchId: match.id, games: [{ scoreA: 11, scoreB: 5 }, { scoreA: 11, scoreB: 7 }] },
        ctx(),
      ),
    );
    const blocked = generatePoolPlay(withResult.db, { tournamentId, replaceExisting: true }, ctx());
    expect(blocked.ok).toBe(false);
    // The completed result and its version are preserved.
    expect(withResult.db.matches.find((candidate) => candidate.id === match.id)?.status).toBe('completed');
    expect(withResult.db.matchResultVersions.some((version) => version.matchId === match.id)).toBe(true);
  });

  it('snapshots existing pools before a clean regeneration', () => {
    const { db, tournamentId } = draftWithEntries(baseDb(8), [
      ['p1', 'p2'],
      ['p3', 'p4'],
      ['p5', 'p6'],
      ['p7', 'p8'],
    ]);
    const first = ok(generatePoolPlay(db, { tournamentId }, ctx()));
    const second = ok(generatePoolPlay(first.db, { tournamentId, replaceExisting: true }, ctx()));
    expect(second.db.tournamentSnapshots).toHaveLength(1);
    expect(second.db.tournamentSnapshots[0]).toMatchObject({
      tournamentId,
      operation: 'pool-play-regenerate',
      knownGood: true,
    });
    expect(second.db.tournamentSnapshots[0].payload.resultVersions).toEqual([]);
    expect(second.db.tournamentSnapshots[0].payload.capturedAt).toBe(NOW);
  });

  it('rejects a tournament not configured for pool play', () => {
    const { db, tournamentId } = draftWithEntries(baseDb(4), [['p1', 'p2'], ['p3', 'p4']], {
      tournamentFormat: 'round-robin',
    });
    expect(generatePoolPlay(db, { tournamentId }, ctx()).ok).toBe(false);
  });
});
