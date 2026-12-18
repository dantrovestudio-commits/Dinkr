import type {
  ClubDatabase,
  ID,
  LiveMatchSnapshot,
  Match,
  MatchCategory,
  MatchFormat,
  MatchGame,
  MatchResultVersion,
  RatingEligibility,
  ScoringConfig,
  SideId,
} from "../types";
import {
  commandFailed,
  commandIssue,
  type CommandContext,
  type CommandResult,
} from "./result";
import { auditEntry as audit, commitDatabase as commit, unchangedDatabase as unchanged } from "./helpers";
import { isSessionPaused } from "../openPlayState";
import {
  createInitialState,
  gamesNeeded,
  hasWonGame,
  readEngineSession,
  reduceSideOut,
  snapshotFields,
  validateRules,
  validateSessionAgainstRules,
  type ScoringAction,
  type SideOutEvent,
} from "../scoring/sideOut";

/**
 * Match lifecycle commands (PRD Â§5.3â€“5.5, Â§13.3, Â§15.2).
 *
 * Rating effects are intentionally absent: completion records the result only.
 * Every command returns a fully validated database and its audit entries are
 * written in the same document transaction.
 */

export function defaultRatingEligibility(category: MatchCategory): RatingEligibility {
  switch (category) {
    case "open-play":
      return { eligible: true, reason: "Official club Open Play match." };
    case "tournament":
      return { eligible: false, reason: "Internal tournament eligibility requires explicit approval." };
    case "external-tournament":
      return { eligible: false, reason: "External tournament results never change the official club rating." };
    case "friendly":
      return { eligible: false, reason: "Friendly matches are not rating-eligible." };
    case "practice":
      return { eligible: false, reason: "Practice matches are not rating-eligible." };
    case "event":
      return { eligible: false, reason: "Event match eligibility depends on its approved match type." };
    case "standalone":
    default:
      return { eligible: false, reason: "Standalone matches are not an approved rating-eligible category." };
  }
}

function validateScoringConfig(scoring: ScoringConfig) {
  const issues = [];
  if (scoring.mode !== "side-out") {
    issues.push(commandIssue("scoring.mode", "Traditional side-out scoring is the only supported mode."));
  }
  for (const message of validateRules(scoring)) {
    issues.push(commandIssue("scoring", message));
  }
  return issues;
}

function validateSides(
  db: ClubDatabase,
  format: MatchFormat,
  sideA: ID[],
  sideB: ID[],
) {
  const issues = [];
  const expected = format === "singles" ? 1 : 2;
  if (sideA.length !== expected) {
    issues.push(commandIssue("sideA", `${format} requires exactly ${expected} player(s) on side A.`));
  }
  if (sideB.length !== expected) {
    issues.push(commandIssue("sideB", `${format} requires exactly ${expected} player(s) on side B.`));
  }
  const all = [...sideA, ...sideB];
  if (new Set(all).size !== all.length) {
    issues.push(commandIssue("players", "A player cannot appear more than once in the same match."));
  }
  for (const id of all) {
    const player = db.players.find((candidate) => candidate.id === id);
    if (!player) {
      issues.push(commandIssue("players", `Unknown player "${id}".`));
    } else if (player.status !== "active") {
      issues.push(commandIssue("players", `"${player.fullName}" is inactive and cannot be assigned to a new match.`));
    }
  }
  return issues;
}

function sideOf(db: ClubDatabase, ids: ID[], label: string) {
  return {
    label:
      ids
        .map((id) => db.players.find((player) => player.id === id)?.fullName ?? id)
        .join(" & ") || label,
    players: ids.map((id) => ({
      playerId: id,
      name: db.players.find((player) => player.id === id)?.fullName ?? id,
    })),
  };
}

export interface CreateMatchInput {
  format: MatchFormat;
  sideA: ID[];
  sideB: ID[];
  scoring: ScoringConfig;
  category?: MatchCategory;
  notes?: string;
  /** Optional Open Play context; both are validated against the session. */
  sessionId?: ID | null;
  tournamentId?: ID | null;
  courtId?: ID | null;
  scheduledOrder?: number | null;
}

export interface MatchAssignmentInput {
  format: MatchFormat;
  sideA: ID[];
  sideB: ID[];
  sessionId?: ID | null;
  tournamentId?: ID | null;
  courtId?: ID | null;
  scheduledOrder?: number | null;
  /** Players already in the match: they may stay even if no longer available. */
  existingPlayerIds?: ID[];
}

