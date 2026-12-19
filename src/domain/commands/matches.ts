import type {
  ClubDatabase,
  ID,
  LiveMatchSnapshot,
  Match,
  MatchAssignmentOrigin,
  MatchCategory,
  MatchFormat,
  MatchGame,
  MatchResultKind,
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
  validateApprovedRules,
  validateSessionAgainstRules,
  type ScoringAction,
  type SideOutEvent,
} from "../scoring/sideOut";
import { ratingEligibilityForMatch } from "../rating/engine";
import { replayRatingLedger } from "../rating/replay";
import { advanceTournamentBracket, dependentTournamentMatchIds } from "../tournaments/progression";

/**
 * Match lifecycle commands (PRD §5.3–5.5, §13.3, §15.2).
 *
 * Every command returns a fully validated database and its audit entries are
 * written in the same document transaction. Completed eligible results update
 * the rating ledger through deterministic replay, never by editing old rows.
 */

function categoryIneligibilityReason(category: MatchCategory): string {
  switch (category) {
    case "tournament":
      return "Internal tournament eligibility requires explicit approval as a mini-tournament.";
    case "external-tournament":
      return "External tournament results never change the official club rating.";
    case "friendly":
      return "Friendly matches are not rating-eligible.";
    case "practice":
      return "Practice matches are not rating-eligible.";
    case "exhibition":
      return "Exhibition matches are not rating-eligible.";
    case "event":
      return "Event matches are not rating-eligible without an approved match category.";
    case "standalone":
    default:
      return "Standalone matches are not an approved rating-eligible category.";
  }
}

/** Eligibility for a match with no final result yet. */
export function defaultRatingEligibility(category: MatchCategory): RatingEligibility {
  const eligibleCategory = category === "open-play" || category === "internal-mini-tournament";
  return {
    eligible: false,
    reason: eligibleCategory
      ? "The match is not completed; ratings apply only after a valid completed result."
      : categoryIneligibilityReason(category),
  };
}

function eligibilityFor(
  category: MatchCategory,
  status: Match["status"],
  resultKind: MatchResultKind,
): RatingEligibility {
  if (status === "completed") return ratingEligibilityForMatch({ category, status, resultKind });
  if (status === "void") return { eligible: false, reason: "Voided matches are not rating-eligible." };
  if (status === "in-progress") return { eligible: false, reason: "In-progress matches are not rating-eligible." };
  return defaultRatingEligibility(category);
}

function sidePlayerIds(match: Pick<Match, "sides">): ID[] {
  return [...match.sides.A.players, ...match.sides.B.players].map((player) => player.playerId);
}

/** Assignment clears the waiting interval: no waiting accrues while reserved. */
function reserveWaiting(
  db: ClubDatabase,
  sessionId: ID | null,
  playerIds: ID[],
  now: string,
): ClubDatabase["sessionParticipants"] {
  if (sessionId === null || playerIds.length === 0) return db.sessionParticipants;
  const ids = new Set(playerIds);
  return db.sessionParticipants.map((participant) =>
    participant.sessionId === sessionId && ids.has(participant.playerId) && participant.lastAvailableAt !== null
      ? { ...participant, lastAvailableAt: null, updatedAt: now }
      : participant,
  );
}

/**
 * Releases the waiting interval at a match completion/removal. A player still
 * reserved by another scheduled or in-progress match keeps accruing nothing.
 */
function restartWaiting(
  db: ClubDatabase,
  sessionId: ID | null,
  playerIds: ID[],
  now: string,
  exceptMatchId: ID,
): ClubDatabase["sessionParticipants"] {
  if (sessionId === null || playerIds.length === 0) return db.sessionParticipants;
  const reserved = new Set<ID>();
  for (const match of db.matches) {
    if (match.id === exceptMatchId || match.sessionId !== sessionId) continue;
    if (match.status !== "scheduled" && match.status !== "in-progress") continue;
    for (const id of sidePlayerIds(match)) reserved.add(id);
  }
  const ids = new Set(playerIds);
  return db.sessionParticipants.map((participant) =>
    participant.sessionId === sessionId &&
    ids.has(participant.playerId) &&
    !reserved.has(participant.playerId) &&
    (participant.status === "present" || participant.status === "late")
      ? { ...participant, lastAvailableAt: now, updatedAt: now }
      : participant,
  );
}

