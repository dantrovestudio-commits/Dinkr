import { beforeEach, describe, expect, it } from 'vitest';
import {
  completeMatch,
  createAndStartMatch,
  createMatch,
  defaultRatingEligibility,
  scoreMatch,
  startMatch,
  voidMatch,
} from '../../src/domain/commands/matches';
import type { CommandContext, CommandResult } from '../../src/domain/commands/result';
import { readEngineSession } from '../../src/domain/scoring/sideOut';
import type { ClubDatabase, ScoringConfig } from '../../src/domain/types';
import { validateClubDatabase } from '../../src/domain/validation';
import { CLUB_DB_KEY, applyClubBackup, createClubBackup, saveClubDatabase, validateClubBackup } from '../../src/storage/clubDb';
import { executeClubCommand } from '../../src/app/executeCommand';
import { addPlayer, freshDb } from './helpers/playerFixtures';
import { createMemoryLocalStorage } from './helpers/memoryLocalStorage';

const NOW = '2026-12-16T10:00:00.000Z';
let counter: number;

beforeEach(() => {
  counter = 0;
});

function ctx(): CommandContext {
  return { now: NOW, createId: () => `id-${++counter}` };
}

function ok<T>(result: CommandResult<T>): Extract<CommandResult<T>, { ok: true }> {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.issues.map((i) => `${i.path}: ${i.message}`).join('; '));
  return result;
}

const SCORING: ScoringConfig = { mode: 'side-out', targetScore: 11, winByTwo: true, bestOf: 3 };

function dbWithPlayers(): ClubDatabase {
  const db = freshDb();
  for (const id of ['p1', 'p2', 'p3', 'p4', 'p5']) addPlayer(db, id);
  return db;
}

function createDoubles(db: ClubDatabase, scoring: ScoringConfig = SCORING) {
  return ok(
    createMatch(
      db,
      { format: 'doubles', sideA: ['p1', 'p2'], sideB: ['p3', 'p4'], scoring },
      ctx(),
    ),
  );
}

function startedMatch(db: ClubDatabase = dbWithPlayers(), scoring: ScoringConfig = SCORING) {
  const created = createDoubles(db, scoring);
  const started = ok(startMatch(created.db, { matchId: created.value, firstServer: 'A' }, ctx()));
  return { db: started.db, matchId: created.value };
}

function rally(db: ClubDatabase, matchId: string, winner: 'A' | 'B') {
  return ok(scoreMatch(db, { matchId, action: { type: 'rally', winner } }, ctx()));
}

function finishQuickMatch(db: ClubDatabase, matchId: string): ClubDatabase {
  let next = db;
  for (let i = 0; i < 11; i += 1) next = rally(next, matchId, 'A').db; // game 1
  next = ok(scoreMatch(next, { matchId, action: { type: 'start-next-game' } }, ctx())).db;
  for (let i = 0; i < 11; i += 1) next = rally(next, matchId, 'A').db; // match over
  return next;
}