/**
 * Shared assignment validation for creating and editing scheduled matches.
 * Session-linked matches must use players who are on that session's roster and
 * currently present/late; a court must exist and belong to the session.
 */
export function validateMatchAssignment(db: ClubDatabase, input: MatchAssignmentInput) {
  const issues = [...validateSides(db, input.format, input.sideA, input.sideB)];
  const sessionId = input.sessionId ?? null;
  const tournamentId = input.tournamentId ?? null;
  const courtId = input.courtId ?? null;
  const scheduledOrder = input.scheduledOrder ?? null;
  const existingPlayerIds = new Set(input.existingPlayerIds ?? []);
  if (sessionId !== null && tournamentId !== null) {
    issues.push(commandIssue("context", "A match cannot belong to both a session and a tournament."));
  }

  if (scheduledOrder !== null && (!Number.isInteger(scheduledOrder) || scheduledOrder < 0)) {
    issues.push(commandIssue("scheduledOrder", "Queue position must be a whole number of at least 0."));
  }
  if (courtId !== null && !db.courts.some((court) => court.id === courtId)) {
    issues.push(commandIssue("courtId", "Choose an existing court."));
  }
  if (tournamentId !== null) {
    const tournament = db.tournaments.find((candidate) => candidate.id === tournamentId);
    if (!tournament) {
      issues.push(commandIssue("tournamentId", "Unknown tournament."));
    } else if (courtId !== null && !tournament.courtIds.includes(courtId)) {
      issues.push(commandIssue("courtId", "That court is not assigned to this tournament."));
    }
  }

  if (sessionId !== null) {
    const session = db.openPlaySessions.find((candidate) => candidate.id === sessionId);
    if (!session) {
      issues.push(commandIssue("sessionId", "Unknown Open Play session."));
    } else if (courtId !== null && !session.courtIds.includes(courtId)) {
      issues.push(commandIssue("courtId", "That court is not assigned to this session."));
    }
    for (const playerId of [...input.sideA, ...input.sideB]) {
      const player = db.players.find((candidate) => candidate.id === playerId);
      const participant = db.sessionParticipants.find(
        (candidate) => candidate.sessionId === sessionId && candidate.playerId === playerId,
      );
      if (!participant) {
        issues.push(commandIssue("players", `"${player?.fullName ?? playerId}" is not on the session roster.`));
      } else if (
        participant.status !== "present" &&
        participant.status !== "late" &&
        !existingPlayerIds.has(playerId)
      ) {
        issues.push(
          commandIssue(
            "players",
            `"${player?.fullName ?? playerId}" is not available for assignment (${participant.status}).`,
          ),
        );
      }
    }
  }
  return issues;
}

export function createMatch(
  db: ClubDatabase,
  input: CreateMatchInput,
  ctx: CommandContext,
): CommandResult<ID> {
  const sessionId = input.sessionId ?? null;
  const tournamentId = input.tournamentId ?? null;
  const courtId = input.courtId ?? null;
  const scheduledOrder = input.scheduledOrder ?? null;
  const category = input.category ?? "standalone";
  const issues = [
    ...validateMatchAssignment(db, { ...input, sessionId, tournamentId, courtId, scheduledOrder }),
    ...validateScoringConfig(input.scoring),
  ];
  if (sessionId !== null && category !== "open-play") {
    issues.push(commandIssue("category", "A session-linked match must use the open-play category."));
  }
  if (tournamentId !== null && category !== "tournament") {
    issues.push(commandIssue("category", "A tournament-linked match must use the tournament category."));
  }
  if (issues.length > 0) return commandFailed(issues);

  const match: Match = {
    id: ctx.createId(),
    category,
    sessionId,
    eventId: null,
    tournamentId,
    format: input.format,
    sides: {
      A: sideOf(db, input.sideA, "Side A"),
      B: sideOf(db, input.sideB, "Side B"),
    },
    scoring: { ...input.scoring },
    games: [],
    winner: null,
    courtId,
    scheduledOrder,
    status: "scheduled",
    ratingEligibility: defaultRatingEligibility(category),
    resultVersion: 0,
    createdAt: ctx.now,
    startedAt: null,
    completedAt: null,
    updatedAt: ctx.now,
    notes: input.notes?.trim() ?? "",
    voidReason: null,
    voidedAt: null,
    hostLabel: null,
  };
  const next: ClubDatabase = { ...db, matches: [...db.matches, match] };
  return commit(next, match.id, [
    audit(
      ctx,
      "match.create",
      "match",
      match.id,
      `Match created: ${match.sides.A.label} vs ${match.sides.B.label} (${match.format}).`,
    ),
  ]);
}

