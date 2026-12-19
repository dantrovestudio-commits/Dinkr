import type { JsonObject, JsonValue, MatchFormat, MatchGame, SideId } from "../types";

/**
 * Traditional side-out scoring engine (PRD §5.2).
 *
 * Pure and deterministic: the same state, action, rules and format always
 * produce the same next state. It owns score, service sequence, server
 * identity, court positions and game/match progression. The UI and commands
 * never compute these independently.
 *
 * Doubles service sequence:
 * - Only the serving side scores.
 * - The serving side's first server keeps serving until losing a rally.
 * - At the start of every game the first serving side has only one server
 *   (the traditional initial-service exception), so losing the opening rally
 *   is an immediate side-out.
 * - Otherwise, losing server 1 hands service to server 2 (the partner);
 *   losing server 2 is a side-out.
 * - On a side-out the new serving side's server is the player in the right
 *   court when their score is even, or the left court when it is odd.
 * - A team swaps its two court positions whenever it scores a point.
 */

export const SIDE_OUT_ENGINE_VERSION = 1 as const;

export interface SideOutRules {
  targetScore: number;
  winByTwo: boolean;
  bestOf: number;
}

export interface SideOutScore {
  A: number;
  B: number;
}

/** [right-court player index, left-court player index] of the team's player array. */
export type CourtPositions = [number, number];

export type GameStatus = "in-progress" | "game-over" | "match-over";

export interface SideOutState {
  version: typeof SIDE_OUT_ENGINE_VERSION;
  score: SideOutScore;
  serving: SideId;
  serverNumber: 1 | 2;
  /** Index (0 or 1) of the current server within the serving side's player list. */
  serverIndex: 0 | 1;
  initialServiceTurn: boolean;
  positions: { A: CourtPositions; B: CourtPositions };
  gameResults: MatchGame[];
  gameStatus: GameStatus;
  gameWinner: SideId | null;
  matchWinner: SideId | null;
}

export interface SideOutSession {
  current: SideOutState;
  history: SideOutState[];
}

export type ScoringAction =
  | { type: "rally"; winner: SideId }
  | { type: "start-next-game" }
  | { type: "undo" };

export type SideOutEvent =
  | "point"
  | "second-server"
  | "side-out"
  | "game-over"
  | "match-over"
  | "next-game"
  | "undo";

export type SideOutOutcome =
  | { ok: true; session: SideOutSession; event: SideOutEvent }
  | { ok: false; error: string };

const other = (side: SideId): SideId => (side === "A" ? "B" : "A");

export function gamesWon(state: SideOutState): SideOutScore {
  const won: SideOutScore = { A: 0, B: 0 };
  for (const game of state.gameResults) won[game.winner] += 1;
  return won;
}

/** Games a side must win for this best-of setting (e.g. best-of-3 → 2). */
export function gamesNeeded(bestOf: number): number {
  return Math.floor(bestOf / 2) + 1;
}

/**
 * Owner-authorized S-1 approved preset list. Target/best-of combinations
 * outside this list are never accepted; win-by-two is always true.
 */
export const APPROVED_SIDE_OUT_PRESETS: ReadonlyArray<SideOutRules> = [
  { targetScore: 11, winByTwo: true, bestOf: 3 },
  { targetScore: 11, winByTwo: true, bestOf: 1 },
  { targetScore: 15, winByTwo: true, bestOf: 1 },
  { targetScore: 21, winByTwo: true, bestOf: 1 },
  { targetScore: 11, winByTwo: true, bestOf: 5 },
];

export function isApprovedSideOutPreset(rules: SideOutRules): boolean {
  return APPROVED_SIDE_OUT_PRESETS.some(
    (preset) =>
      preset.targetScore === rules.targetScore &&
      preset.winByTwo === rules.winByTwo &&
      preset.bestOf === rules.bestOf,
  );
}

/**
 * Structural engine rule check. The scoring engine stays generic so its
 * transitions can be tested directly; the configuration layer below restricts
 * what the application actually stores and offers.
 */
export function validateRules(rules: SideOutRules): string[] {
  const issues: string[] = [];
  if (!Number.isInteger(rules.targetScore) || rules.targetScore < 1) {
    issues.push("Target score must be a positive whole number.");
  }
  if (!Number.isInteger(rules.bestOf) || rules.bestOf < 1 || rules.bestOf % 2 === 0) {
    issues.push("Best-of must be a positive odd number.");
  }
  if (typeof rules.winByTwo !== "boolean") {
    issues.push("Win-by-two must be true or false.");
  }
  return issues;
}

