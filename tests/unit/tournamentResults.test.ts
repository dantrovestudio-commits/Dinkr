import { beforeEach, describe, expect, it } from 'vitest';
import { createMatch, recordMatchResult, startMatch, voidMatch } from '../../src/domain/commands/matches';
import {
  addTournamentEntry,
  createTournament,
  generateRoundRobin,
  scheduleTournamentMatch,
  type TournamentInput,
} from '../../src/domain/commands/tournaments';
import type { CommandContext, CommandResult } from '../../src/domain/commands/result';
import { deriveTournamentStandings } from '../../src/domain/projections/tournamentStandings';
import type { ClubDatabase, Match, MatchFormat, ScoringConfig, TournamentEntryMode } from '../../src/domain/types';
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

function club(): ClubDatabase {
  const db = freshDb();
  for (let index = 1; index <= 8; index += 1) addPlayer(db, `p${index}`, { fullName: `Player ${index}` });
  db.venues.push({ id: 'v1', name: 'Riverside', address: '', notes: '', active: true, createdAt: NOW, updatedAt: NOW });
  db.courts.push(
    { id: 'c1', venueId: 'v1', name: 'Court 1', sortOrder: 1, active: true, createdAt: NOW, updatedAt: NOW },
    { id: 'c2', venueId: 'v1', name: 'Court 2', sortOrder: 2, active: true, createdAt: NOW, updatedAt: NOW },
  );
  db.settings.venueIds = ['v1'];
  db.settings.courtIds = ['c1', 'c2'];
  return db;
}

function tournamentInput(entryMode: TournamentEntryMode): TournamentInput {
  return {
    name: 'Round Robin Cup',
    date: '2026-12-20',
    startTime: '09:00',
    venueId: 'v1',
    courtIds: ['c1', 'c2'],
    format: (entryMode === 'singles' ? 'singles' : 'doubles') as MatchFormat,
    tournamentFormat: 'round-robin',
    entryMode,
    scoring: SCORING,
    notes: '',
    eventId: null,
  };
}

function generatedTournament(
  entryMode: TournamentEntryMode,
  playerGroups: string[][],
): { db: ClubDatabase; tournamentId: string } {
  const created = ok(createTournament(club(), tournamentInput(entryMode), ctx()));
  let db = created.db;
  playerGroups.forEach((playerIds, index) => {
    db = ok(
      addTournamentEntry(db, { tournamentId: created.value, playerIds, name: `Team ${index + 1}`, seed: null }, ctx()),
    ).db;
  });
  db = ok(generateRoundRobin(db, { tournamentId: created.value }, ctx())).db;
  return { db, tournamentId: created.value };
}

function doublesTournament(): { db: ClubDatabase; tournamentId: string } {
  return generatedTournament('fixed-doubles', [
    ['p1', 'p2'],
    ['p3', 'p4'],
    ['p5', 'p6'],
    ['p7', 'p8'],
  ]);
}

function matchBetween(db: ClubDatabase, tournamentId: string, nameA: string, nameB: string): Match {
  const entryName = (entryId: string) => db.tournamentEntries.find((entry) => entry.id === entryId)?.name ?? entryId;
  const reference = db.tournamentMatchReferences.find((candidate) => {
    if (candidate.tournamentId !== tournamentId || candidate.stage !== 'round-robin') return false;
    const a = candidate.slotA.type === 'entrant' ? entryName(candidate.slotA.entryId) : '';
    const b = candidate.slotB.type === 'entrant' ? entryName(candidate.slotB.entryId) : '';
    return (a === nameA && b === nameB) || (a === nameB && b === nameA);
  });
  if (!reference) throw new Error(`No round-robin match between ${nameA} and ${nameB}`);
  const match = db.matches.find((candidate) => candidate.id === reference.matchId);
  if (!match) throw new Error('Reference has no match record');
  return match;
}

