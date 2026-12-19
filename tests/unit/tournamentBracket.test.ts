import { beforeEach, describe, expect, it } from 'vitest';
import {
  addTournamentEntry,
  createTournament,
  deleteTournamentSnapshot,
  generateConsolation,
  generateDoubleElimination,
  generateRoundRobin,
  generateSingleElimination,
  generateSwissRound,
  previewTournamentSnapshot,
  pruneTournamentSnapshots,
  resolveTournamentEntryExit,
  restoreTournamentSnapshot,
  scheduleTournamentMatch,
  setTournamentSnapshotPinned,
  tournamentSnapshotProtection,
  type TournamentInput,
} from '../../src/domain/commands/tournaments';
import type { CommandContext, CommandResult } from '../../src/domain/commands/result';
import { correctMatchResult, recordMatchResult } from '../../src/domain/commands/matches';
import type { ClubDatabase, ID } from '../../src/domain/types';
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
    name: 'Bracket Classic',
    date: '2026-12-20',
    startTime: '09:00',
    venueId: null,
    courtIds: [],
    format: 'doubles',
    tournamentFormat: 'single-elimination',
    entryMode: 'fixed-doubles',
    scoring: { mode: 'side-out', targetScore: 11, winByTwo: true, bestOf: 3 },
    notes: '',
    eventId: null,
    ...overrides,
  };
}

function bracketTournament(db: ClubDatabase, entryCount: number, overrides: Partial<TournamentInput> = {}) {
  const created = ok(createTournament(db, tournamentInput(overrides), ctx()));
  let current = created.db;
  const entryIds: ID[] = [];
  const perEntry = (overrides.entryMode ?? 'fixed-doubles') === 'singles' ? 1 : 2;
  for (let index = 0; index < entryCount; index += 1) {
    const added = ok(
      addTournamentEntry(
        current,
        {
          tournamentId: created.value,
          playerIds: Array.from({ length: perEntry }, (_, offset) => `p${index * perEntry + offset + 1}`),
          name: `Team ${index + 1}`,
          seed: index + 1,
        },
        ctx(),
      ),
    );
    current = added.db;
    entryIds.push(added.value);
  }
  return { db: current, tournamentId: created.value, entryIds };
}

function linkedMatch(db: ClubDatabase, referenceMatchId: ID) {
  return db.matches.find((match) => match.id === referenceMatchId)!;
}

function play(db: ClubDatabase, matchId: ID, scores: Array<[number, number]>) {
  return ok(
    recordMatchResult(
      db,
      { matchId, games: scores.map(([scoreA, scoreB]) => ({ scoreA, scoreB })) },
      ctx(),
    ),
  ).db;
}

describe('single-elimination generation (P-6)', () => {
  it('seeds the bracket, gives byes to the highest seeds and never treats a bye as a match', () => {
    const { db, tournamentId, entryIds } = bracketTournament(baseDb(12), 6);
    const generated = ok(generateSingleElimination(db, { tournamentId }, ctx()));
    expect(generated.value).toEqual({ rounds: 3, matches: 2, byes: 2 });
    expect(validateClubDatabase(generated.db)).toEqual([]);

    const references = generated.db.tournamentMatchReferences.filter((ref) => ref.tournamentId === tournamentId);
    // 8-slot bracket: 4 first-round nodes, two byes and two matches.
    const firstRound = references.filter((ref) => ref.round === 1);
    expect(firstRound).toHaveLength(4);
    const byes = firstRound.filter((ref) => (ref.byeEntryId ?? null) !== null);
    expect(byes).toHaveLength(2);
    expect(byes.map((ref) => ref.byeEntryId).sort()).toEqual([entryIds[0], entryIds[1]].sort());
    expect(byes.every((ref) => ref.matchId === null)).toBe(true);
    expect(generated.db.matches.filter((match) => match.tournamentId === tournamentId)).toHaveLength(2);
    // Downstream nodes are not created before their sources resolve.
    expect(references.filter((ref) => ref.round === 2)).toHaveLength(0);
  });

  it('rejects regeneration without confirmation and blocks it after a result', () => {
    const { db, tournamentId } = bracketTournament(baseDb(8), 4);
    const first = ok(generateSingleElimination(db, { tournamentId }, ctx()));
    expect(generateSingleElimination(first.db, { tournamentId }, ctx()).ok).toBe(false);

    const match = first.db.matches.find((candidate) => candidate.tournamentId === tournamentId)!;
    const played = play(first.db, match.id, [[11, 5], [11, 7]]);
    expect(generateSingleElimination(played, { tournamentId, replaceExisting: true }, ctx()).ok).toBe(false);
  });

  it('snapshots the previous bracket before a clean regeneration', () => {
    const { db, tournamentId } = bracketTournament(baseDb(8), 4);
    const first = ok(generateSingleElimination(db, { tournamentId }, ctx()));
    const second = ok(generateSingleElimination(first.db, { tournamentId, replaceExisting: true }, ctx()));
    expect(second.db.tournamentSnapshots).toHaveLength(1);
    expect(second.db.tournamentSnapshots[0]).toMatchObject({
      tournamentId,
      operation: 'single-elimination-regenerate',
      knownGood: true,
    });
    expect(validateClubDatabase(second.db)).toEqual([]);
  });
});