/** Edits only an unstarted match; scoring, format and match context are immutable. */
export function updateScheduledMatch(
  db: ClubDatabase,
  input: { matchId: ID; sideA?: ID[]; sideB?: ID[]; courtId: ID | null; scheduledOrder: number | null },
  ctx: CommandContext,
): CommandResult {
  const existing = db.matches.find((candidate) => candidate.id === input.matchId);
  if (!existing) return commandFailed([commandIssue("matchId", "Unknown match.")]);
  if (existing.status !== "scheduled") {
    return commandFailed([commandIssue("matchId", "Only a scheduled match can be edited.")]);
  }
  const sideA = input.sideA ?? existing.sides.A.players.map((player) => player.playerId);
  const sideB = input.sideB ?? existing.sides.B.players.map((player) => player.playerId);
  const issues = validateMatchAssignment(db, {
    format: existing.format,
    sideA,
    sideB,
    sessionId: existing.sessionId,
    tournamentId: existing.tournamentId,
    courtId: input.courtId,
    scheduledOrder: input.scheduledOrder,
    existingPlayerIds: [...existing.sides.A.players, ...existing.sides.B.players].map((p) => p.playerId),
  });
  if (issues.length > 0) return commandFailed(issues);

  // Sides are only rebuilt when both are supplied; scheduling keeps the stored snapshots.
  const sides =
    input.sideA !== undefined && input.sideB !== undefined
      ? { A: sideOf(db, input.sideA, "Side A"), B: sideOf(db, input.sideB, "Side B") }
      : existing.sides;
  if (
    JSON.stringify(existing.sides) === JSON.stringify(sides) &&
    existing.courtId === input.courtId &&
    existing.scheduledOrder === input.scheduledOrder
  ) {
    return unchanged(db, undefined);
  }
  const matches = db.matches.map((candidate) =>
    candidate.id === existing.id
      ? {
          ...candidate,
          sides,
          courtId: input.courtId,
          scheduledOrder: input.scheduledOrder,
          updatedAt: ctx.now,
        }
      : candidate,
  );
  return commit({ ...db, matches }, undefined, [
    audit(
      ctx,
      "match.update",
      "match",
      existing.id,
      `Scheduled match updated: ${sides.A.label} vs ${sides.B.label}.`,
    ),
  ]);
}

export function startMatch(
  db: ClubDatabase,
  input: { matchId: ID; firstServer: SideId },
  ctx: CommandContext,
): CommandResult {
  const match = db.matches.find((candidate) => candidate.id === input.matchId);
  if (!match) return commandFailed([commandIssue("matchId", "Unknown match.")]);
  if (match.status !== "scheduled") {
    return commandFailed([commandIssue("matchId", "Only a scheduled match can be started.")]);
  }
  if (db.liveMatchSnapshots.some((snapshot) => snapshot.matchId === match.id)) {
    return commandFailed([commandIssue("matchId", "This match already has a live snapshot.")]);
  }
  if (input.firstServer !== "A" && input.firstServer !== "B") {
    return commandFailed([commandIssue("firstServer", "Choose which side serves first.")]);
  }
  const scoringIssues = validateScoringConfig(match.scoring);
  if (scoringIssues.length > 0) return commandFailed(scoringIssues);
  if (match.sessionId) {
    const session = db.openPlaySessions.find((candidate) => candidate.id === match.sessionId);
    if (!session) {
      return commandFailed([commandIssue("matchId", "This match references an unknown Open Play session.")]);
    }
    if (isSessionPaused(db, session.id)) {
      return commandFailed([commandIssue("matchId", "This Open Play session is paused. Resume it before starting a match.")]);
    }
  }

  const session = { current: createInitialState(input.firstServer, match.format), history: [] };
  const fields = snapshotFields(session, match.format);
  const snapshot: LiveMatchSnapshot = {
    id: ctx.createId(),
    matchId: match.id,
    currentGame: fields.currentGame,
    score: fields.score,
    servingSide: fields.servingSide,
    serverNumber: fields.serverNumber,
    timeouts: { A: 0, B: 0 },
    paused: false,
    undoHistory: fields.undoHistory,
    engineState: fields.engineState,
    lastSavedAt: ctx.now,
  };
  const matches = db.matches.map((candidate) =>
    candidate.id === match.id
      ? { ...candidate, status: "in-progress" as const, startedAt: ctx.now, updatedAt: ctx.now }
      : candidate,
  );
  const next: ClubDatabase = {
    ...db,
    matches,
    liveMatchSnapshots: [...db.liveMatchSnapshots, snapshot],
  };
  return commit(next, undefined, [
    audit(ctx, "match.start", "match", match.id, `Match started; ${input.firstServer === "A" ? match.sides.A.label : match.sides.B.label} serves first.`),
  ]);
}