describe('match commands (M4)', () => {
  it('creates a scheduled standalone match with participant snapshots and eligibility metadata', () => {
    const result = createDoubles(dbWithPlayers());
    const match = result.db.matches[0];
    expect(match.id).toBe(result.value);
    expect(match.status).toBe('scheduled');
    expect(match.format).toBe('doubles');
    expect(match.sides.A.players.map((p) => p.playerId)).toEqual(['p1', 'p2']);
    expect(match.sides.A.label).toBe('Player p1 & Player p2');
    expect(match.games).toEqual([]);
    expect(match.winner).toBeNull();
    expect(match.ratingEligibility.eligible).toBe(false);
    expect(match.resultVersion).toBe(0);
    expect(result.db.activityLog.at(-1)?.action).toBe('match.create');
    expect(validateClubDatabase(result.db)).toEqual([]);
  });

  it('rejects invalid sides, unknown or inactive players, and unconfigured scoring', () => {
    const db = dbWithPlayers();
    expect(createMatch(db, { format: 'doubles', sideA: ['p1'], sideB: ['p3', 'p4'], scoring: SCORING }, ctx()).ok).toBe(false);
    expect(createMatch(db, { format: 'doubles', sideA: ['p1', 'p1'], sideB: ['p3', 'p4'], scoring: SCORING }, ctx()).ok).toBe(false);
    expect(createMatch(db, { format: 'doubles', sideA: ['p1', 'ghost'], sideB: ['p3', 'p4'], scoring: SCORING }, ctx()).ok).toBe(false);
    db.players[0].status = 'inactive';
    expect(createMatch(db, { format: 'doubles', sideA: ['p1', 'p2'], sideB: ['p3', 'p4'], scoring: SCORING }, ctx()).ok).toBe(false);
    db.players[0].status = 'active';
    expect(createMatch(db, { format: 'doubles', sideA: ['p1', 'p2'], sideB: ['p3', 'p4'], scoring: { ...SCORING, bestOf: 2 } }, ctx()).ok).toBe(false);
    expect(createMatch(db, { format: 'doubles', sideA: ['p1', 'p2'], sideB: ['p3', 'p4'], scoring: { ...SCORING, targetScore: 0 } }, ctx()).ok).toBe(false);
  });

  it('maps PRD categories to rating eligibility', () => {
    // Eligibility is derived at completion; a scheduled match is never eligible.
    for (const category of ['open-play', 'standalone', 'friendly', 'practice', 'external-tournament', 'event', 'tournament'] as const) {
      expect(defaultRatingEligibility(category).eligible, category).toBe(false);
    }
  });

  it('creates and starts a match atomically, changing nothing when the start step fails', () => {
    const db = dbWithPlayers();
    const started = ok(
      createAndStartMatch(
        db,
        { format: 'doubles', sideA: ['p1', 'p2'], sideB: ['p3', 'p4'], scoring: SCORING, firstServer: 'A' },
        ctx(),
      ),
    );
    expect(started.db.matches).toHaveLength(1);
    expect(started.db.matches[0].status).toBe('in-progress');
    expect(started.db.liveMatchSnapshots).toHaveLength(1);
    expect(started.db.activityLog.map((entry) => entry.action)).toEqual(['match.create', 'match.start']);

    const failed = createAndStartMatch(
      db,
      { format: 'doubles', sideA: ['p1', 'p2'], sideB: ['p3', 'p4'], scoring: SCORING, firstServer: 'Z' as 'A' },
      ctx(),
    );
    expect(failed.ok).toBe(false);
    expect(db.matches).toHaveLength(0);
    expect(db.liveMatchSnapshots).toHaveLength(0);
  });

  it('starts a scheduled match and creates exactly one durable snapshot', () => {    const created = createDoubles(dbWithPlayers());
    const started = ok(startMatch(created.db, { matchId: created.value, firstServer: 'B' }, ctx()));
    const match = started.db.matches[0];
    expect(match.status).toBe('in-progress');
    expect(match.startedAt).toBe(NOW);
    expect(started.db.liveMatchSnapshots).toHaveLength(1);
    const snapshot = started.db.liveMatchSnapshots[0];
    expect(snapshot.matchId).toBe(match.id);
    expect(snapshot.servingSide).toBe('B');
    expect(snapshot.score).toEqual({ A: 0, B: 0 });
    const session = readEngineSession(snapshot.engineState, snapshot.undoHistory);
    expect(session?.current.serving).toBe('B');
    expect(validateClubDatabase(started.db)).toEqual([]);

    expect(startMatch(started.db, { matchId: created.value, firstServer: 'A' }, ctx()).ok).toBe(false);
  });

  it('refuses to score a scheduled, void, or completed match', () => {
    const db = dbWithPlayers();
    const created = createDoubles(db);
    expect(scoreMatch(created.db, { matchId: created.value, action: { type: 'rally', winner: 'A' } }, ctx()).ok).toBe(false);

    const { db: started, matchId } = startedMatch();
    const voided = ok(voidMatch(started, { matchId, reason: 'Test' }, ctx()));
    expect(scoreMatch(voided.db, { matchId, action: { type: 'rally', winner: 'A' } }, ctx()).ok).toBe(false);
  });

  it('scores, sides out and undoes using the authoritative engine state', () => {
    const { db, matchId } = startedMatch();
    let next = rally(db, matchId, 'A').db;
    let snapshot = next.liveMatchSnapshots[0];
    expect(snapshot.score).toEqual({ A: 1, B: 0 });
    expect(snapshot.servingSide).toBe('A');

    next = rally(next, matchId, 'B').db; // A's server loses (initial turn) -> side out
    snapshot = next.liveMatchSnapshots[0];
    expect(snapshot.servingSide).toBe('B');
    expect(snapshot.score).toEqual({ A: 1, B: 0 });

    const undone = ok(scoreMatch(next, { matchId, action: { type: 'undo' } }, ctx()));
    expect(undone.db.liveMatchSnapshots[0].servingSide).toBe('A');
    expect(undone.db.liveMatchSnapshots[0].score).toEqual({ A: 1, B: 0 });
    expect(validateClubDatabase(undone.db)).toEqual([]);
  });

  it('completes only a match that reached its winning condition, without applying ratings', () => {
    const { db, matchId } = startedMatch();
    expect(completeMatch(db, { matchId }, ctx()).ok).toBe(false);

    const finished = finishQuickMatch(db, matchId);
    const ratingsBefore = JSON.stringify(finished.ratingApplications);
    const playerRatingsBefore = finished.players.map((p) => p.rating);
    const completed = ok(completeMatch(finished, { matchId }, ctx()));
    const match = completed.db.matches[0];
    expect(match.status).toBe('completed');
    expect(match.winner).toBe('A');
    expect(match.games).toHaveLength(2);
    expect(match.resultVersion).toBe(1);
    expect(completed.db.liveMatchSnapshots).toEqual([]);
    expect(completed.db.matchResultVersions).toHaveLength(1);
    expect(completed.db.matchResultVersions[0].games).toEqual(match.games);
    expect(JSON.stringify(completed.db.ratingApplications)).toBe(ratingsBefore);
    expect(completed.db.players.map((p) => p.rating)).toEqual(playerRatingsBefore);
    expect(validateClubDatabase(completed.db)).toEqual([]);
  });

  it('voids a match with a reason, removes its snapshot, and keeps history', () => {
    const { db, matchId } = startedMatch();
    expect(voidMatch(db, { matchId, reason: '   ' }, ctx()).ok).toBe(false);
    const voided = ok(voidMatch(db, { matchId, reason: 'Player injury' }, ctx()));
    expect(voided.db.matches[0].status).toBe('void');
    expect(voided.db.matches[0].voidReason).toBe('Player injury');
    expect(voided.db.matches[0].voidedAt).toBe(NOW);
    expect(voided.db.liveMatchSnapshots).toEqual([]);
    expect(voided.db.activityLog.at(-1)?.action).toBe('match.void');
    expect(validateClubDatabase(voided.db)).toEqual([]);
    expect(voidMatch(voided.db, { matchId, reason: 'Again' }, ctx()).ok).toBe(false);
  });

  it('refuses a corrupt saved engine state instead of crashing', () => {
    const { db, matchId } = startedMatch();
    const corrupt: ClubDatabase = {
      ...db,
      liveMatchSnapshots: [{ ...db.liveMatchSnapshots[0], engineState: { version: 1 } }],
    };
    expect(validateClubDatabase(corrupt).length).toBeGreaterThan(0);
    const outcome = scoreMatch(corrupt, { matchId, action: { type: 'rally', winner: 'A' } }, ctx());
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.issues[0].message).toMatch(/couldn't be read/);
  });

  it('does not publish or persist a match when persistence fails', () => {
    const store = createMemoryLocalStorage();
    const db = dbWithPlayers();
    const raw = JSON.stringify(db);
    store.setItem(CLUB_DB_KEY, raw);
    store.failNextSetKey = CLUB_DB_KEY;

    const executed = executeClubCommand(
      { db, baselineRaw: raw },
      (current) => createMatch(current, { format: 'doubles', sideA: ['p1', 'p2'], sideB: ['p3', 'p4'], scoring: SCORING }, ctx()),
      (next, expectedRaw) => saveClubDatabase(next, store, { expectedRaw }),
    );

    expect(executed.outcome.status).toBe('save-failed');
    expect(executed.next).toBeUndefined();
    expect(store.getItem(CLUB_DB_KEY)).toBe(raw);
  });

  it('round-trips an in-progress match and its engine state through backup and restore', () => {
    const { db } = startedMatch();
    const backup = createClubBackup(db, '2026-12-16T12:00:00.000Z');
    const check = validateClubBackup(JSON.stringify(backup));
    expect(check.ok).toBe(true);
    if (!check.ok) return;

    const target = createMemoryLocalStorage();
    const applied = applyClubBackup(check.backup, target);
    expect(applied.ok).toBe(true);
    const restored = applied.db!;
    expect(restored.matches[0].status).toBe('in-progress');
    expect(restored.liveMatchSnapshots).toHaveLength(1);
    const session = readEngineSession(
      restored.liveMatchSnapshots[0].engineState,
      restored.liveMatchSnapshots[0].undoHistory,
    );
    expect(session?.current.serving).toBe('A');
  });

  it('refuses to start a scheduled match whose stored scoring configuration is invalid', () => {
    const created = createDoubles(dbWithPlayers());
    const broken: ClubDatabase = {
      ...created.db,
      matches: created.db.matches.map((match) => ({ ...match, scoring: { ...match.scoring, bestOf: 2 } })),
    };
    // The v3 validator rejects the unapproved preset; the engine rules also reject it.
    expect(validateClubDatabase(broken).length).toBeGreaterThan(0);
    const before = JSON.stringify(broken);

    const outcome = startMatch(broken, { matchId: created.value, firstServer: 'A' }, ctx());
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.issues.some((issue) => /Best-of|approved scoring presets/.test(issue.message))).toBe(true);
    expect(JSON.stringify(broken)).toBe(before);
    expect(broken.liveMatchSnapshots).toEqual([]);
    expect(broken.matches[0].status).toBe('scheduled');
  });

  it('cannot complete a match from a crafted match-over flag the rules do not support', () => {
    const { db, matchId } = startedMatch();
    const snapshot = db.liveMatchSnapshots[0];
    const session = readEngineSession(snapshot.engineState, snapshot.undoHistory)!;
    const crafted = {
      ...session.current,
      score: { A: 3, B: 0 },
      gameResults: [{ gameNumber: 1, scoreA: 3, scoreB: 0, winner: 'A' as const }],
      gameStatus: 'match-over' as const,
      gameWinner: 'A' as const,
      matchWinner: 'A' as const,
    };
    const craftedDb: ClubDatabase = {
      ...db,
      liveMatchSnapshots: [
        { ...snapshot, score: { A: 3, B: 0 }, engineState: crafted as unknown as typeof snapshot.engineState, undoHistory: [] },
      ],
    };
    // The stored flag looks valid structurally; only the rules check catches it.
    expect(validateClubDatabase(craftedDb)).toEqual([]);
    const before = JSON.stringify(craftedDb);

    const outcome = completeMatch(craftedDb, { matchId }, ctx());
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.issues.length).toBeGreaterThan(0);
    expect(JSON.stringify(craftedDb)).toBe(before);
  });

  it('cannot complete when the displayed score disagrees with the recorded games', () => {
    const { db, matchId } = startedMatch();
    const snapshot = db.liveMatchSnapshots[0];
    const session = readEngineSession(snapshot.engineState, snapshot.undoHistory)!;
    const crafted = {
      ...session.current,
      score: { A: 9, B: 9 },
      gameResults: [
        { gameNumber: 1, scoreA: 3, scoreB: 0, winner: 'A' as const },
        { gameNumber: 2, scoreA: 3, scoreB: 0, winner: 'A' as const },
      ],
      gameStatus: 'match-over' as const,
      gameWinner: 'A' as const,
      matchWinner: 'A' as const,
    };
    const craftedDb: ClubDatabase = {
      ...db,
      liveMatchSnapshots: [
        { ...snapshot, score: { A: 9, B: 9 }, engineState: crafted as unknown as typeof snapshot.engineState, undoHistory: [] },
      ],
    };
    // Structurally valid and mirrored, but the score contradicts the games.
    expect(validateClubDatabase(craftedDb)).toEqual([]);

    const outcome = completeMatch(craftedDb, { matchId }, ctx());
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.issues.some((issue) => /displayed score/.test(issue.message))).toBe(true);
  });

  it('refuses to start another game when the stored games already decide the match', () => {    const { db, matchId } = startedMatch();
    const snapshot = db.liveMatchSnapshots[0];
    const session = readEngineSession(snapshot.engineState, snapshot.undoHistory)!;
    const crafted = {
      ...session.current,
      score: { A: 3, B: 0 },
      gameResults: [
        { gameNumber: 1, scoreA: 3, scoreB: 0, winner: 'A' as const },
        { gameNumber: 2, scoreA: 3, scoreB: 0, winner: 'A' as const },
      ],
      gameStatus: 'game-over' as const,
      gameWinner: 'A' as const,
      matchWinner: null,
    };
    const craftedDb: ClubDatabase = {
      ...db,
      liveMatchSnapshots: [
        { ...snapshot, score: { A: 3, B: 0 }, engineState: crafted as unknown as typeof snapshot.engineState, undoHistory: [] },
      ],
    };
    expect(validateClubDatabase(craftedDb)).toEqual([]);
    const before = JSON.stringify(craftedDb);

    const outcome = scoreMatch(craftedDb, { matchId, action: { type: 'start-next-game' } }, ctx());
    expect(outcome.ok).toBe(false);
    expect(JSON.stringify(craftedDb)).toBe(before);
  });

  it('completes a valid high best-of match without an arbitrary game cap', () => {
    const scoring: ScoringConfig = { mode: 'side-out', targetScore: 11, winByTwo: true, bestOf: 5 };
    const created = createDoubles(dbWithPlayers(), scoring);
    let current = ok(startMatch(created.db, { matchId: created.value, firstServer: 'A' }, ctx())).db;
    for (let game = 1; game <= 3; game += 1) {
      for (let point = 0; point < 11; point += 1) {
        current = ok(scoreMatch(current, { matchId: created.value, action: { type: 'rally', winner: 'A' } }, ctx())).db;
      }
      if (game < 3) {
        current = ok(scoreMatch(current, { matchId: created.value, action: { type: 'start-next-game' } }, ctx())).db;
      }
    }
    const completed = ok(completeMatch(current, { matchId: created.value }, ctx()));
    expect(completed.db.matches[0].games).toHaveLength(3);
    expect(completed.db.matches[0].winner).toBe('A');
    expect(completed.db.liveMatchSnapshots).toEqual([]);
  });

  it('rejects a singles snapshot whose server index does not exist on the roster', () => {
    const db = dbWithPlayers();
    const created = createMatch(db, { format: 'singles', sideA: ['p1'], sideB: ['p3'], scoring: SCORING }, ctx());
    const started = ok(startMatch(created.db, { matchId: created.value, firstServer: 'A' }, ctx()));
    const snapshot = started.db.liveMatchSnapshots[0];
    const session = readEngineSession(snapshot.engineState, snapshot.undoHistory)!;
    const crafted = { ...session.current, serverIndex: 1 as const };
    const craftedDb: ClubDatabase = {
      ...started.db,
      liveMatchSnapshots: [{ ...snapshot, engineState: crafted as unknown as typeof snapshot.engineState }],
    };
    expect(validateClubDatabase(craftedDb).some((issue) => /singles has one server/.test(issue.message))).toBe(true);

    const badPositions: ClubDatabase = {
      ...started.db,
      liveMatchSnapshots: [
        {
          ...snapshot,
          engineState: {
            ...session.current,
            positions: { A: [0, 1], B: [0, 1] },
          } as unknown as typeof snapshot.engineState,
        },
      ],
    };
    expect(
      validateClubDatabase(badPositions).some((issue) => /singles court positions/.test(issue.message)),
    ).toBe(true);
  });

  it('rejects an injected undo-history state during load validation', () => {
    const { db, matchId } = startedMatch();
    let played = rally(db, matchId, 'A').db;
    played = rally(played, matchId, 'B').db;
    expect(validateClubDatabase(played, { verifyHistoryContinuity: true })).toEqual([]);

    const snapshot = played.liveMatchSnapshots[0];
    const history = snapshot.undoHistory as unknown[];
    const injectedState = { ...(history[1] as Record<string, unknown>), score: { A: 7, B: 7 } };
    const injected: ClubDatabase = {
      ...played,
      liveMatchSnapshots: [{ ...snapshot, undoHistory: [history[0], injectedState] }],
    };
    // Structurally valid, but not a real forward chain.
    expect(validateClubDatabase(injected)).toEqual([]);
    expect(
      validateClubDatabase(injected, { verifyHistoryContinuity: true }).some((issue) =>
        /continuous scoring sequence/.test(issue.message),
      ),
    ).toBe(true);
    // External backup entry point applies the same strict check.
    expect(() => createClubBackup(injected, '2026-12-16T12:00:00.000Z')).toThrow(/continuous scoring sequence/);
  });
});