describe('bracket progression', () => {
  it('advances winners round by round and creates the final only when both sources resolve', () => {
    const { db, tournamentId } = bracketTournament(baseDb(8), 4);
    let current = ok(generateSingleElimination(db, { tournamentId }, ctx())).db;
    const roundOne = current.tournamentMatchReferences
      .filter((ref) => ref.tournamentId === tournamentId && ref.round === 1 && ref.matchId !== null)
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
    expect(roundOne).toHaveLength(2);

    current = play(current, roundOne[0].matchId!, [[11, 3], [11, 4]]);
    // A downstream node stays uncreated until both its sources resolve.
    let roundTwo = current.tournamentMatchReferences.filter(
      (ref) => ref.tournamentId === tournamentId && ref.round === 2 && ref.matchId !== null,
    );
    expect(roundTwo).toHaveLength(0);

    current = play(current, roundOne[1].matchId!, [[11, 9], [11, 8]]);
    roundTwo = current.tournamentMatchReferences.filter(
      (ref) => ref.tournamentId === tournamentId && ref.round === 2 && ref.matchId !== null,
    );
    expect(roundTwo).toHaveLength(1);

    // The final is the round-2 match; after completing it the bracket is done.
    current = play(current, roundTwo[0].matchId!, [[11, 6], [11, 2]]);
    const final = current.tournamentMatchReferences.find(
      (ref) => ref.tournamentId === tournamentId && ref.round === 2,
    );
    expect(final).toBeDefined();
    expect(current.matches.find((match) => match.id === final!.matchId)?.status).toBe('completed');
    expect(validateClubDatabase(current)).toEqual([]);
  });

  it('flags a downstream match for host review when an upstream result is corrected', () => {
    const { db, tournamentId } = bracketTournament(baseDb(8), 4);
    let current = ok(generateSingleElimination(db, { tournamentId }, ctx())).db;
    const roundOne = current.tournamentMatchReferences.filter(
      (ref) => ref.tournamentId === tournamentId && ref.round === 1 && ref.matchId !== null,
    );
    current = play(current, roundOne[0].matchId!, [[11, 3], [11, 4]]);
    current = play(current, roundOne[1].matchId!, [[11, 5], [11, 6]]);
    const downstream = current.tournamentMatchReferences.find(
      (ref) => ref.tournamentId === tournamentId && ref.round === 2 && ref.matchId !== null,
    )!;
    expect(linkedMatch(current, downstream.matchId!).reviewRequired).toBe(false);

    const corrected = ok(
      correctMatchResult(current, { matchId: roundOne[0].matchId!, games: [{ scoreA: 4, scoreB: 11 }, { scoreA: 4, scoreB: 11 }], reason: 'Score entry error' }, ctx()),
    ).db;
    const flagged = linkedMatch(corrected, downstream.matchId!);
    expect(flagged.reviewRequired).toBe(true);
    expect(flagged.reviewReason).toMatch(/corrected/);
    // The original result version is preserved.
    expect(corrected.matchResultVersions.filter((version) => version.matchId === roundOne[0].matchId)).toHaveLength(2);
    expect(validateClubDatabase(corrected)).toEqual([]);
  });

  it('is deterministic for identical inputs and round-trips through validation', () => {
    const { db, tournamentId } = bracketTournament(baseDb(10), 5);
    const run = () => {
      counter = 1000;
      return ok(generateSingleElimination(db, { tournamentId }, ctx())).db;
    };
    const first = run();
    const second = run();
    expect(first.matches).toEqual(second.matches);
    expect(first.tournamentMatchReferences).toEqual(second.tournamentMatchReferences);
    expect(validateClubDatabase(first)).toEqual([]);
  });
});