export interface ScoreMatchValue {
  event: SideOutEvent;
  gameOver: boolean;
  matchOver: boolean;
}

/** One atomic action for the UI: create the scheduled match and start it, or change nothing. */
export function createAndStartMatch(
  db: ClubDatabase,
  input: CreateMatchInput & { firstServer: SideId },
  ctx: CommandContext,
): CommandResult<ID> {
  const created = createMatch(db, input, ctx);
  if (!created.ok) return created;
  const started = startMatch(created.db, { matchId: created.value, firstServer: input.firstServer }, ctx);
  if (!started.ok) return started;
  return {
    ok: true,
    db: started.db,
    value: created.value,
    activity: [...created.activity, ...started.activity],
  };
}

export function scoreMatch(
  db: ClubDatabase,
  input: { matchId: ID; action: ScoringAction },
  ctx: CommandContext,
): CommandResult<ScoreMatchValue> {
  const match = db.matches.find((candidate) => candidate.id === input.matchId);
  if (!match) return commandFailed([commandIssue("matchId", "Unknown match.")]);
  if (match.status !== "in-progress") {
    return commandFailed([commandIssue("matchId", "Only an in-progress match can be scored.")]);
  }
  const snapshotIndex = db.liveMatchSnapshots.findIndex((snapshot) => snapshot.matchId === match.id);
  if (snapshotIndex < 0) {
    return commandFailed([commandIssue("matchId", "This match has no saved scoring state.")]);
  }
  const snapshot = db.liveMatchSnapshots[snapshotIndex];
  const session = readEngineSession(snapshot.engineState, snapshot.undoHistory);
  if (!session) {
    return commandFailed([
      commandIssue("matchId", "The saved scoring state couldn't be read. Void the match or restore a backup."),
    ]);
  }
  const beforeIssues = validateSessionAgainstRules(session, match.scoring, match.format);
  if (beforeIssues.length > 0) {
    return commandFailed(beforeIssues.map((message) => commandIssue("matchId", message)));
  }

  const outcome = reduceSideOut(session, input.action, match.scoring, match.format);
  if (!outcome.ok) return commandFailed([commandIssue("action", outcome.error)]);
  const afterIssues = validateSessionAgainstRules(outcome.session, match.scoring, match.format);
  if (afterIssues.length > 0) {
    return commandFailed(afterIssues.map((message) => commandIssue("matchId", message)));
  }

  const fields = snapshotFields(outcome.session, match.format);
  const snapshots = db.liveMatchSnapshots.map((candidate, index) =>
    index === snapshotIndex
      ? { ...candidate, ...fields, lastSavedAt: ctx.now }
      : candidate,
  );
  const matches = db.matches.map((candidate) =>
    candidate.id === match.id ? { ...candidate, updatedAt: ctx.now } : candidate,
  );
  const gameOver = outcome.event === "game-over" || outcome.event === "match-over";
  const matchOver = outcome.event === "match-over";
  const activity = gameOver
    ? [
        audit(
          ctx,
          "match.game-complete",
          "match",
          match.id,
          `Game ${outcome.session.current.gameResults.length} won by ${
            outcome.session.current.gameWinner === "A" ? match.sides.A.label : match.sides.B.label
          }${matchOver ? ". Match ready to confirm." : "."}`,
        ),
      ]
    : outcome.event === "next-game"
      ? [audit(ctx, "match.game-start", "match", match.id, `Game ${outcome.session.current.gameResults.length + 1} started.`)]
      : [];

  const next: ClubDatabase = { ...db, matches, liveMatchSnapshots: snapshots };
  return commit(next, { event: outcome.event, gameOver, matchOver }, activity);
}