/** Owner-approved configuration check used by commands and settings. */
export function validateApprovedRules(rules: SideOutRules): string[] {
  const issues = validateRules(rules);
  if (rules.winByTwo !== true) {
    issues.push("Approved presets always require win-by-two; it cannot be disabled.");
  }
  if (!isApprovedSideOutPreset(rules)) {
    issues.push(
      "Only the approved scoring presets (11 win-by-2 best of 3, 11 win-by-2 single game, 15 win-by-2 single game, 21 win-by-2 single game, 11 win-by-2 best of 5) are supported.",
    );
  }
  return issues;
}

export function createInitialState(serving: SideId, format: MatchFormat = "doubles"): SideOutState {
  return {
    version: SIDE_OUT_ENGINE_VERSION,
    score: { A: 0, B: 0 },
    serving,
    serverNumber: 1,
    serverIndex: 0,
    initialServiceTurn: true,
    positions: startPositions(format),
    gameResults: [],
    gameStatus: "in-progress",
    gameWinner: null,
    matchWinner: null,
  };
}

/** Singles have one player per side, so both court slots reference index 0. */
function startPositions(format: MatchFormat): { A: CourtPositions; B: CourtPositions } {
  return format === "singles"
    ? { A: [0, 0], B: [0, 0] }
    : { A: [0, 1], B: [0, 1] };
}

export function hasWonGame(score: number, opponentScore: number, rules: SideOutRules): boolean {
  if (score < rules.targetScore) return false;
  return rules.winByTwo ? score - opponentScore >= 2 : true;
}

export function isGamePoint(state: SideOutState, rules: SideOutRules): boolean {
  if (state.gameStatus !== "in-progress") return false;
  const servingScore = state.score[state.serving];
  const receivingScore = state.score[other(state.serving)];
  return hasWonGame(servingScore + 1, receivingScore, rules);
}

function withFinishedGame(state: SideOutState, winner: SideId, rules: SideOutRules): SideOutState {
  const game: MatchGame = {
    gameNumber: state.gameResults.length + 1,
    scoreA: state.score.A,
    scoreB: state.score.B,
    winner,
  };
  const gameResults = [...state.gameResults, game];
  const won = { A: 0, B: 0 };
  for (const result of gameResults) won[result.winner] += 1;
  const matchOver = won[winner] >= gamesNeeded(rules.bestOf);
  return {
    ...state,
    gameResults,
    gameStatus: matchOver ? "match-over" : "game-over",
    gameWinner: winner,
    matchWinner: matchOver ? winner : null,
  };
}

export function reduceSideOut(
  session: SideOutSession,
  action: ScoringAction,
  rules: SideOutRules,
  format: MatchFormat,
): SideOutOutcome {
  const rulesIssues = validateRules(rules);
  if (rulesIssues.length > 0) return { ok: false, error: rulesIssues.join(" ") };

  const current = session.current;

  if (action.type === "undo") {
    if (session.history.length === 0) return { ok: false, error: "There is nothing to undo." };
    return {
      ok: true,
      session: {
        current: session.history[session.history.length - 1],
        history: session.history.slice(0, -1),
      },
      event: "undo",
    };
  }

  if (action.type === "start-next-game") {
    if (current.gameStatus !== "game-over" || current.gameWinner === null) {
      return { ok: false, error: "The next game can only start after a game ends." };
    }
    const next: SideOutState = {
      ...current,
      score: { A: 0, B: 0 },
      serving: current.gameWinner,
      serverNumber: 1,
      serverIndex: 0,
      initialServiceTurn: true,
      positions: startPositions(format),
      gameStatus: "in-progress",
      gameWinner: null,
    };
    return {
      ok: true,
      session: { current: next, history: [...session.history, current] },
      event: "next-game",
    };
  }

  if (current.gameStatus !== "in-progress") {
    return {
      ok: false,
      error:
        current.gameStatus === "match-over"
          ? "The match is over and cannot accept more rallies."
          : "The game is over. Start the next game first.",
    };
  }

  if (action.winner !== "A" && action.winner !== "B") {
    return { ok: false, error: "Unknown rally winner." };
  }

  const next: SideOutState = structuredClone(current);
  let event: SideOutEvent;

  if (action.winner === current.serving) {
    next.score[action.winner] += 1;
    if (format === "doubles") {
      const positions = next.positions[action.winner];
      next.positions[action.winner] = [positions[1], positions[0]];
    }
    event = "point";
    const opponent = other(action.winner);
    if (hasWonGame(next.score[action.winner], next.score[opponent], rules)) {
      const finished = withFinishedGame(next, action.winner, rules);
      return {
        ok: true,
        session: { current: finished, history: [...session.history, current] },
        event: finished.gameStatus === "match-over" ? "match-over" : "game-over",
      };
    }
  } else if (format === "doubles" && current.serverNumber === 1 && !current.initialServiceTurn) {
    next.serverNumber = 2;
    next.serverIndex = (1 - current.serverIndex) as 0 | 1;
    event = "second-server";
  } else {
    next.serving = other(current.serving);
    next.serverNumber = 1;
    next.initialServiceTurn = false;
    if (format === "doubles") {
      const positions = next.positions[next.serving];
      next.serverIndex = (next.score[next.serving] % 2 === 0 ? positions[0] : positions[1]) as 0 | 1;
    } else {
      next.serverIndex = 0;
    }
    event = "side-out";
  }

  return { ok: true, session: { current: next, history: [...session.history, current] }, event };
}