describe('double elimination (DE-1)', () => {
  function playThrough(
    db: ClubDatabase,
    tournamentId: ID,
    options: { losersChampionWinsFinal: boolean },
  ): ClubDatabase {
    let current = db;
    for (let guard = 0; guard < 80; guard += 1) {
      const scheduled = current.matches.filter(
        (match) => match.tournamentId === tournamentId && match.status === 'scheduled',
      );
      if (scheduled.length === 0) break;
      const grandFinal = current.tournamentMatchReferences.find(
        (ref) => ref.tournamentId === tournamentId && ref.stage === 'final' && ref.matchId !== null,
      );
      const next = scheduled[0];
      const isGrandFinal = grandFinal?.matchId === next.id;
      const games =
        isGrandFinal && options.losersChampionWinsFinal
          ? [{ scoreA: 5, scoreB: 11 }, { scoreA: 7, scoreB: 11 }]
          : [{ scoreA: 11, scoreB: 5 }, { scoreA: 11, scoreB: 7 }];
      current = ok(recordMatchResult(current, { matchId: next.id, games }, ctx())).db;
      if (isGrandFinal) break;
    }
    return current;
  }

  it('tracks the losers path and never eliminates on a single loss', () => {
    const { db, tournamentId } = bracketTournament(baseDb(16), 8, { tournamentFormat: 'double-elimination' });
    let current = ok(generateDoubleElimination(db, { tournamentId }, ctx())).db;
    expect(current.matches.filter((match) => match.tournamentId === tournamentId)).toHaveLength(4);

    const wbFirst = current.tournamentMatchReferences
      .filter((ref) => ref.tournamentId === tournamentId && ref.stage === 'winners' && ref.round === 1 && ref.matchId !== null)
      .slice(0, 2);
    for (const ref of wbFirst) current = play(current, ref.matchId!, [[11, 4], [11, 6]]);

    // Both first-round losers drop into the same losers match; neither is out yet.
    const losers = current.tournamentMatchReferences.filter(
      (ref) => ref.tournamentId === tournamentId && ref.stage === 'losers' && ref.matchId !== null,
    );
    expect(losers.length).toBe(1);
    expect(new Set([losers[0].sideEntryIds?.A, losers[0].sideEntryIds?.B])).toEqual(
      new Set(wbFirst.map((ref) => ref.sideEntryIds?.B)),
    );
    const loserMatch = current.matches.find((match) => match.id === losers[0].matchId)!;
    expect(loserMatch.status).toBe('scheduled');
    expect(validateClubDatabase(current)).toEqual([]);
  });

  it('finishes without a reset when the winners-bracket champion wins the Grand Final', () => {
    const { db, tournamentId } = bracketTournament(baseDb(16), 8, { tournamentFormat: 'double-elimination' });
    const generated = ok(generateDoubleElimination(db, { tournamentId }, ctx())).db;
    const finished = playThrough(generated, tournamentId, { losersChampionWinsFinal: false });
    const reset = finished.tournamentMatchReferences.find(
      (ref) => ref.tournamentId === tournamentId && ref.stage === 'grand-final-reset',
    );
    expect(reset).toBeUndefined();
    expect(validateClubDatabase(finished)).toEqual([]);
  });

  it('creates the mandatory Grand Final Reset when the losers-bracket champion wins the first final', () => {
    const { db, tournamentId } = bracketTournament(baseDb(16), 8, { tournamentFormat: 'double-elimination' });
    const generated = ok(generateDoubleElimination(db, { tournamentId }, ctx())).db;
    const finished = playThrough(generated, tournamentId, { losersChampionWinsFinal: true });
    const reset = finished.tournamentMatchReferences.find(
      (ref) => ref.tournamentId === tournamentId && ref.stage === 'grand-final-reset',
    );
    expect(reset).toBeDefined();
    expect(reset!.matchId).not.toBeNull();
    const resetMatch = finished.matches.find((match) => match.id === reset!.matchId)!;
    expect(resetMatch.status).toBe('scheduled');
    // Both final participants meet again in the reset.
    const grandFinal = finished.tournamentMatchReferences.find(
      (ref) => ref.tournamentId === tournamentId && ref.stage === 'final',
    )!;
    const finalMatch = finished.matches.find((match) => match.id === grandFinal.matchId)!;
    const finalPlayers = new Set(
      [...finalMatch.sides.A.players, ...finalMatch.sides.B.players].map((player) => player.playerId),
    );
    const resetPlayers = [...resetMatch.sides.A.players, ...resetMatch.sides.B.players].map((player) => player.playerId);
    expect(resetPlayers.every((playerId) => finalPlayers.has(playerId))).toBe(true);

    const afterReset = play(finished, resetMatch.id, [[11, 8], [11, 9]]);
    expect(validateClubDatabase(afterReset)).toEqual([]);
  });
});