export function completeMatch(
  db: ClubDatabase,
  input: { matchId: ID },
  ctx: CommandContext,
): CommandResult {
  const match = db.matches.find((candidate) => candidate.id === input.matchId);
  if (!match) return commandFailed([commandIssue("matchId", "Unknown match.")]);
  if (match.status !== "in-progress") {
    return commandFailed([commandIssue("matchId", "Only an in-progress match can be completed.")]);
  }
  const snapshot = db.liveMatchSnapshots.find((candidate) => candidate.matchId === match.id);
  if (!snapshot) return commandFailed([commandIssue("matchId", "This match has no saved scoring state.")]);
  const session = readEngineSession(snapshot.engineState, snapshot.undoHistory);
  if (!session) {
    return commandFailed([commandIssue("matchId", "The saved scoring state couldn't be read.")]);
  }
  const ruleIssues = validateSessionAgainstRules(session, match.scoring, match.format);
  if (ruleIssues.length > 0) {
    return commandFailed(ruleIssues.map((message) => commandIssue("matchId", message)));
  }
  if (session.current.gameStatus !== "match-over" || session.current.matchWinner === null) {
    return commandFailed([commandIssue("matchId", "The match hasn't reached its winning condition yet.")]);
  }
  if (session.current.gameResults.length === 0) {
    return commandFailed([commandIssue("matchId", "The recorded game count isn't valid.")]);
  }

  const games = session.current.gameResults;
  const winner = session.current.matchWinner;
  const version: MatchResultVersion = {
    id: ctx.createId(),
    matchId: match.id,
    version: 1,
    games,
    winner,
    correctionReason: null,
    timestamp: ctx.now,
    hostLabel: null,
  };
  const matches = db.matches.map((candidate) =>
    candidate.id === match.id
      ? {
          ...candidate,
          status: "completed" as const,
          games,
          winner,
          completedAt: ctx.now,
          resultVersion: 1,
          updatedAt: ctx.now,
        }
      : candidate,
  );
  const next: ClubDatabase = {
    ...db,
    matches,
    liveMatchSnapshots: db.liveMatchSnapshots.filter((candidate) => candidate.matchId !== match.id),
    matchResultVersions: [...db.matchResultVersions, version],
  };
  return commit(next, undefined, [
    audit(
      ctx,
      "match.complete",
      "match",
      match.id,
      `Match completed: ${winner === "A" ? match.sides.A.label : match.sides.B.label} won ${games.length} game(s). No rating was applied.`,
    ),
  ]);
}

export function voidMatch(
  db: ClubDatabase,
  input: { matchId: ID; reason: string },
  ctx: CommandContext,
): CommandResult {
  const match = db.matches.find((candidate) => candidate.id === input.matchId);
  if (!match) return commandFailed([commandIssue("matchId", "Unknown match.")]);
  if (match.status === "void") return commandFailed([commandIssue("matchId", "This match is already void.")]);
  const reason = input.reason.trim();
  if (!reason) return commandFailed([commandIssue("reason", "A reason is required to void a match.")]);

  const matches = db.matches.map((candidate) =>
    candidate.id === match.id
      ? { ...candidate, status: "void" as const, voidReason: reason, voidedAt: ctx.now, updatedAt: ctx.now }
      : candidate,
  );
  const next: ClubDatabase = {
    ...db,
    matches,
    liveMatchSnapshots: db.liveMatchSnapshots.filter((candidate) => candidate.matchId !== match.id),
  };
  return commit(next, undefined, [
    audit(ctx, "match.void", "match", match.id, `Match voided: ${reason}`),
  ]);
}

// ————— Direct result recording for tournament matches (M9.3) —————

export interface RecordedGameInput {
  scoreA: number;
  scoreB: number;
}

/**
 * Records a final result for a scheduled tournament match using the match's
 * own stored scoring rules. Only the first result is accepted: correction
 * policy is unresolved (§18.9), so completed results stay protected.
 */