/** Records a two-game win for `winnerName`, with the given losing points. */
function playWinner(
  db: ClubDatabase,
  tournamentId: string,
  winnerName: string,
  loserName: string,
  loserPoints: number[] = [5, 7],
): ClubDatabase {
  const match = matchBetween(db, tournamentId, winnerName, loserName);
  const winnerIsA = match.sides.A.label === winnerName;
  const games = loserPoints.map((points) =>
    winnerIsA ? { scoreA: 11, scoreB: points } : { scoreA: points, scoreB: 11 },
  );
  return ok(recordMatchResult(db, { matchId: match.id, games }, ctx())).db;
}

describe('match result recording (M9.3)', () => {
  it('records a valid result, creates the version and completes the match', () => {
    const { db, tournamentId } = doublesTournament();
    const match = matchBetween(db, tournamentId, 'Team 1', 'Team 2');
    const winnerSide = match.sides.A.label === 'Team 1' ? 'A' : 'B';
    const games = winnerSide === 'A' ? [{ scoreA: 11, scoreB: 5 }, { scoreA: 11, scoreB: 7 }] : [{ scoreA: 5, scoreB: 11 }, { scoreA: 7, scoreB: 11 }];

    const recorded = ok(recordMatchResult(db, { matchId: match.id, games }, ctx()));
    const updated = recorded.db.matches.find((candidate) => candidate.id === match.id)!;
    expect(updated.status).toBe('completed');
    expect(updated.winner).toBe(winnerSide);
    expect(updated.games).toHaveLength(2);
    expect(updated.resultVersion).toBe(1);
    expect(updated.completedAt).toBe(NOW);
    expect(recorded.db.matchResultVersions.at(-1)).toMatchObject({ matchId: match.id, version: 1, winner: winnerSide });
    expect(recorded.db.activityLog.at(-1)?.action).toBe('match.result-record');
    // The round-robin reference still points at the same match and no rating was applied.
    expect(recorded.db.tournamentMatchReferences.some((reference) => reference.matchId === match.id)).toBe(true);
    expect(recorded.db.ratingApplications).toHaveLength(0);
    expect(validateClubDatabase(recorded.db)).toEqual([]);
  });

  it('accepts a three-game result', () => {
    const { db, tournamentId } = doublesTournament();
    const match = matchBetween(db, tournamentId, 'Team 1', 'Team 2');
    const winnerIsA = match.sides.A.label === 'Team 1';
    const scores = winnerIsA ? [[11, 5], [5, 11], [11, 9]] : [[5, 11], [11, 5], [9, 11]];
    const games = scores.map(([scoreA, scoreB]) => ({ scoreA, scoreB }));
    const recorded = ok(recordMatchResult(db, { matchId: match.id, games }, ctx()));
    expect(recorded.db.matches.find((candidate) => candidate.id === match.id)?.winner).toBe(winnerIsA ? 'A' : 'B');
  });

  it('rejects invalid scores without changing the database', () => {
    const { db, tournamentId } = doublesTournament();
    const match = matchBetween(db, tournamentId, 'Team 1', 'Team 2');
    const before = JSON.stringify(db);
    const invalid = [
      [],
      [{ scoreA: 10, scoreB: 9 }, { scoreA: 11, scoreB: 5 }],
      [{ scoreA: 11, scoreB: 10 }, { scoreA: 11, scoreB: 5 }],
      [{ scoreA: 11, scoreB: 11 }],
      [{ scoreA: -1, scoreB: 11 }],
      [{ scoreA: 11.5, scoreB: 5 }],
      [{ scoreA: 11, scoreB: 5 }],
      [{ scoreA: 11, scoreB: 5 }, { scoreA: 5, scoreB: 11 }, { scoreA: 11, scoreB: 9 }, { scoreA: 11, scoreB: 9 }],
      [{ scoreA: 11, scoreB: 5 }, { scoreA: 11, scoreB: 5 }, { scoreA: 11, scoreB: 5 }],
    ];
    for (const games of invalid) {
      expect(recordMatchResult(db, { matchId: match.id, games }, ctx()).ok, JSON.stringify(games)).toBe(false);
    }
    expect(JSON.stringify(db)).toBe(before);
  });

  it('rejects missing matches, wrong states, non-tournament matches and duplicates', () => {
    const { db, tournamentId } = doublesTournament();
    const match = matchBetween(db, tournamentId, 'Team 1', 'Team 2');
    expect(recordMatchResult(db, { matchId: 'missing', games: [{ scoreA: 11, scoreB: 5 }] }, ctx()).ok).toBe(false);

    const started = ok(startMatch(db, { matchId: match.id, firstServer: 'A' }, ctx()));
    expect(recordMatchResult(started.db, { matchId: match.id, games: [{ scoreA: 11, scoreB: 5 }, { scoreA: 11, scoreB: 5 }] }, ctx()).ok).toBe(false);

    const other = matchBetween(db, tournamentId, 'Team 1', 'Team 3');
    const voided = ok(voidMatch(db, { matchId: other.id, reason: 'Test' }, ctx()));
    expect(recordMatchResult(voided.db, { matchId: other.id, games: [{ scoreA: 11, scoreB: 5 }, { scoreA: 11, scoreB: 5 }] }, ctx()).ok).toBe(false);

    const standalone = ok(
      createMatch(db, { format: 'singles', sideA: ['p1'], sideB: ['p2'], scoring: SCORING }, ctx()),
    );
    expect(
      recordMatchResult(standalone.db, { matchId: standalone.value, games: [{ scoreA: 11, scoreB: 5 }, { scoreA: 11, scoreB: 5 }] }, ctx()).ok,
    ).toBe(false);

    const recorded = ok(recordMatchResult(db, { matchId: match.id, games: [{ scoreA: 11, scoreB: 5 }, { scoreA: 11, scoreB: 5 }] }, ctx()));
    expect(recordMatchResult(recorded.db, { matchId: match.id, games: [{ scoreA: 11, scoreB: 5 }, { scoreA: 11, scoreB: 5 }] }, ctx()).ok).toBe(false);
  });

  it('rejects a missing tournament reference', () => {
    const { db, tournamentId } = doublesTournament();
    const match = matchBetween(db, tournamentId, 'Team 1', 'Team 2');
    const broken: ClubDatabase = {
      ...db,
      matches: db.matches.map((candidate) =>
        candidate.id === match.id ? { ...candidate, tournamentId: 'ghost-tournament' } : candidate,
      ),
    };
    const outcome = recordMatchResult(broken, { matchId: match.id, games: [{ scoreA: 11, scoreB: 5 }, { scoreA: 11, scoreB: 5 }] }, ctx());
    expect(outcome.ok).toBe(false);
  });
});

