import { beforeEach, describe, expect, it } from 'vitest';
import {
  addTournamentEntry,
  configurePoolQualification,
  createTournament,
  generateChampionshipStage,
  generatePoolPlay,
  qualifyPoolEntries,
  resolvePoolTie,
  type TournamentInput,
} from '../../src/domain/commands/tournaments';
import { recordAdministrativeResult, recordMatchResult } from '../../src/domain/commands/matches';
import type { CommandContext, CommandResult } from '../../src/domain/commands/result';
import { derivePoolStandings } from '../../src/domain/projections/tournamentStandings';
import type { ClubDatabase, ScoringConfig } from '../../src/domain/types';
import { validateClubDatabase } from '../../src/domain/validation';
import { addPlayer, freshDb } from './helpers/playerFixtures';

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

function poolDb(players: number): ClubDatabase {
  const db = freshDb();
  for (let index = 1; index <= players; index += 1) {
    addPlayer(db, `p${index}`, { fullName: `Player ${index}` });
  }
  return db;
}

function tournamentInput(overrides: Partial<TournamentInput> = {}): TournamentInput {
  return {
    name: 'Pool Classic',
    date: '2026-12-20',
    startTime: '09:00',
    venueId: null,
    courtIds: [],
    format: 'singles',
    tournamentFormat: 'pool-play',
    entryMode: 'singles',
    scoring: SCORING,
    notes: '',
    eventId: null,
    ...overrides,
  };
}

function poolTournament(players: number, overrides: Partial<TournamentInput> = {}) {
  let db = poolDb(players);
  const created = ok(createTournament(db, tournamentInput(overrides), ctx()));
  db = created.db;
  const tournamentId = created.value;
  for (let index = 1; index <= players; index += 1) {
    const added = ok(
      addTournamentEntry(db, { tournamentId, playerIds: [`p${index}`], name: `Entry ${index}`, seed: index }, ctx()),
    );
    db = added.db;
  }
  const generated = ok(generatePoolPlay(db, { tournamentId }, ctx()));
  return { db: generated.db, tournamentId };
}

/** Records an administrative win for `winnerEntryId` in every pool fixture. */
function playPoolsByRank(db: ClubDatabase, tournamentId: string): ClubDatabase {
  let current = db;
  const pools = current.tournamentPools
    .filter((pool) => pool.tournamentId === tournamentId)
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  for (const pool of pools) {
    const rank = new Map(pool.entryIds.map((entryId, index) => [entryId, index]));
    const references = current.tournamentMatchReferences.filter(
      (reference) => reference.tournamentId === tournamentId && reference.stage === 'pool' && reference.poolId === pool.id,
    );
    for (const reference of references) {
      if (reference.matchId === null) continue;
      const a = reference.sideEntryIds?.A ?? (reference.slotA.type === 'entrant' ? reference.slotA.entryId : null);
      const b = reference.sideEntryIds?.B ?? (reference.slotB.type === 'entrant' ? reference.slotB.entryId : null);
      if (!a || !b) continue;
      const winner = (rank.get(a) ?? 0) <= (rank.get(b) ?? 0) ? 'A' : 'B';
      const match = current.matches.find((candidate) => candidate.id === reference.matchId)!;
      const result = ok(
        recordAdministrativeResult(
          current,
          { matchId: match.id, resultKind: 'forfeit', winner, reason: 'Test pool result', actor: 'Host' },
          ctx(),
        ),
      );
      current = result.db;
    }
  }
  return current;
}