describe('Swiss rounds (SW-1–SW-3)', () => {
  function swissTournament(entryCount: number) {
    return bracketTournament(baseDb(entryCount), entryCount, {
      format: 'singles',
      entryMode: 'singles',
      tournamentFormat: 'swiss',
    });
  }

  it('generates rounds with an explicit bye, re-ranks after results and stops at the configured count', () => {
    const { db, tournamentId } = swissTournament(5);
    let current = db;
    for (let round = 1; round <= 3; round += 1) {
      const generated = ok(generateSwissRound(current, { tournamentId }, ctx()));
      expect(generated.value.round).toBe(round);
      expect(generated.value.roundsConfigured).toBe(3);
      expect(generated.value.matches).toBe(2);
      expect(generated.value.byeEntryId).not.toBeNull();
      current = generated.db;
      // The bye is an explicit record, never a played match.
      const bye = current.tournamentMatchReferences.find(
        (ref) => ref.tournamentId === tournamentId && ref.stage === 'swiss' && ref.round === round && ref.matchId === null,
      )!;
      expect(bye.byeEntryId).toBe(generated.value.byeEntryId);
      expect(validateClubDatabase(current)).toEqual([]);

      // Incomplete round blocks the next one.
      if (round < 3) expect(generateSwissRound(current, { tournamentId }, ctx()).ok).toBe(false);
      const scheduled = current.matches.filter(
        (match) => match.tournamentId === tournamentId && match.status === 'scheduled',
      );
      for (const match of scheduled) current = play(current, match.id, [[11, 4], [11, 6]]);
      // Swiss results never materialize a phantom championship bracket.
      expect(
        current.tournamentMatchReferences.some(
          (ref) => ref.tournamentId === tournamentId && ref.stage === 'winners',
        ),
      ).toBe(false);
    }
    expect(generateSwissRound(current, { tournamentId }, ctx()).ok).toBe(false);
  });

  it('gives the bye to the lowest-ranked participant without one', () => {
    const { db, tournamentId } = swissTournament(5);
    const first = ok(generateSwissRound(db, { tournamentId }, ctx()));
    // Round 1 ranks by original seed: seed 5 gets the bye.
    expect(first.value.byeEntryId).toBe(first.db.tournamentEntries[4].id);
    let current = first.db;
    for (const match of current.matches.filter((candidate) => candidate.tournamentId === tournamentId)) {
      current = play(current, match.id, [[11, 4], [11, 6]]);
    }
    const second = ok(generateSwissRound(current, { tournamentId }, ctx()));
    expect(second.value.byeEntryId).not.toBe(first.value.byeEntryId);
  });
});