describe('round robin standings (M9.3)', () => {
  it('shows zeroed rows and no ranking before any result exists', () => {
    const { db, tournamentId } = doublesTournament();
    const standings = deriveTournamentStandings(db, tournamentId)!;
    expect(standings.hasResults).toBe(false);
    expect(standings.completedMatches).toBe(0);
    expect(standings.scheduledMatches).toBe(6);
    expect(standings.rows.every((row) => row.played === 0 && row.position === null)).toBe(true);
    expect(standings.ties).toEqual([]);
    expect(deriveTournamentStandings(db, 'missing')).toBeNull();
  });

  it('derives wins, losses, points and remaining matches from one result', () => {
    const { db, tournamentId } = doublesTournament();
    const next = playWinner(db, tournamentId, 'Team 1', 'Team 2');
    const standings = deriveTournamentStandings(next, tournamentId)!;
    const team1 = standings.rows.find((row) => row.entryName === 'Team 1')!;
    const team2 = standings.rows.find((row) => row.entryName === 'Team 2')!;
    expect(team1).toMatchObject({ played: 1, wins: 1, losses: 0, pointsFor: 22, pointsAgainst: 12, differential: 10, remaining: 2 });
    expect(team2).toMatchObject({ played: 1, wins: 0, losses: 1, pointsFor: 12, pointsAgainst: 22, differential: -10, remaining: 2 });
    expect(standings.completedMatches).toBe(1);
    expect(standings.scheduledMatches).toBe(5);
    expect(team1.position).toBe(1);
  });

  it('counts only completed matches and never counts a BYE as a win', () => {
    const { db, tournamentId } = generatedTournament('singles', [['p1'], ['p2'], ['p3'], ['p4'], ['p5']]);
    const standings = deriveTournamentStandings(db, tournamentId)!;
    expect(standings.rows.every((row) => row.byes === 1)).toBe(true);
    expect(standings.rows.every((row) => row.wins === 0 && row.played === 0)).toBe(true);
    expect(standings.scheduledMatches).toBe(10);
  });

  it('resolves a two-entry tie by head-to-head before point differential', () => {
    const { db, tournamentId } = doublesTournament();
    let next = playWinner(db, tournamentId, 'Team 1', 'Team 2', [0, 0]);
    next = playWinner(next, tournamentId, 'Team 3', 'Team 1', [0, 0]);
    next = playWinner(next, tournamentId, 'Team 2', 'Team 4', [0, 0]);
    next = playWinner(next, tournamentId, 'Team 3', 'Team 4', [0, 0]);

    const standings = deriveTournamentStandings(next, tournamentId)!;
    const team1 = standings.rows.find((row) => row.entryName === 'Team 1')!;
    const team2 = standings.rows.find((row) => row.entryName === 'Team 2')!;
    expect(team1.wins).toBe(1);
    expect(team2.wins).toBe(1);
    expect(team1.differential).toBe(team2.differential);
    expect(team1.pointsFor).toBe(team2.pointsFor);
    // Team 1 beat Team 2, so head-to-head ranks Team 1 first.
    expect(team1.position!).toBeLessThan(team2.position!);
    expect(team1.tied).toBe(false);
    expect(team2.tied).toBe(false);
  });

  it('marks a three-entry tie unresolved instead of inventing an order', () => {
    const { db, tournamentId } = generatedTournament('singles', [['p1'], ['p2'], ['p3']]);
    let next = playWinner(db, tournamentId, 'Team 1', 'Team 2', [0, 0]);
    next = playWinner(next, tournamentId, 'Team 2', 'Team 3', [0, 0]);
    next = playWinner(next, tournamentId, 'Team 3', 'Team 1', [0, 0]);

    const standings = deriveTournamentStandings(next, tournamentId)!;
    expect(standings.rows.every((row) => row.wins === 1 && row.losses === 1)).toBe(true);
    expect(standings.rows.every((row) => row.differential === 0 && row.pointsFor === 22)).toBe(true);
    expect(standings.rows.every((row) => row.tied)).toBe(true);
    expect(standings.rows.every((row) => row.position === 1)).toBe(true);
    expect(standings.ties).toHaveLength(1);
    expect(standings.ties[0].entryIds).toHaveLength(3);
    expect(standings.ties[0].reason).toMatch(/no further tie-break/i);
  });

  it('is deterministic and reports broken references', () => {
    const { db, tournamentId } = doublesTournament();
    const next = playWinner(db, tournamentId, 'Team 1', 'Team 2');
    expect(deriveTournamentStandings(next, tournamentId)).toEqual(deriveTournamentStandings(next, tournamentId));

    const broken: ClubDatabase = {
      ...next,
      tournamentMatchReferences: next.tournamentMatchReferences.map((reference, index) =>
        index === 0 ? { ...reference, matchId: 'ghost-match' } : reference,
      ),
    };
    expect(deriveTournamentStandings(broken, tournamentId)!.inconsistencies.length).toBeGreaterThan(0);
  });
});

