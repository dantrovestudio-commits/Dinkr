import { describe, expect, it } from 'vitest';
import {
  createInitialState,
  currentServerIndex,
  currentServerNumber,
  gamesNeeded,
  hasWonGame,
  isSideOutState,
  isEngineHistoryContinuous,
  readEngineSession,
  reduceSideOut,
  snapshotFields,
  validateSessionAgainstRules,
  type SideOutRules,
  type SideOutSession,
} from '../../src/domain/scoring/sideOut';
import type { MatchFormat, SideId } from '../../src/domain/types';

const RULES: SideOutRules = { targetScore: 11, winByTwo: true, bestOf: 3 };

function newSession(serving: SideId = 'A'): SideOutSession {
  return { current: createInitialState(serving), history: [] };
}

function play(
  session: SideOutSession,
  winner: SideId,
  rules: SideOutRules = RULES,
  format: MatchFormat = 'doubles',
) {
  const outcome = reduceSideOut(session, { type: 'rally', winner }, rules, format);
  expect(outcome.ok).toBe(true);
  if (!outcome.ok) throw new Error(outcome.error);
  return { session: outcome.session, event: outcome.event };
}

function playMany(
  session: SideOutSession,
  winner: SideId,
  count: number,
  rules: SideOutRules = RULES,
  format: MatchFormat = 'doubles',
) {
  let next = session;
  for (let i = 0; i < count; i += 1) next = play(next, winner, rules, format).session;
  return next;
}

function nextGame(session: SideOutSession, rules: SideOutRules = RULES) {
  const outcome = reduceSideOut(session, { type: 'start-next-game' }, rules, 'doubles');
  expect(outcome.ok).toBe(true);
  if (!outcome.ok) throw new Error(outcome.error);
  return outcome.session;
}

function undo(session: SideOutSession) {
  const outcome = reduceSideOut(session, { type: 'undo' }, RULES, 'doubles');
  expect(outcome.ok).toBe(true);
  if (!outcome.ok) throw new Error(outcome.error);
  return outcome.session;
}