describe('consolation (C-1)', () => {
  it('builds a single-elimination path for eliminated entries without touching the championship', () => {
    const { db, tournamentId } = bracketTournament(baseDb(8), 4);
    let current = ok(generateSingleElimination(db, { tournamentId }, ctx())).db;
    const semifinals = current.tournamentMatchReferences.filter(
      (ref) => ref.tournamentId === tournamentId && ref.stage === 'winners' && ref.round === 1 && ref.matchId !== null,
    );
    for (const reference of semifinals) current = play(current, reference.matchId!, [[11, 4], [11, 6]]);
    const eliminated = semifinals.map((reference) => reference.sideEntryIds!.B);
    const championshipBefore = current.matches.filter((match) => match.tournamentId === tournamentId);

    const generated = ok(
      generateConsolation(current, { tournamentId, entryIds: eliminated, entryStage: 'winners' }, ctx()),
    );
    expect(generated.value.entries).toBe(2);
    expect(generated.value.matches).toBe(1);
    const tournament = generated.db.tournaments.find((candidate) => candidate.id === tournamentId)!;
    expect(tournament.qualificationRules).toMatchObject({
      consolationEnabled: true,
      consolationEntryStage: 'winners',
    });
    expect([...(tournament.qualificationRules.consolationEntryIds ?? [])].sort()).toEqual([...eliminated].sort());
    const consolation = generated.db.tournamentMatchReferences.filter(
      (ref) => ref.tournamentId === tournamentId && ref.stage === 'consolation' && ref.matchId !== null,
    );
    expect(consolation).toHaveLength(1);
    // Championship matches are preserved unchanged.
    for (const match of championshipBefore) {
      expect(generated.db.matches.find((candidate) => candidate.id === match.id)).toEqual(match);
    }
    expect(validateClubDatabase(generated.db)).toEqual([]);
  });

  it('rejects entries that are still alive in the championship path', () => {
    const { db, tournamentId } = bracketTournament(baseDb(8), 4);
    const generated = ok(generateSingleElimination(db, { tournamentId }, ctx())).db;
    const winners = generated.tournamentMatchReferences
      .filter((ref) => ref.tournamentId === tournamentId && ref.matchId !== null)
      .slice(0, 2)
      .map((ref) => ref.sideEntryIds!.A);
    const result = generateConsolation(generated, { tournamentId, entryIds: winners, entryStage: 'winners' }, ctx());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues[0].message).toMatch(/not been eliminated/);
  });
});

describe('rest-aware tournament scheduling (SC-1–SC-3)', () => {
  it('requires both rest rules and allows only an audited emergency override', () => {
    const { db, tournamentId } = bracketTournament(baseDb(4), 4, {
      tournamentFormat: 'round-robin',
      format: 'singles',
      entryMode: 'singles',
    });
    const generated = ok(generateRoundRobin(db, { tournamentId }, ctx())).db;
    const first = generated.matches.find((match) => match.tournamentId === tournamentId)!;
    let current = play(generated, first.id, [[11, 4], [11, 6]]);
    const targetPlayer = first.sides.B.players[0].playerId;

    const nextForTarget = current.matches.find(
      (match) =>
        match.tournamentId === tournamentId &&
        match.status === 'scheduled' &&
        [...match.sides.A.players, ...match.sides.B.players].some((player) => player.playerId === targetPlayer),
    )!;
    const tooSoon = scheduleTournamentMatch(
      current,
      { matchId: nextForTarget.id, courtId: null, scheduledOrder: 10, scheduledStartAt: '2026-12-18T10:10:00.000Z' },
      ctx(),
    );
    expect(tooSoon.ok).toBe(false);
    if (!tooSoon.ok) expect(tooSoon.issues.some((issue) => issue.path === 'rest')).toBe(true);

    const overridden = ok(
      scheduleTournamentMatch(
        current,
        {
          matchId: nextForTarget.id,
          courtId: null,
          scheduledOrder: 10,
          scheduledStartAt: '2026-12-18T10:10:00.000Z',
          restOverrideReason: 'Emergency court reassignment',
          restOverrideActor: 'Host',
        },
        ctx(),
      ),
    );
    expect(overridden.db.activityLog.at(-1)?.action).toBe('tournament.schedule.rest-override');
    current = overridden.db;

    // Another complete match intervenes and the gap exceeds 15 minutes.
    const other = current.matches.find(
      (match) =>
        match.tournamentId === tournamentId &&
        match.status === 'scheduled' &&
        ![...match.sides.A.players, ...match.sides.B.players].some((player) => player.playerId === targetPlayer),
    )!;
    let idCounter = 1000;
    current = ok(
      recordMatchResult(
        current,
        { matchId: other.id, games: [{ scoreA: 11, scoreB: 5 }, { scoreA: 11, scoreB: 7 }] },
        { now: '2026-12-18T10:01:00.000Z', createId: () => `rest-id-${++idCounter}` },
      ),
    ).db;
    const remainingForTarget = current.matches.find(
      (match) =>
        match.tournamentId === tournamentId &&
        match.status === 'scheduled' &&
        [...match.sides.A.players, ...match.sides.B.players].some((player) => player.playerId === targetPlayer),
    )!;
    const participants = new Set(
      [...remainingForTarget.sides.A.players, ...remainingForTarget.sides.B.players].map((player) => player.playerId),
    );
    const third = current.matches.find(
      (match) =>
        match.tournamentId === tournamentId &&
        match.id !== remainingForTarget.id &&
        match.status === 'scheduled' &&
        ![...match.sides.A.players, ...match.sides.B.players].some((player) => participants.has(player.playerId)),
    )!;
    current = ok(
      recordMatchResult(
        current,
        { matchId: third.id, games: [{ scoreA: 11, scoreB: 5 }, { scoreA: 11, scoreB: 7 }] },
        { now: '2026-12-18T10:20:00.000Z', createId: () => `rest-id-${++idCounter}` },
      ),
    ).db;
    const allowed = scheduleTournamentMatch(
      current,
      { matchId: remainingForTarget.id, courtId: null, scheduledOrder: 30, scheduledStartAt: '2026-12-18T11:00:00.000Z' },
      ctx(),
    );
    expect(allowed.ok, allowed.ok ? '' : allowed.issues.map((issue) => `${issue.path}: ${issue.message}`).join('; ')).toBe(true);
    if (allowed.ok) expect(validateClubDatabase(allowed.db)).toEqual([]);
  });
});