describe('manual tournament scheduling (M9.4)', () => {
  it('assigns a court and queue position while preserving sides, and treats repeats as no-ops', () => {
    const { db, tournamentId } = doublesTournament();
    const match = matchBetween(db, tournamentId, 'Team 1', 'Team 2');
    const scheduled = ok(scheduleTournamentMatch(db, { matchId: match.id, courtId: 'c1', scheduledOrder: 1 }, ctx()));
    const updated = scheduled.db.matches.find((candidate) => candidate.id === match.id)!;
    expect(updated).toMatchObject({ courtId: 'c1', scheduledOrder: 1, status: 'scheduled' });
    expect(updated.sides).toEqual(match.sides);
    expect(scheduled.db.activityLog.at(-1)?.action).toBe('match.update');
    expect(ok(scheduleTournamentMatch(scheduled.db, { matchId: match.id, courtId: 'c1', scheduledOrder: 1 }, ctx())).db).toBe(scheduled.db);
  });

  it('rejects unknown courts, invalid orders and invalid match states without mutating data', () => {
    const { db, tournamentId } = doublesTournament();
    const match = matchBetween(db, tournamentId, 'Team 1', 'Team 2');
    const before = JSON.stringify(db);
    expect(scheduleTournamentMatch(db, { matchId: 'missing', courtId: 'c1', scheduledOrder: 1 }, ctx()).ok).toBe(false);
    expect(scheduleTournamentMatch(db, { matchId: match.id, courtId: 'not-a-tournament-court', scheduledOrder: 1 }, ctx()).ok).toBe(false);
    expect(scheduleTournamentMatch(db, { matchId: match.id, courtId: 'c1', scheduledOrder: -1 }, ctx()).ok).toBe(false);
    expect(scheduleTournamentMatch(db, { matchId: match.id, courtId: 'c1', scheduledOrder: 1.5 }, ctx()).ok).toBe(false);
    expect(JSON.stringify(db)).toBe(before);

    const standalone = ok(createMatch(db, { format: 'singles', sideA: ['p1'], sideB: ['p2'], scoring: SCORING }, ctx()));
    expect(scheduleTournamentMatch(standalone.db, { matchId: standalone.value, courtId: null, scheduledOrder: 1 }, ctx()).ok).toBe(false);

    const started = ok(startMatch(db, { matchId: match.id, firstServer: 'A' }, ctx()));
    expect(scheduleTournamentMatch(started.db, { matchId: match.id, courtId: 'c1', scheduledOrder: 1 }, ctx()).ok).toBe(false);

    const closed: ClubDatabase = {
      ...db,
      tournaments: db.tournaments.map((tournament) => ({ ...tournament, status: 'completed' as const })),
    };
    expect(scheduleTournamentMatch(closed, { matchId: match.id, courtId: 'c1', scheduledOrder: 1 }, ctx()).ok).toBe(false);
  });

  it('rejects simultaneous player and court conflicts', () => {
    const { db, tournamentId } = doublesTournament();
    const m12 = matchBetween(db, tournamentId, 'Team 1', 'Team 2');
    const m13 = matchBetween(db, tournamentId, 'Team 1', 'Team 3');
    const m34 = matchBetween(db, tournamentId, 'Team 3', 'Team 4');

    let next = ok(scheduleTournamentMatch(db, { matchId: m12.id, courtId: 'c1', scheduledOrder: 1 }, ctx())).db;
    const playerConflict = scheduleTournamentMatch(next, { matchId: m13.id, courtId: 'c2', scheduledOrder: 1 }, ctx());
    expect(playerConflict.ok).toBe(false);
    if (!playerConflict.ok) expect(playerConflict.issues[0].message).toMatch(/simultaneous/);

    const courtConflict = scheduleTournamentMatch(next, { matchId: m34.id, courtId: 'c1', scheduledOrder: 1 }, ctx());
    expect(courtConflict.ok).toBe(false);
    if (!courtConflict.ok) expect(courtConflict.issues[0].message).toMatch(/simultaneous/);

    next = ok(scheduleTournamentMatch(next, { matchId: m13.id, courtId: 'c2', scheduledOrder: 2 }, ctx())).db;
    const laterPlayerConflict = scheduleTournamentMatch(next, { matchId: m12.id, courtId: 'c1', scheduledOrder: 2 }, ctx());
    expect(laterPlayerConflict.ok).toBe(false);
  });
});