/** The player who should serve next, as an index into that side's player array. */
export function currentServerIndex(state: SideOutState, format: MatchFormat): 0 | 1 {
  return format === "singles" ? 0 : state.serverIndex;
}

export function currentServerNumber(state: SideOutState, format: MatchFormat): 1 | 2 {
  return format === "singles" ? 1 : state.serverNumber;
}

/**
 * Independently checks a stored session against the configured rules. Used by
 * commands so a crafted `match-over`/`game-over` flag can never stand in for
 * the real winning condition.
 */
export function validateSessionAgainstRules(
  session: SideOutSession,
  rules: SideOutRules,
  format?: MatchFormat,
): string[] {
  const issues: string[] = [...validateRules(rules)];
  if (issues.length > 0) return issues;
  const state = session.current;
  const won = gamesWon(state);
  const needed = gamesNeeded(rules.bestOf);
  const leader: SideId = won.A >= won.B ? "A" : "B";
  const leaderWins = Math.max(won.A, won.B);

  if (state.gameResults.length > rules.bestOf) {
    issues.push("More games were recorded than the best-of setting allows.");
  }
  state.gameResults.forEach((game, index) => {
    const winnerScore = game.winner === "A" ? game.scoreA : game.scoreB;
    const loserScore = game.winner === "A" ? game.scoreB : game.scoreA;
    if (!hasWonGame(winnerScore, loserScore, rules)) {
      issues.push(`Game ${index + 1} is not a valid winning score for the configured rules.`);
    }
  });

  // Once a game is over, the visible score must be exactly that game's result.
  const lastGame = state.gameResults[state.gameResults.length - 1];
  if (state.gameStatus !== "in-progress") {
    if (!lastGame || state.score.A !== lastGame.scoreA || state.score.B !== lastGame.scoreB) {
      issues.push("The displayed score does not match the last recorded game.");
    }
  }

  if (format) {
    for (const side of ["A", "B"] as SideId[]) {
      const [right, left] = state.positions[side];
      if (format === "singles") {
        if (right !== 0 || left !== 0) {
          issues.push(`Singles court positions must reference only player index 0 (side ${side}).`);
        }
      } else if (right === left) {
        issues.push(`Doubles court positions must reference two different players (side ${side}).`);
      }
    }
  }

  if (leaderWins >= needed) {
    if (state.gameStatus !== "match-over" || state.matchWinner !== leader) {
      issues.push("The recorded games already satisfy the match winning condition, but the match is not marked match-over.");
    }
  } else if (state.gameStatus === "match-over") {
    issues.push("The match is marked match-over before the configured winning condition.");
  }

  if (state.gameStatus === "game-over" && state.gameWinner && won[state.gameWinner] >= needed) {
    issues.push("A game is marked over although the match should already be over.");
  }

  if (
    state.gameStatus === "in-progress" &&
    (hasWonGame(state.score.A, state.score.B, rules) || hasWonGame(state.score.B, state.score.A, rules))
  ) {
    issues.push("The current game score already satisfies a winning condition but the game is still in progress.");
  }

  if (state.matchWinner !== null && state.matchWinner !== leader) {
    issues.push("The match winner does not agree with the recorded game results.");
  }
  return issues;
}

function isGameStartState(state: SideOutState, format: MatchFormat): boolean {
  const positions = startPositions(format);
  return (
    state.gameResults.length === 0 &&
    state.score.A === 0 &&
    state.score.B === 0 &&
    state.gameStatus === "in-progress" &&
    state.serverNumber === 1 &&
    state.serverIndex === 0 &&
    state.initialServiceTurn &&
    state.gameWinner === null &&
    state.matchWinner === null &&
    state.positions.A[0] === positions.A[0] &&
    state.positions.A[1] === positions.A[1] &&
    state.positions.B[0] === positions.B[0] &&
    state.positions.B[1] === positions.B[1]
  );
}