export function recordMatchResult(
  db: ClubDatabase,
  input: { matchId: ID; games: RecordedGameInput[] },
  ctx: CommandContext,
): CommandResult<{ winner: SideId; games: MatchGame[] }> {
  const match = db.matches.find((candidate) => candidate.id === input.matchId);
  if (!match) return commandFailed([commandIssue("matchId", "Unknown match.")]);
  if (match.tournamentId === null) {
    return commandFailed([commandIssue("matchId", "Only tournament matches can record a result this way.")]);
  }
  if (!db.tournaments.some((tournament) => tournament.id === match.tournamentId)) {
    return commandFailed([commandIssue("matchId", "The match's tournament is missing.")]);
  }
  if (match.status === "completed") {
    return commandFailed([
      commandIssue("matchId", "This match already has a result. Result correction is not approved yet."),
    ]);
  }
  if (match.status !== "scheduled") {
    return commandFailed([commandIssue("matchId", "Only a scheduled match can receive a result.")]);
  }
  if (db.liveMatchSnapshots.some((snapshot) => snapshot.matchId === match.id)) {
    return commandFailed([
      commandIssue("matchId", "This match has live scoring state; finish it through the scoring screen or void it."),
    ]);
  }
  const ruleIssues = validateRules(match.scoring);
  if (ruleIssues.length > 0) {
    return commandFailed(ruleIssues.map((message) => commandIssue("scoring", message)));
  }
  if (!Array.isArray(input.games) || input.games.length === 0) {
    return commandFailed([commandIssue("games", "Enter at least one game score.")]);
  }
  if (input.games.length > match.scoring.bestOf) {
    return commandFailed([
      commandIssue("games", `A best-of-${match.scoring.bestOf} match cannot have more than ${match.scoring.bestOf} games.`),
    ]);
  }

  const needed = gamesNeeded(match.scoring.bestOf);
  let winsA = 0;
  let winsB = 0;
  const games: MatchGame[] = [];
  for (let index = 0; index < input.games.length; index += 1) {
    const { scoreA, scoreB } = input.games[index];
    if (!Number.isInteger(scoreA) || !Number.isInteger(scoreB) || scoreA < 0 || scoreB < 0) {
      return commandFailed([commandIssue("games", `Game ${index + 1} needs whole, non-negative scores.`)]);
    }
    if (scoreA === scoreB) {
      return commandFailed([commandIssue("games", `Game ${index + 1} cannot end in a tie.`)]);
    }
    if (winsA >= needed || winsB >= needed) {
      return commandFailed([commandIssue("games", "A game cannot follow a decided match.")]);
    }
    const winner: SideId = scoreA > scoreB ? "A" : "B";
    if (!hasWonGame(Math.max(scoreA, scoreB), Math.min(scoreA, scoreB), match.scoring)) {
      return commandFailed([
        commandIssue(
          "games",
          `Game ${index + 1} (${scoreA}–${scoreB}) is not a valid winning score for target ${match.scoring.targetScore}${match.scoring.winByTwo ? " with win by 2" : ""}.`,
        ),
      ]);
    }
    if (winner === "A") winsA += 1;
    else winsB += 1;
    games.push({ gameNumber: index + 1, scoreA, scoreB, winner });
  }
  if (winsA !== needed && winsB !== needed) {
    return commandFailed([commandIssue("games", `The match is not finished: one side needs ${needed} game win(s).`)]);
  }

  const winner: SideId = winsA > winsB ? "A" : "B";
  const version: MatchResultVersion = {
    id: ctx.createId(),
    matchId: match.id,
    version: 1,
    games,
    winner,
    correctionReason: null,
    timestamp: ctx.now,
    hostLabel: null,
  };
  const matches = db.matches.map((candidate) =>
    candidate.id === match.id
      ? {
          ...candidate,
          status: "completed" as const,
          games,
          winner,
          completedAt: ctx.now,
          resultVersion: 1,
          updatedAt: ctx.now,
        }
      : candidate,
  );
  const next: ClubDatabase = {
    ...db,
    matches,
    matchResultVersions: [...db.matchResultVersions, version],
  };
  return commit(next, { winner, games }, [
    audit(
      ctx,
      "match.result-record",
      "match",
      match.id,
      `Result recorded for ${match.sides.A.label} vs ${match.sides.B.label}: ${games
        .map((game) => `${game.scoreA}–${game.scoreB}`)
        .join(", ")}. No rating was applied.`,
    ),
  ]);
}