describe('tournament entry exit resolution (O-3)', () => {
  it('resolves unplayed matches as administrative forfeits and preserves completed results', () => {
    const { db, tournamentId } = bracketTournament(baseDb(8), 4);
    let current = ok(generateSingleElimination(db, { tournamentId }, ctx())).db;
    const references = current.tournamentMatchReferences.filter(
      (ref) => ref.tournamentId === tournamentId && ref.matchId !== null,
    );
    current = play(current, references[0].matchId!, [[11, 4], [11, 6]]);
    const completedBefore = current.matches.find((match) => match.id === references[0].matchId)!;
    const exitingEntryId = references[1].sideEntryIds!.A;
    const exitingEntry = current.tournamentEntries.find((entry) => entry.id === exitingEntryId)!;
    const expectedWinner = references[1].sideEntryIds!.A === exitingEntryId ? 'B' : 'A';

    const result = ok(
      resolveTournamentEntryExit(
        current,
        { entryId: exitingEntryId, status: 'withdrawn', reason: 'Injury', actor: 'Host' },
        ctx(),
      ),
    );
    expect(result.value.forfeits).toBe(1);
    // The already completed match is byte-identical.
    expect(result.db.matches.find((match) => match.id === completedBefore.id)).toEqual(completedBefore);
    const forfeit = result.db.matches.find(
      (match) => match.tournamentId === tournamentId && match.resultKind === 'forfeit',
    )!;
    expect(forfeit).toMatchObject({ status: 'completed', resultKind: 'forfeit', winner: expectedWinner });
    expect(forfeit.ratingEligibility.eligible).toBe(false);
    expect(forfeit.games.every((game) => (game.scoreA === 0 && game.scoreB === 11) || (game.scoreA === 11 && game.scoreB === 0))).toBe(true);
    expect(result.db.tournamentEntries.find((entry) => entry.id === exitingEntryId)).toMatchObject({
      status: 'withdrawn',
      name: exitingEntry.name,
    });
    expect(result.db.tournamentSnapshots.at(-1)?.operation).toBe('entry-withdrawn-resolve');
    expect(result.db.ratingApplications).toEqual([]);
    expect(validateClubDatabase(result.db)).toEqual([]);
  });
});