describe('pool qualification and championship (P-4, P-5)', () => {
  it('requires an explicit advancing count instead of inferring one', () => {
    const { db, tournamentId } = poolTournament(6);
    const result = qualifyPoolEntries(db, { tournamentId }, ctx());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues[0].message).toContain('Configure how many entries advance');
  });

  it('derives per-pool standings from completed pool matches and persists qualifiers', () => {
    const { db, tournamentId } = poolTournament(6);
    const played = playPoolsByRank(db, tournamentId);
    const standings = derivePoolStandings(played, tournamentId)!;
    expect(standings).toHaveLength(2);
    for (const group of standings) {
      expect(group.resolved).toBe(true);
      expect(group.rows.map((row) => row.wins)).toEqual([2, 1, 0]);
      expect(group.rows.map((row) => row.position)).toEqual([1, 2, 3]);
      expect(group.ties).toEqual([]);
    }

    const configured = ok(
      configurePoolQualification(
        played,
        { tournamentId, poolAdvancePerPool: 2, championshipFormat: 'single-elimination' },
        ctx(),
      ),
    );
    const qualified = ok(qualifyPoolEntries(configured.db, { tournamentId }, ctx()));
    expect(qualified.value.qualifiedEntryIds).toHaveLength(4);
    const tournament = qualified.db.tournaments.find((candidate) => candidate.id === tournamentId)!;
    expect(tournament.qualificationRules.qualifiedEntryIds).toEqual(qualified.value.qualifiedEntryIds);
    expect(validateClubDatabase(qualified.db)).toEqual([]);
  });

  it('blocks qualification while a pool match is unresolved', () => {
    const { db, tournamentId } = poolTournament(6);
    const configured = ok(
      configurePoolQualification(
        db,
        { tournamentId, poolAdvancePerPool: 2, championshipFormat: 'single-elimination' },
        ctx(),
      ),
    );
    const result = qualifyPoolEntries(configured.db, { tournamentId }, ctx());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues[0].message).toContain('must be completed or void');
  });

  it('never auto-qualifies a tied team and accepts an explicit host resolution', () => {
    // Three entries, one pool, a full three-way cycle so every entry is 1-1 with equal totals.
    let db = poolDb(3);
    const created = ok(createTournament(db, tournamentInput(), ctx()));
    db = created.db;
    const tournamentId = created.value;
    for (let index = 1; index <= 3; index += 1) {
      const added = ok(
        addTournamentEntry(db, { tournamentId, playerIds: [`p${index}`], name: `Entry ${index}`, seed: index }, ctx()),
      );
      db = added.db;
    }
    db = ok(generatePoolPlay(db, { tournamentId }, ctx())).db;
    // Cycle: Entry 1 beats 2, Entry 2 beats 3, Entry 3 beats 1, all 11-5 / 11-5.
    const order: Array<[number, number]> = [
      [1, 2],
      [2, 3],
      [3, 1],
    ];
    for (const [winner, loser] of order) {
      const target = db.tournamentMatchReferences.find((candidate) => {
        if (candidate.stage !== 'pool' || candidate.matchId === null) return false;
        const sideIds = [
          candidate.sideEntryIds?.A ?? (candidate.slotA.type === 'entrant' ? candidate.slotA.entryId : undefined),
          candidate.sideEntryIds?.B ?? (candidate.slotB.type === 'entrant' ? candidate.slotB.entryId : undefined),
        ];
        const names = sideIds.map((entryId) => db.tournamentEntries.find((entry) => entry.id === entryId)?.name);
        return names.includes(`Entry ${winner}`) && names.includes(`Entry ${loser}`);
      });
      expect(target).toBeTruthy();
      const sideAId =
        target!.sideEntryIds?.A ?? (target!.slotA.type === 'entrant' ? target!.slotA.entryId : undefined);
      const winnerSide =
        db.tournamentEntries.find((entry) => entry.id === sideAId)?.name === `Entry ${winner}` ? 'A' : 'B';
      const played = ok(
        recordMatchResult(
          db,
          {
            matchId: target!.matchId!,
            games: winnerSide === 'A'
              ? [{ scoreA: 11, scoreB: 5 }, { scoreA: 11, scoreB: 5 }]
              : [{ scoreA: 5, scoreB: 11 }, { scoreA: 5, scoreB: 11 }],
          },
          ctx(),
        ),
      );
      db = played.db;
    }
    const standings = derivePoolStandings(db, tournamentId)!;
    expect(standings[0].ties).toHaveLength(1);
    expect(standings[0].rows.every((row) => row.wins === 1)).toBe(true);

    const configured = ok(
      configurePoolQualification(db, { tournamentId, poolAdvancePerPool: 1, championshipFormat: 'single-elimination' }, ctx()),
    );
    const blocked = qualifyPoolEntries(configured.db, { tournamentId }, ctx());
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.issues[0].message).toContain('unresolved tie');

    const pool = configured.db.tournamentPools.find((candidate) => candidate.tournamentId === tournamentId)!;
    const chosen = standings[0].rows[1].entryId;
    const resolved = ok(
      resolvePoolTie(
        configured.db,
        { tournamentId, poolId: pool.id, advancingEntryIds: [chosen], reason: 'Host decision after review', actor: 'Host' },
        ctx(),
      ),
    );
    const qualified = ok(qualifyPoolEntries(resolved.db, { tournamentId }, ctx()));
    expect(qualified.value.qualifiedEntryIds).toEqual([chosen]);
  });

  it('generates a single-elimination championship from qualified entries and advances it', () => {
    const { db, tournamentId } = poolTournament(6);
    const played = playPoolsByRank(db, tournamentId);
    const configured = ok(
      configurePoolQualification(
        played,
        { tournamentId, poolAdvancePerPool: 2, championshipFormat: 'single-elimination' },
        ctx(),
      ),
    );
    const qualified = ok(qualifyPoolEntries(configured.db, { tournamentId }, ctx()));
    const generated = ok(generateChampionshipStage(qualified.db, { tournamentId }, ctx()));
    const firstRound = generated.db.tournamentMatchReferences.filter(
      (reference) => reference.tournamentId === tournamentId && reference.stage === 'championship' && reference.round === 1,
    );
    expect(firstRound).toHaveLength(2);
    expect(firstRound.every((reference) => reference.matchId !== null)).toBe(true);

    // Complete both semifinals administratively; the final must materialize.
    let current = generated.db;
    for (const reference of firstRound) {
      current = ok(
        recordAdministrativeResult(
          current,
          { matchId: reference.matchId!, resultKind: 'forfeit', winner: 'A', reason: 'Test semifinal', actor: 'Host' },
          ctx(),
        ),
      ).db;
    }
    const final = current.tournamentMatchReferences.find(
      (reference) => reference.tournamentId === tournamentId && reference.stage === 'championship' && reference.round === 2,
    );
    expect(final).toBeTruthy();
    expect(final!.matchId).not.toBeNull();
    const finalMatch = current.matches.find((match) => match.id === final!.matchId)!;
    expect(finalMatch.sides.A.label).toBeTruthy();
    expect(validateClubDatabase(current)).toEqual([]);
  });

  it('generates every round-robin championship fixture', () => {
    const { db, tournamentId } = poolTournament(6);
    const played = playPoolsByRank(db, tournamentId);
    const configured = ok(
      configurePoolQualification(
        played,
        { tournamentId, poolAdvancePerPool: 2, championshipFormat: 'round-robin' },
        ctx(),
      ),
    );
    const qualified = ok(qualifyPoolEntries(configured.db, { tournamentId }, ctx()));
    const generated = ok(generateChampionshipStage(qualified.db, { tournamentId }, ctx()));
    const fixtures = generated.db.tournamentMatchReferences.filter(
      (reference) => reference.tournamentId === tournamentId && reference.stage === 'championship',
    );
    // Four qualified entries: 4 * 3 / 2 = 6 fixtures.
    expect(fixtures).toHaveLength(6);
    expect(generated.value).toMatchObject({ format: 'round-robin', entries: 4, matches: 6 });
  });

  it('blocks championship generation without qualified entries', () => {
    const { db, tournamentId } = poolTournament(6);
    const result = generateChampionshipStage(db, { tournamentId }, ctx());
    expect(result.ok).toBe(false);
  });
});