describe('traditional side-out engine (M4)', () => {
  it('starts with a valid, deterministic initial state', () => {
    const state = createInitialState('A');
    expect(state).toMatchObject({
      version: 1,
      score: { A: 0, B: 0 },
      serving: 'A',
      serverNumber: 1,
      serverIndex: 0,
      initialServiceTurn: true,
      gameStatus: 'in-progress',
      gameWinner: null,
      matchWinner: null,
    });
    expect(isSideOutState(state)).toBe(true);
    expect(gamesNeeded(3)).toBe(2);
    expect(gamesNeeded(1)).toBe(1);
    expect(gamesNeeded(5)).toBe(3);
  });

  it('awards a point only to the serving side and keeps the same server', () => {
    const { session, event } = play(newSession(), 'A');
    expect(event).toBe('point');
    expect(session.current.score).toEqual({ A: 1, B: 0 });
    expect(session.current.serving).toBe('A');
    expect(session.current.serverNumber).toBe(1);
    expect(session.current.serverIndex).toBe(0);
    // The serving team swaps courts after scoring; the same player keeps serving.
    expect(session.current.positions.A).toEqual([1, 0]);
  });

  it('performs the correct side-out at 0–0 instead of awarding a second server', () => {
    const { session, event } = play(newSession(), 'B');
    expect(event).toBe('side-out');
    expect(session.current.serving).toBe('B');
    expect(session.current.serverNumber).toBe(1);
    expect(session.current.initialServiceTurn).toBe(false);
    expect(session.current.score).toEqual({ A: 0, B: 0 });
  });

  it('applies the initial-service exception again at the start of each game', () => {
    const shortRules: SideOutRules = { targetScore: 3, winByTwo: false, bestOf: 3 };
    let session = playMany(newSession(), 'A', 3, shortRules); // game 1 to A
    expect(session.current.gameStatus).toBe('game-over');
    session = nextGame(session, shortRules);
    expect(session.current.initialServiceTurn).toBe(true);
    expect(session.current.serving).toBe('A');

    const afterLoss = play(session, 'B', shortRules).session;
    expect(afterLoss.current.serving).toBe('B');
    expect(afterLoss.current.serverNumber).toBe(1);
  });

  it('uses the second server after the first server loses, then sides out', () => {
    let session = play(newSession(), 'B').session; // side-out to B, no second server yet
    expect(session.current.serving).toBe('B');
    const server1 = session.current.serverIndex;
    session = play(session, 'A').session; // B's server 1 lost
    expect(session.current.serving).toBe('B');
    expect(session.current.serverNumber).toBe(2);
    expect(session.current.serverIndex).toBe((1 - server1) as 0 | 1);

    session = play(session, 'A').session; // B's server 2 lost
    expect(session.current.serving).toBe('A');
    expect(session.current.serverNumber).toBe(1);
  });

  it('selects the new server from the correct court after every side-out', () => {
    let session = newSession();
    // Generate a mix of points, second servers and side-outs.
    const sequence: SideId[] = ['B', 'B', 'A', 'A', 'A', 'B', 'A', 'B', 'B', 'A', 'A', 'B', 'A'];
    for (const winner of sequence) {
      const before = session.current;
      const result = play(session, winner);
      session = result.session;
      if (result.event === 'side-out') {
        const state = session.current;
        const expected = state.score[state.serving] % 2 === 0
          ? state.positions[state.serving][0]
          : state.positions[state.serving][1];
        expect(state.serverIndex, `server after side-out from ${before.serving}`).toBe(expected);
        expect(state.serverNumber).toBe(1);
      }
    }
  });

  it('alternates service across repeated side-outs without changing the score', () => {
    let session = newSession();
    session = play(session, 'B').session; // side-out B
    session = play(session, 'A').session; // second server B
    session = play(session, 'A').session; // side-out A
    expect(session.current.serving).toBe('A');
    expect(session.current.score).toEqual({ A: 0, B: 0 });
    session = play(session, 'B').session; // second server A
    session = play(session, 'B').session; // side-out B
    expect(session.current.serving).toBe('B');
    expect(session.current.score).toEqual({ A: 0, B: 0 });
  });

  it('requires a two-point margin when win-by-two is enabled', () => {
    const state = { ...createInitialState('A'), score: { A: 10, B: 10 } };
    const session: SideOutSession = { current: state, history: [] };
    let result = play(session, 'A');
    expect(result.session.current.score).toEqual({ A: 11, B: 10 });
    expect(result.session.current.gameStatus).toBe('in-progress');
    result = play(result.session, 'A');
    expect(result.session.current.score).toEqual({ A: 12, B: 10 });
    expect(result.session.current.gameStatus).toBe('game-over');
    expect(result.event).toBe('game-over');

    const noWinByTwo: SideOutRules = { targetScore: 11, winByTwo: false, bestOf: 3 };
    const noMargin = play({ current: { ...createInitialState('A'), score: { A: 10, B: 10 } }, history: [] }, 'A', noWinByTwo);
    expect(noMargin.session.current.gameStatus).toBe('game-over');
  });

  it('evaluates winning scores correctly', () => {
    expect(hasWonGame(10, 0, RULES)).toBe(false);
    expect(hasWonGame(11, 9, RULES)).toBe(true);
    expect(hasWonGame(11, 10, RULES)).toBe(false);
    expect(hasWonGame(12, 10, RULES)).toBe(true);
    expect(hasWonGame(11, 10, { ...RULES, winByTwo: false })).toBe(true);
  });

  it('progresses through games and ends the match at the best-of target', () => {
    const rules: SideOutRules = { targetScore: 3, winByTwo: false, bestOf: 3 };
    let session = playMany(newSession(), 'A', 3, rules);
    expect(session.current.gameStatus).toBe('game-over');
    expect(session.current.gameResults).toEqual([{ gameNumber: 1, scoreA: 3, scoreB: 0, winner: 'A' }]);
    expect(session.current.matchWinner).toBeNull();

    session = nextGame(session, rules);
    expect(session.current.score).toEqual({ A: 0, B: 0 });
    expect(session.current.serving).toBe('A');
    expect(session.current.initialServiceTurn).toBe(true);
    expect(session.current.positions).toEqual({ A: [0, 1], B: [0, 1] });

    session = playMany(session, 'A', 3, rules);
    expect(session.current.gameStatus).toBe('match-over');
    expect(session.current.matchWinner).toBe('A');
    expect(session.current.gameResults).toHaveLength(2);
  });

  it('supports best-of-one', () => {
    const rules: SideOutRules = { targetScore: 2, winByTwo: false, bestOf: 1 };
    // First rally is the opening side-out, then two points for the new server.
    const session = playMany(newSession(), 'B', 3, rules);
    expect(session.current.gameStatus).toBe('match-over');
    expect(session.current.matchWinner).toBe('B');
  });

  it('rejects invalid scoring actions', () => {
    expect(reduceSideOut(newSession(), { type: 'rally', winner: 'A' }, { ...RULES, targetScore: 0 }, 'doubles').ok).toBe(false);
    expect(reduceSideOut(newSession(), { type: 'rally', winner: 'A' }, { ...RULES, bestOf: 2 }, 'doubles').ok).toBe(false);
    expect(reduceSideOut(newSession(), { type: 'rally', winner: 'Z' as SideId }, RULES, 'doubles').ok).toBe(false);
    expect(reduceSideOut(newSession(), { type: 'start-next-game' }, RULES, 'doubles').ok).toBe(false);
    expect(reduceSideOut(newSession(), { type: 'undo' }, RULES, 'doubles').ok).toBe(false);

    const gameOver = playMany(newSession(), 'A', 11);
    expect(reduceSideOut(gameOver, { type: 'rally', winner: 'A' }, RULES, 'doubles').ok).toBe(false);
    const matchOver = playMany(nextGame(gameOver), 'A', 11);
    expect(reduceSideOut(matchOver, { type: 'rally', winner: 'A' }, RULES, 'doubles').ok).toBe(false);
    expect(reduceSideOut(matchOver, { type: 'start-next-game' }, RULES, 'doubles').ok).toBe(false);
  });

  it('undoes points, second servers, side-outs, game wins and next-game transitions exactly', () => {
    let session = newSession();
    const snapshots: SideOutSession[] = [structuredClone(session)];
    for (const winner of ['B', 'A', 'A', 'B'] as SideId[]) {
      session = play(session, winner).session;
      snapshots.push(structuredClone(session));
    }
    for (let i = snapshots.length - 1; i > 0; i -= 1) {
      session = undo(session);
      expect(session.current).toEqual(snapshots[i - 1].current);
      expect(session.history).toHaveLength(snapshots[i - 1].history.length);
    }

    const shortRules: SideOutRules = { targetScore: 2, winByTwo: false, bestOf: 3 };
    let game = playMany(newSession(), 'A', 2, shortRules);
    expect(game.current.gameStatus).toBe('game-over');
    const beforeNext = structuredClone(game);
    game = nextGame(game, shortRules);
    expect(game.current.gameStatus).toBe('in-progress');
    game = undo(game);
    expect(game.current).toEqual(beforeNext.current);
    game = undo(game);
    expect(game.current.gameStatus).toBe('in-progress');
    expect(game.current.gameResults).toEqual([]);
  });

  it('is deterministic and never mutates the input session', () => {
    const session = play(play(newSession(), 'B').session, 'A').session;
    const before = JSON.stringify(session);
    const first = reduceSideOut(session, { type: 'rally', winner: 'B' }, RULES, 'doubles');
    const second = reduceSideOut(session, { type: 'rally', winner: 'B' }, RULES, 'doubles');
    expect(JSON.stringify(session)).toBe(before);
    expect(first).toEqual(second);
  });

  it('handles singles with a single server and immediate side-outs', () => {
    let session = newSession();
    const result = play(session, 'B', RULES, 'singles');
    session = result.session;
    expect(result.event).toBe('side-out');
    expect(session.current.serving).toBe('B');
    expect(currentServerNumber(session.current, 'singles')).toBe(1);
    expect(currentServerIndex(session.current, 'singles')).toBe(0);

    session = play(session, 'A', RULES, 'singles').session;
    expect(session.current.serving).toBe('A');
    expect(session.current.serverNumber).toBe(1);
  });

  it('mirrors the authoritative state into snapshot fields', () => {
    const session = play(newSession(), 'B').session;
    const fields = snapshotFields(session, 'doubles');
    expect(fields.score).toEqual(session.current.score);
    expect(fields.servingSide).toBe(session.current.serving);
    expect(fields.serverNumber).toBe(session.current.serverNumber);
    expect(fields.currentGame).toBe(session.current.gameResults.length + 1);
    expect(fields.engineState).toEqual(session.current);
    expect(fields.undoHistory).toEqual(session.history);
  });

  it('validates stored engine state and history', () => {
    const session = play(newSession(), 'B').session;
    expect(isSideOutState(session.current)).toBe(true);
    expect(readEngineSession(session.current, session.history)).toEqual(session);
    expect(readEngineSession({ ...session.current, version: 99 }, [])).toBeNull();
    expect(readEngineSession({ ...session.current, score: { A: -1, B: 0 } }, [])).toBeNull();
    expect(readEngineSession({ ...session.current, positions: { A: [2, 0], B: [0, 1] } }, [])).toBeNull();
    expect(readEngineSession({ ...session.current, serverNumber: 2, initialServiceTurn: true }, [])).toBeNull();
    expect(readEngineSession(session.current, [{ bad: true }])).toBeNull();
  });

  it('accepts valid sessions and rejects progression that contradicts the rules', () => {
    const inProgress = play(newSession(), 'B').session;
    expect(validateSessionAgainstRules(inProgress, RULES)).toEqual([]);

    const shortRules: SideOutRules = { targetScore: 3, winByTwo: false, bestOf: 3 };
    let matchOver = playMany(newSession(), 'A', 3, shortRules);
    matchOver = nextGame(matchOver, shortRules);
    matchOver = playMany(matchOver, 'A', 3, shortRules);
    expect(matchOver.current.gameStatus).toBe('match-over');
    expect(validateSessionAgainstRules(matchOver, shortRules)).toEqual([]);

    // A crafted match-over flag with too few games cannot stand in for the real condition.
    const threeRules: SideOutRules = { targetScore: 3, winByTwo: false, bestOf: 3 };
    const premature = {
      current: {
        ...createInitialState('A'),
        score: { A: 3, B: 0 },
        gameResults: [{ gameNumber: 1, scoreA: 3, scoreB: 0, winner: 'A' as const }],
        gameStatus: 'match-over' as const,
        gameWinner: 'A' as const,
        matchWinner: 'A' as const,
      },
      history: [],
    };
    expect(isSideOutState(premature.current)).toBe(true);
    expect(validateSessionAgainstRules(premature, threeRules).length).toBeGreaterThan(0);

    // A game cannot be "over" once the match itself should be over.
    const shouldBeFinal = {
      current: {
        ...createInitialState('A'),
        score: { A: 3, B: 0 },
        gameResults: [
          { gameNumber: 1, scoreA: 3, scoreB: 0, winner: 'A' as const },
          { gameNumber: 2, scoreA: 3, scoreB: 0, winner: 'A' as const },
        ],
        gameStatus: 'game-over' as const,
        gameWinner: 'A' as const,
        matchWinner: null,
      },
      history: [],
    };
    expect(isSideOutState(shouldBeFinal.current)).toBe(true);
    expect(validateSessionAgainstRules(shouldBeFinal, shortRules).length).toBeGreaterThan(0);
  });

  it('rejects an in-progress score that already wins, and impossible game results', () => {
    const winningScore = {
      current: { ...createInitialState('A'), score: { A: 11, B: 0 } },
      history: [],
    };
    expect(validateSessionAgainstRules(winningScore, RULES).some((message) => /still in progress/.test(message))).toBe(true);

    const impossible = {
      current: {
        ...createInitialState('A'),
        score: { A: 5, B: 0 },
        gameResults: [{ gameNumber: 1, scoreA: 5, scoreB: 0, winner: 'A' as const }],
        gameStatus: 'game-over' as const,
        gameWinner: 'A' as const,
      },
      history: [],
    };
    expect(isSideOutState(impossible.current)).toBe(true);
    expect(validateSessionAgainstRules(impossible, RULES).some((message) => /not a valid winning score/.test(message))).toBe(true);
  });

  it('accepts a high best-of session instead of imposing an arbitrary game cap', () => {
    const rules: SideOutRules = { targetScore: 1, winByTwo: false, bestOf: 101 };
    const gameResults = Array.from({ length: 51 }, (_, index) => ({
      gameNumber: index + 1,
      scoreA: 1,
      scoreB: 0,
      winner: 'A' as const,
    }));
    const state = {
      ...createInitialState('A'),
      score: { A: 1, B: 0 },
      gameResults,
      gameStatus: 'match-over' as const,
      gameWinner: 'A' as const,
      matchWinner: 'A' as const,
    };
    expect(isSideOutState(state)).toBe(true);
    expect(validateSessionAgainstRules({ current: state, history: [] }, rules)).toEqual([]);
  });

  it('verifies that undo history is a continuous forward scoring chain', () => {
    let session = play(newSession(), 'B').session;
    session = play(session, 'A').session;
    session = play(session, 'B').session;
    expect(isEngineHistoryContinuous(session, RULES, 'doubles')).toBe(true);
    expect(isEngineHistoryContinuous({ current: session.current, history: [] }, RULES, 'doubles')).toBe(true);

    const injected = {
      current: session.current,
      history: [session.history[0], { ...session.history[1], score: { A: 7, B: 7 } }],
    };
    expect(isSideOutState(injected.history[1])).toBe(true);
    expect(isEngineHistoryContinuous(injected, RULES, 'doubles')).toBe(false);

    const badFirst = { current: session.current, history: [session.history[1], ...session.history.slice(2)] };
    expect(isEngineHistoryContinuous(badFirst, RULES, 'doubles')).toBe(false);
  });

  it('requires the displayed score to match the last recorded game once a game is over', () => {
    const rules: SideOutRules = { targetScore: 3, winByTwo: false, bestOf: 3 };
    const game = { gameNumber: 1, scoreA: 3, scoreB: 0, winner: 'A' as const };

    const mismatched = {
      current: {
        ...createInitialState('A'),
        score: { A: 7, B: 7 },
        gameResults: [game],
        gameStatus: 'game-over' as const,
        gameWinner: 'A' as const,
      },
      history: [],
    };
    expect(isSideOutState(mismatched.current)).toBe(true);
    expect(validateSessionAgainstRules(mismatched, rules).some((m) => /displayed score/.test(m))).toBe(true);

    const matching = { current: { ...mismatched.current, score: { A: 3, B: 0 } }, history: [] };
    expect(validateSessionAgainstRules(matching, rules)).toEqual([]);

    const matchOverMismatch = {
      current: {
        ...createInitialState('A'),
        score: { A: 9, B: 9 },
        gameResults: [game, { ...game, gameNumber: 2 }],
        gameStatus: 'match-over' as const,
        gameWinner: 'A' as const,
        matchWinner: 'A' as const,
      },
      history: [],
    };
    expect(isSideOutState(matchOverMismatch.current)).toBe(true);
    expect(validateSessionAgainstRules(matchOverMismatch, rules).some((m) => /displayed score/.test(m))).toBe(true);

    const matchOverValid = { ...matchOverMismatch, current: { ...matchOverMismatch.current, score: { A: 3, B: 0 } } };
    expect(validateSessionAgainstRules(matchOverValid, rules)).toEqual([]);
  });

  it('uses only player index 0 for singles court positions', () => {
    const rules: SideOutRules = { targetScore: 3, winByTwo: false, bestOf: 3 };
    const initial = createInitialState('A', 'singles');
    expect(initial.positions).toEqual({ A: [0, 0], B: [0, 0] });

    let session: SideOutSession = { current: initial, history: [] };
    session = play(session, 'B', rules, 'singles').session;
    expect(session.current.positions).toEqual({ A: [0, 0], B: [0, 0] });
    expect(validateSessionAgainstRules(session, rules, 'singles')).toEqual([]);

    const invalidSingles = {
      current: { ...session.current, positions: { A: [0, 1] as [number, number], B: [0, 0] as [number, number] } },
      history: [],
    };
    expect(
      validateSessionAgainstRules(invalidSingles, rules, 'singles').some((m) => /Singles court positions/.test(m)),
    ).toBe(true);

    const invalidDoubles = {
      current: { ...createInitialState('A'), positions: { A: [0, 0] as [number, number], B: [0, 1] as [number, number] } },
      history: [],
    };
    expect(
      validateSessionAgainstRules(invalidDoubles, rules, 'doubles').some((m) => /Doubles court positions/.test(m)),
    ).toBe(true);
  });
});