describe('tournament snapshots (SN-1–SN-3)', () => {
  function withSnapshot() {
    const { db, tournamentId } = bracketTournament(baseDb(8), 4);
    const first = ok(generateSingleElimination(db, { tournamentId }, ctx()));
    const second = ok(generateSingleElimination(first.db, { tournamentId, replaceExisting: true }, ctx()));
    return { db: second.db, tournamentId, snapshot: second.db.tournamentSnapshots[0], first };
  }

  it('pins and unpins snapshots and refuses unconfirmed deletion', () => {
    const { db, snapshot } = withSnapshot();
    const pinned = ok(setTournamentSnapshotPinned(db, { snapshotId: snapshot.id, pinned: true }, ctx()));
    expect(pinned.db.tournamentSnapshots[0].pinned).toBe(true);
    expect(deleteTournamentSnapshot(pinned.db, { snapshotId: snapshot.id, confirm: false }, ctx()).ok).toBe(false);
    // Known-good snapshots stay protected from manual deletion too.
    expect(deleteTournamentSnapshot(pinned.db, { snapshotId: snapshot.id, confirm: true }, ctx()).ok).toBe(false);
    const unpinned = ok(setTournamentSnapshotPinned(pinned.db, { snapshotId: snapshot.id, pinned: false }, ctx()));
    expect(unpinned.db.tournamentSnapshots[0].pinned).toBe(false);
    expect(unpinned.db.activityLog.at(-1)?.action).toBe('tournament.snapshot.unpin');
  });

  it('applies the exact retention guards and prunes only unprotected snapshots', () => {
    const { db, snapshot } = withSnapshot();
    const oldTimestamp = '2025-01-01T00:00:00.000Z';
    const many = Array.from({ length: 55 }, (_, index) => ({
      ...snapshot,
      id: `snap-${String(index).padStart(3, '0')}`,
      timestamp: oldTimestamp,
      pinned: false,
      knownGood: false,
    }));
    const crafted = { ...db, tournamentSnapshots: many };
    // Deterministic tie order by ID: the 50 latest are protected.
    expect(tournamentSnapshotProtection(crafted, many[54], NOW).protected).toBe(true);
    expect(tournamentSnapshotProtection(crafted, many[0], NOW).protected).toBe(false);
    const pruned = ok(pruneTournamentSnapshots(crafted, { tournamentId: snapshot.tournamentId }, ctx()));
    expect(pruned.value).toEqual({ deleted: 5, kept: 50 });
    expect(pruned.db.tournamentSnapshots).toHaveLength(50);
    expect(pruned.db.activityLog.at(-1)?.action).toBe('tournament.snapshot.prune');
  });

  it('previews and atomically restores a snapshot, preserving the pre-restore state as recovery', () => {
    const { db, tournamentId, snapshot, first } = withSnapshot();
    const match = db.matches.find((candidate) => candidate.tournamentId === tournamentId)!;
    const played = play(db, match.id, [[11, 4], [11, 6]]);
    expect(played.matches.find((candidate) => candidate.id === match.id)?.status).toBe('completed');

    const preview = previewTournamentSnapshot(played, snapshot.id)!;
    expect(preview).toMatchObject({ tournamentName: 'Bracket Classic', validationIssues: [] });
    expect(restoreTournamentSnapshot(played, { snapshotId: snapshot.id, confirm: false }, ctx()).ok).toBe(false);

    const restored = ok(restoreTournamentSnapshot(played, { snapshotId: snapshot.id, confirm: true }, ctx()));
    // The pre-restore result and its version are gone; the snapshotted fixtures are back.
    expect(restored.db.matches.find((candidate) => candidate.id === match.id)).toBeUndefined();
    expect(restored.db.matchResultVersions.some((version) => version.matchId === match.id)).toBe(false);
    expect(restored.db.matches.filter((candidate) => candidate.tournamentId === tournamentId)).toEqual(
      first.db.matches.filter((candidate) => candidate.tournamentId === tournamentId),
    );
    // Recovery snapshot preserves the pre-restore state for rollback.
    const recovery = restored.db.tournamentSnapshots.find((candidate) => candidate.operation === 'restore-recovery')!;
    expect(recovery).toBeDefined();
    expect(recovery.payload.matches.some((candidate) => candidate.id === match.id)).toBe(true);
    expect(validateClubDatabase(restored.db)).toEqual([]);
  });
});