function isOneActionAhead(
  previous: SideOutState,
  next: SideOutState,
  rules: SideOutRules,
  format: MatchFormat,
): boolean {
  const actions: ScoringAction[] = [
    { type: "rally", winner: "A" },
    { type: "rally", winner: "B" },
    { type: "start-next-game" },
  ];
  return actions.some((action) => {
    const outcome = reduceSideOut({ current: previous, history: [] }, action, rules, format);
    return outcome.ok && JSON.stringify(outcome.session.current) === JSON.stringify(next);
  });
}

/**
 * A stored undo history must be a genuine forward scoring chain from the
 * match's initial state to the current state. This keeps a crafted backup from
 * injecting an unrelated (but individually valid) prior state for Undo.
 */
export function isEngineHistoryContinuous(
  session: SideOutSession,
  rules: SideOutRules,
  format: MatchFormat,
): boolean {
  if (validateRules(rules).length > 0) return false;
  if (session.history.length === 0) return true;
  if (!isGameStartState(session.history[0], format)) return false;
  const chain = [...session.history, session.current];
  for (let index = 1; index < chain.length; index += 1) {
    if (!isOneActionAhead(chain[index - 1], chain[index], rules, format)) return false;
  }
  return true;
}

// ————— Storage guards (the snapshot stores this state as JSON) —————

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isSideId(value: unknown): value is SideId {
  return value === "A" || value === "B";
}

function isGameResult(value: unknown, index: number): value is MatchGame {
  if (!isRecord(value)) return false;
  return (
    value.gameNumber === index + 1 &&
    isNonNegInt(value.scoreA) &&
    isNonNegInt(value.scoreB) &&
    isSideId(value.winner) &&
    (value.winner === "A" ? value.scoreA > value.scoreB : value.scoreB > value.scoreA)
  );
}

function isPositions(value: unknown): value is CourtPositions {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    value.every((entry) => entry === 0 || entry === 1)
  );
}

export function isSideOutState(value: unknown): value is SideOutState {
  if (!isRecord(value) || value.version !== SIDE_OUT_ENGINE_VERSION) return false;
  if (!isRecord(value.score) || !isNonNegInt(value.score.A) || !isNonNegInt(value.score.B)) return false;
  if (!isSideId(value.serving)) return false;
  if (value.serverNumber !== 1 && value.serverNumber !== 2) return false;
  if (value.serverIndex !== 0 && value.serverIndex !== 1) return false;
  if (typeof value.initialServiceTurn !== "boolean") return false;
  if (value.serverNumber === 2 && value.initialServiceTurn) return false;
  if (!isRecord(value.positions) || !isPositions(value.positions.A) || !isPositions(value.positions.B)) return false;
  if (!Array.isArray(value.gameResults) || !value.gameResults.every(isGameResult)) return false;
  if (value.gameStatus !== "in-progress" && value.gameStatus !== "game-over" && value.gameStatus !== "match-over") return false;
  if (value.gameWinner !== null && !isSideId(value.gameWinner)) return false;
  if (value.matchWinner !== null && !isSideId(value.matchWinner)) return false;

  const lastGame = value.gameResults[value.gameResults.length - 1];
  if (value.gameStatus === "in-progress") {
    if (value.gameWinner !== null || value.matchWinner !== null) return false;
  } else if (value.gameStatus === "game-over") {
    if (value.matchWinner !== null || value.gameWinner === null || lastGame?.winner !== value.gameWinner) return false;
  } else {
    if (value.matchWinner === null || value.gameWinner !== value.matchWinner || lastGame?.winner !== value.matchWinner) {
      return false;
    }
  }
  if (value.matchWinner !== null) {
    const won = { A: 0, B: 0 };
    for (const game of value.gameResults) won[game.winner] += 1;
    if (won[value.matchWinner] <= won[other(value.matchWinner)]) return false;
  }
  return true;
}

export function readEngineSession(engineState: unknown, undoHistory: unknown): SideOutSession | null {
  if (!isSideOutState(engineState)) return null;
  if (!Array.isArray(undoHistory) || !undoHistory.every(isSideOutState)) return null;
  return { current: engineState, history: undoHistory };
}

/** Snapshot mirror fields derived from the authoritative engine state. */
export function snapshotFields(
  session: SideOutSession,
  format: MatchFormat,
): {
  currentGame: number;
  score: SideOutScore;
  servingSide: SideId;
  serverNumber: 1 | 2;
  engineState: JsonObject;
  undoHistory: JsonValue[];
} {
  const current = session.current;
  return {
    currentGame: current.gameResults.length + 1,
    score: { ...current.score },
    servingSide: current.serving,
    serverNumber: currentServerNumber(current, format),
    engineState: current as unknown as JsonObject,
    undoHistory: session.history as unknown as JsonValue[],
  };
}