function validateScoringConfig(scoring: ScoringConfig) {
  const issues = [];
  if (scoring.mode !== "side-out") {
    issues.push(commandIssue("scoring.mode", "Traditional side-out scoring is the only supported mode."));
  }
  for (const message of validateApprovedRules(scoring)) {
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
  scheduledStartAt?: string | null;
  locked?: boolean;
  assignmentOrigin?: MatchAssignmentOrigin;
  overrideReason?: string | null;
}

export interface MatchAssignmentInput {
  format: MatchFormat;
  sideA: ID[];
  sideB: ID[];
  sessionId?: ID | null;
  tournamentId?: ID | null;
  courtId?: ID | null;
  scheduledOrder?: number | null;
  scheduledStartAt?: string | null;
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
  if (input.scheduledStartAt !== undefined && input.scheduledStartAt !== null) {
    if (Number.isNaN(Date.parse(input.scheduledStartAt))) {
      issues.push(commandIssue("scheduledStartAt", "Scheduled start must be a valid ISO-8601 timestamp."));
    }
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
  const scheduledStartAt = input.scheduledStartAt ?? null;
  const category = input.category ?? "standalone";
  const issues = [
    ...validateMatchAssignment(db, { ...input, sessionId, tournamentId, courtId, scheduledOrder, scheduledStartAt }),
    ...validateScoringConfig(input.scoring),
  ];
  if (sessionId !== null && category !== "open-play") {
    issues.push(commandIssue("category", "A session-linked match must use the open-play category."));
  }
  if (tournamentId !== null && category !== "tournament") {
    issues.push(commandIssue("category", "A tournament-linked match must use the tournament category."));
  }
  if (sessionId !== null) {
    const session = db.openPlaySessions.find((candidate) => candidate.id === sessionId);
    if (session && isSessionPaused(db, session.id)) {
      issues.push(commandIssue("sessionId", "This Open Play session is paused. Resume it before assigning a new match."));
    }
  }
  const overrideReason = input.overrideReason?.trim() || null;
  if (issues.length > 0) return commandFailed(issues);

  const playerIds = [...input.sideA, ...input.sideB];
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
    ratingParameters: { ...db.settings.ratingParameters },
    games: [],
    winner: null,
    courtId,
    scheduledOrder,
    scheduledStartAt,
    status: "scheduled",
    resultKind: "played",
    administrativeReason: null,
    administrativeActor: null,
    ratingEligibility: defaultRatingEligibility(category),
    resultVersion: 0,
    locked: input.locked ?? false,
    assignmentOrigin: input.assignmentOrigin ?? "manual",
    overrideReason,
    reviewRequired: false,
    reviewReason: null,
    createdAt: ctx.now,
    startedAt: null,
    completedAt: null,
    updatedAt: ctx.now,
    notes: input.notes?.trim() ?? "",
    voidReason: null,
    voidedAt: null,
    hostLabel: null,
  };
  const next: ClubDatabase = {
    ...db,
    matches: [...db.matches, match],
    sessionParticipants: reserveWaiting(db, sessionId, playerIds, ctx.now),
  };
  return commit(next, match.id, [
    audit(
      ctx,
      "match.create",
      "match",
      match.id,
      `Match created: ${match.sides.A.label} vs ${match.sides.B.label} (${match.format})${overrideReason ? ` [override: ${overrideReason}]` : ""}.`,
    ),
  ]);
}

/** Edits only an unstarted, unlocked match; scoring, format and context are immutable. */
export function updateScheduledMatch(
  db: ClubDatabase,
  input: {
    matchId: ID;
    sideA?: ID[];
    sideB?: ID[];
    courtId: ID | null;
    scheduledOrder: number | null;
    scheduledStartAt?: string | null;
  },
  ctx: CommandContext,
): CommandResult {
  const existing = db.matches.find((candidate) => candidate.id === input.matchId);
  if (!existing) return commandFailed([commandIssue("matchId", "Unknown match.")]);
  if (existing.status !== "scheduled") {
    return commandFailed([commandIssue("matchId", "Only a scheduled match can be edited.")]);
  }
  if (existing.locked) {
    return commandFailed([commandIssue("matchId", "This match is locked. Unlock it explicitly before editing.")]);
  }
  const sideA = input.sideA ?? existing.sides.A.players.map((player) => player.playerId);
  const sideB = input.sideB ?? existing.sides.B.players.map((player) => player.playerId);
  const scheduledStartAt = input.scheduledStartAt === undefined ? existing.scheduledStartAt : input.scheduledStartAt;
  const issues = validateMatchAssignment(db, {
    format: existing.format,
    sideA,
    sideB,
    sessionId: existing.sessionId,
    tournamentId: existing.tournamentId,
    courtId: input.courtId,
    scheduledOrder: input.scheduledOrder,
    scheduledStartAt,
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
    existing.scheduledOrder === input.scheduledOrder &&
    existing.scheduledStartAt === scheduledStartAt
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
          scheduledStartAt,
          updatedAt: ctx.now,
        }
      : candidate,
  );
  // Move the waiting reservation with the edited assignment.
  const beforeIds = new Set(sidePlayerIds(existing));
  const afterIds = new Set([...sideA, ...sideB]);
  const removed = [...beforeIds].filter((id) => !afterIds.has(id));
  const added = [...afterIds].filter((id) => !beforeIds.has(id));
  const withMatches: ClubDatabase = { ...db, matches };
  const released = restartWaiting(withMatches, existing.sessionId, removed, ctx.now, existing.id);
  const reserved = reserveWaiting({ ...withMatches, sessionParticipants: released }, existing.sessionId, added, ctx.now);
  return commit({ ...withMatches, sessionParticipants: reserved }, undefined, [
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

/**
 * Applies deterministic rating replay after a result change. Ineligible
 * matches produce no ledger rows; eligible ones are appended/superseded.
 */
function applyRatingReplay(
  db: ClubDatabase,
  ctx: CommandContext,
  reason: string,
): { db: ClubDatabase; activity: ReturnType<typeof audit>[] } {
  const replay = replayRatingLedger(db, ctx, { reason });
  if (!replay.changed) return { db, activity: [] };
  return {
    db: replay.db,
    activity: [
      audit(
        ctx,
        "rating.replay",
        "rating-application",
        null,
        `Rating replay (${reason}): ${replay.appended} application(s) appended, ${replay.superseded} superseded. History is preserved.`,
      ),
    ],
  };
}

/**
 * Materializes any bracket node unlocked by a newly recorded result. Only
 * missing nodes are created; existing matches and results are never rewritten.
 */
function advanceBracketAfterResult(
  db: ClubDatabase,
  tournamentId: ID | null,
  ctx: CommandContext,
): { db: ClubDatabase; activity: ReturnType<typeof audit>[] } {
  if (tournamentId === null) return { db, activity: [] };
  const tournament = db.tournaments.find((candidate) => candidate.id === tournamentId);
  if (!tournament) return { db, activity: [] };
  const advanced = advanceTournamentBracket({
    tournament,
    entries: db.tournamentEntries.filter((entry) => entry.tournamentId === tournamentId),
    matches: db.matches,
    references: db.tournamentMatchReferences,
    players: db.players,
    settings: db.settings,
    now: ctx.now,
    createId: ctx.createId,
  });
  if (advanced.createdMatchIds.length === 0 && advanced.createdByeCount === 0) return { db, activity: [] };
  return {
    db: { ...db, matches: advanced.matches, tournamentMatchReferences: advanced.references },
    activity: [
      audit(
        ctx,
        "tournament.progression",
        "tournament",
        tournamentId,
        `Bracket advanced: ${advanced.createdMatchIds.length} match(es) created${advanced.createdByeCount > 0 ? `, ${advanced.createdByeCount} bye(s) recorded` : ""}.`,
      ),
    ],
  };
}

/** Flags already-linked downstream bracket matches for explicit host review. */
function flagDependentTournamentMatches(
  db: ClubDatabase,
  sourceMatchId: ID,
  reason: string,
  ctx: CommandContext,
): ClubDatabase {
  const dependentIds = new Set(dependentTournamentMatchIds(db.tournamentMatchReferences, sourceMatchId));
  if (dependentIds.size === 0) return db;
  return {
    ...db,
    matches: db.matches.map((candidate) =>
      dependentIds.has(candidate.id)
        ? { ...candidate, reviewRequired: true, reviewReason: reason, updatedAt: ctx.now }
        : candidate,
    ),
  };
}

function currentResultVersion(
  match: Match,
  resultKind: MatchResultKind,
  games: MatchGame[],
  winner: SideId,
  ctx: CommandContext,
  extra: { correctionReason?: string | null; administrativeReason?: string | null; administrativeActor?: string | null },
): MatchResultVersion {
  return {
    id: ctx.createId(),
    matchId: match.id,
    version: match.resultVersion + 1,
    resultKind,
    games,
    winner,
    correctionReason: extra.correctionReason ?? null,
    administrativeReason: extra.administrativeReason ?? null,
    administrativeActor: extra.administrativeActor ?? null,
    timestamp: ctx.now,
    hostLabel: match.hostLabel,
  };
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
  const version = currentResultVersion(match, "played", games, winner, ctx, {});
  const matches = db.matches.map((candidate) =>
    candidate.id === match.id
      ? {
          ...candidate,
          status: "completed" as const,
          games,
          winner,
          completedAt: ctx.now,
          resultVersion: 1,
          ratingEligibility: eligibilityFor(candidate.category, "completed", candidate.resultKind),
          updatedAt: ctx.now,
        }
      : candidate,
  );
  const completed: ClubDatabase = {
    ...db,
    matches,
    liveMatchSnapshots: db.liveMatchSnapshots.filter((candidate) => candidate.matchId !== match.id),
    matchResultVersions: [...db.matchResultVersions, version],
    sessionParticipants: restartWaiting(db, match.sessionId, sidePlayerIds(match), ctx.now, match.id),
  };
  const advanced = advanceBracketAfterResult(completed, match.tournamentId, ctx);
  const replayed = applyRatingReplay(advanced.db, ctx, "Completed match applied under dinkr-rating-v1.");
  return commit(replayed.db, undefined, [
    audit(
      ctx,
      "match.complete",
      "match",
      match.id,
      `Match completed: ${winner === "A" ? match.sides.A.label : match.sides.B.label} won ${games.length} game(s).${
        match.ratingEligibility.eligible ? " Rating applied." : " No rating was applied."
      }`,
    ),
    ...advanced.activity,
    ...replayed.activity,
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
  if (match.locked) {
    return commandFailed([commandIssue("matchId", "This match is locked. Unlock it explicitly before voiding.")]);
  }

  const matches = db.matches.map((candidate) =>
    candidate.id === match.id
      ? {
          ...candidate,
          status: "void" as const,
          ratingEligibility: eligibilityFor(candidate.category, "void", candidate.resultKind),
          voidReason: reason,
          voidedAt: ctx.now,
          updatedAt: ctx.now,
        }
      : candidate,
  );
  const voided: ClubDatabase = {
    ...db,
    matches,
    liveMatchSnapshots: db.liveMatchSnapshots.filter((candidate) => candidate.matchId !== match.id),
    sessionParticipants: restartWaiting(db, match.sessionId, sidePlayerIds(match), ctx.now, match.id),
  };
  const flagged = flagDependentTournamentMatches(
    voided,
    match.id,
    `Upstream match ${match.id} was voided: ${reason}`,
    ctx,
  );
  const replayed = applyRatingReplay(flagged, ctx, "Voided match effect retired by deterministic replay.");
  return commit(replayed.db, undefined, [
    audit(ctx, "match.void", "match", match.id, `Match voided: ${reason}`),
    ...replayed.activity,
  ]);
}

/**
 * Appends a corrected result version. Earlier versions are never overwritten.
 * Downstream tournament matches that depend on this match are flagged for
 * explicit host review instead of being silently rewritten (O-5).
 */
export function correctMatchResult(
  db: ClubDatabase,
  input: {
    matchId: ID;
    games?: RecordedGameInput[];
    administrativeWinner?: SideId;
    reason: string;
    hostLabel?: string | null;
  },
  ctx: CommandContext,
): CommandResult<{ version: number }> {
  const match = db.matches.find((candidate) => candidate.id === input.matchId);
  if (!match) return commandFailed([commandIssue("matchId", "Unknown match.")]);
  if (match.status !== "completed") {
    return commandFailed([commandIssue("matchId", "Only a completed match can be corrected.")]);
  }
  const reason = input.reason.trim();
  if (!reason) return commandFailed([commandIssue("reason", "A correction reason is required.")]);

  let games: MatchGame[];
  let winner: SideId;
  if (match.resultKind === "played") {
    if (!input.games) return commandFailed([commandIssue("games", "Enter the corrected game scores.")]);
    const validated = validatePlayedGames(match, input.games);
    if (!validated.ok) return validated;
    games = validated.games;
    winner = validated.winner;
  } else {
    if (!input.administrativeWinner) {
      return commandFailed([commandIssue("administrativeWinner", "Choose the winning side for this administrative result.")]);
    }
    winner = input.administrativeWinner;
    games = administrativeGames(match.scoring.bestOf, winner);
  }

  const version = currentResultVersion(match, match.resultKind, games, winner, ctx, {
    correctionReason: reason,
    administrativeReason: match.administrativeReason,
    administrativeActor: match.administrativeActor,
  });
  const correctedMatch: Match = {
    ...match,
    games,
    winner,
    resultVersion: version.version,
    ratingEligibility: eligibilityFor(match.category, "completed", match.resultKind),
    updatedAt: ctx.now,
    hostLabel: input.hostLabel === undefined ? match.hostLabel : input.hostLabel,
  };
  const matches = db.matches.map((candidate) => (candidate.id === match.id ? correctedMatch : candidate));

  // Flag tournament matches fed by this result for explicit host review (O-5).
  const correctedBase: ClubDatabase = {
    ...db,
    matches,
    matchResultVersions: [...db.matchResultVersions, version],
  };
  const corrected = flagDependentTournamentMatches(
    correctedBase,
    match.id,
    `Upstream match ${match.id} was corrected: ${reason}`,
    ctx,
  );
  const replayed = applyRatingReplay(corrected, ctx, "Corrected result replayed chronologically.");
  return commit(replayed.db, { version: version.version }, [
    audit(
      ctx,
      "match.correct",
      "match",
      match.id,
      `Result corrected to version ${version.version}: ${reason}. Earlier versions preserved.`,
    ),
    ...replayed.activity,
  ]);
}

function administrativeGames(bestOf: number, winner: SideId): MatchGame[] {
  const needed = gamesNeeded(bestOf);
  return Array.from({ length: needed }, (_, index) => ({
    gameNumber: index + 1,
    scoreA: winner === "A" ? 11 : 0,
    scoreB: winner === "B" ? 11 : 0,
    winner,
  }));
}

/**
 * Records a forfeit or walkover: a distinct administrative result with the
 * owner-defined 11-0 games. It never affects ratings or played statistics.
 */
export function recordAdministrativeResult(
  db: ClubDatabase,
  input: {
    matchId: ID;
    resultKind: Extract<MatchResultKind, "forfeit" | "walkover">;
    winner: SideId;
    reason: string;
    actor?: string | null;
  },
  ctx: CommandContext,
): CommandResult {
  const match = db.matches.find((candidate) => candidate.id === input.matchId);
  if (!match) return commandFailed([commandIssue("matchId", "Unknown match.")]);
  if (match.status === "completed") {
    return commandFailed([
      commandIssue("matchId", "This match already has a result. Use the correction workflow instead."),
    ]);
  }
  if (match.status === "void") {
    return commandFailed([commandIssue("matchId", "A void match cannot record an administrative result.")]);
  }
  if (match.status === "in-progress") {
    return commandFailed([
      commandIssue("matchId", "Resolve the in-progress match explicitly (complete or void) before recording a forfeit/walkover."),
    ]);
  }
  if (db.liveMatchSnapshots.some((snapshot) => snapshot.matchId === match.id)) {
    return commandFailed([commandIssue("matchId", "This match has live scoring state; resolve it first.")]);
  }
  if (input.winner !== "A" && input.winner !== "B") {
    return commandFailed([commandIssue("winner", "Choose which side receives the administrative win.")]);
  }
  const reason = input.reason.trim();
  if (!reason) return commandFailed([commandIssue("reason", "A reason is required for a forfeit/walkover.")]);
  const actor = input.actor?.trim() || null;
  const games = administrativeGames(match.scoring.bestOf, input.winner);

  const matches = db.matches.map((candidate) =>
    candidate.id === match.id
      ? {
          ...candidate,
          status: "completed" as const,
          resultKind: input.resultKind,
          administrativeReason: reason,
          administrativeActor: actor,
          games,
          winner: input.winner,
          completedAt: ctx.now,
          resultVersion: 1,
          ratingEligibility: eligibilityFor(candidate.category, "completed", input.resultKind),
          updatedAt: ctx.now,
        }
      : candidate,
  );
  const version: MatchResultVersion = {
    id: ctx.createId(),
    matchId: match.id,
    version: 1,
    resultKind: input.resultKind,
    games,
    winner: input.winner,
    correctionReason: null,
    administrativeReason: reason,
    administrativeActor: actor,
    timestamp: ctx.now,
    hostLabel: match.hostLabel,
  };
  const next: ClubDatabase = {
    ...db,
    matches,
    matchResultVersions: [...db.matchResultVersions, version],
    sessionParticipants: restartWaiting(db, match.sessionId, sidePlayerIds(match), ctx.now, match.id),
  };
  const advanced = advanceBracketAfterResult(next, match.tournamentId, ctx);
  return commit(advanced.db, undefined, [
    audit(
      ctx,
      `match.${input.resultKind}`,
      "match",
      match.id,
      `${input.resultKind === "forfeit" ? "Forfeit" : "Walkover"} recorded for ${
        input.winner === "A" ? match.sides.A.label : match.sides.B.label
      }: ${reason}. No rating was applied.`,
    ),
    ...advanced.activity,
  ]);
}

/** Locks protect a match from automatic generation/regeneration (M-6). */
export function setMatchLock(
  db: ClubDatabase,
  input: { matchId: ID; locked: boolean; reason?: string },
  ctx: CommandContext,
): CommandResult {
  const match = db.matches.find((candidate) => candidate.id === input.matchId);
  if (!match) return commandFailed([commandIssue("matchId", "Unknown match.")]);
  if (match.locked === input.locked) return unchanged(db, undefined);
  const matches = db.matches.map((candidate) =>
    candidate.id === match.id ? { ...candidate, locked: input.locked, updatedAt: ctx.now } : candidate,
  );
  const reason = input.reason?.trim();
  return commit({ ...db, matches }, undefined, [
    audit(
      ctx,
      input.locked ? "match.lock" : "match.unlock",
      "match",
      match.id,
      `Match ${input.locked ? "locked against automatic changes" : "unlocked"}${reason ? `: ${reason}` : "."}`,
    ),
  ]);
}

// ————— Direct result recording for tournament matches (M9.3) —————

export interface RecordedGameInput {
  scoreA: number;
  scoreB: number;
}

function validatePlayedGames(
  match: Match,
  input: RecordedGameInput[],
): { ok: true; games: MatchGame[]; winner: SideId } | { ok: false; issues: ReturnType<typeof commandIssue>[] } {
  if (!Array.isArray(input) || input.length === 0) {
    return { ok: false, issues: [commandIssue("games", "Enter at least one game score.")] };
  }
  if (input.length > match.scoring.bestOf) {
    return {
      ok: false,
      issues: [commandIssue("games", `A best-of-${match.scoring.bestOf} match cannot have more than ${match.scoring.bestOf} games.`)],
    };
  }
  const needed = gamesNeeded(match.scoring.bestOf);
  let winsA = 0;
  let winsB = 0;
  const games: MatchGame[] = [];
  for (let index = 0; index < input.length; index += 1) {
    const { scoreA, scoreB } = input[index];
    if (!Number.isInteger(scoreA) || !Number.isInteger(scoreB) || scoreA < 0 || scoreB < 0) {
      return { ok: false, issues: [commandIssue("games", `Game ${index + 1} needs whole, non-negative scores.`)] };
    }
    if (scoreA === scoreB) {
      return { ok: false, issues: [commandIssue("games", `Game ${index + 1} cannot end in a tie.`)] };
    }
    if (winsA >= needed || winsB >= needed) {
      return { ok: false, issues: [commandIssue("games", "A game cannot follow a decided match.")] };
    }
    const winner: SideId = scoreA > scoreB ? "A" : "B";
    if (!hasWonGame(Math.max(scoreA, scoreB), Math.min(scoreA, scoreB), match.scoring)) {
      return {
        ok: false,
        issues: [
          commandIssue(
            "games",
            `Game ${index + 1} (${scoreA}–${scoreB}) is not a valid winning score for target ${match.scoring.targetScore} with win by 2.`,
          ),
        ],
      };
    }
    if (winner === "A") winsA += 1;
    else winsB += 1;
    games.push({ gameNumber: index + 1, scoreA, scoreB, winner });
  }
  if (winsA !== needed && winsB !== needed) {
    return {
      ok: false,
      issues: [commandIssue("games", `The match is not finished: one side needs ${needed} game win(s).`)],
    };
  }
  return { ok: true, games, winner: winsA > winsB ? "A" : "B" };
}

/**
 * Records a final result for a scheduled tournament match using the match's
 * own stored scoring rules. Corrections go through `correctMatchResult`.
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
      commandIssue("matchId", "This match already has a result. Use the correction workflow instead."),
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
  const ruleIssues = validateApprovedRules(match.scoring);
  if (ruleIssues.length > 0) {
    return commandFailed(ruleIssues.map((message) => commandIssue("scoring", message)));
  }
  const validated = validatePlayedGames(match, input.games);
  if (!validated.ok) return commandFailed(validated.issues);
  const { games, winner } = validated;

  const version = currentResultVersion(match, "played", games, winner, ctx, {});
  const matches = db.matches.map((candidate) =>
    candidate.id === match.id
      ? {
          ...candidate,
          status: "completed" as const,
          games,
          winner,
          completedAt: ctx.now,
          resultVersion: 1,
          ratingEligibility: eligibilityFor(candidate.category, "completed", candidate.resultKind),
          updatedAt: ctx.now,
        }
      : candidate,
  );
  const next: ClubDatabase = {
    ...db,
    matches,
    matchResultVersions: [...db.matchResultVersions, version],
  };
  const advanced = advanceBracketAfterResult(next, match.tournamentId, ctx);
  const replayed = applyRatingReplay(advanced.db, ctx, "Tournament result recorded.");
  return commit(replayed.db, { winner, games }, [
    audit(
      ctx,
      "match.result-record",
      "match",
      match.id,
      `Result recorded for ${match.sides.A.label} vs ${match.sides.B.label}: ${games
        .map((game) => `${game.scoreA}–${game.scoreB}`)
        .join(", ")}.${match.ratingEligibility.eligible ? " Rating applied." : " No rating was applied."}`,
    ),
    ...advanced.activity,
    ...replayed.activity,
  ]);
}

