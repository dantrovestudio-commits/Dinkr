import type {
  ClubDatabase,
  ID,
  MatchFormat,
  OpenPlaySession,
  OpenPlaySessionStatus,
  ScoringConfig,
} from "../types";
import {
  commandFailed,
  commandIssue,
  type CommandContext,
  type CommandResult,
} from "./result";
import { auditEntry as audit, commitDatabase as commit, unchangedDatabase as unchanged } from "./helpers";
import { validateRules } from "../scoring/sideOut";
import { SESSION_PAUSE_ACTION, SESSION_RESUME_ACTION, isSessionPaused } from "../openPlayState";
import { createMatch, startMatch, voidMatch } from "./matches";

/**
 * Open Play session commands (PRD §6.2, §6.5, §7.9, §15.2).
 *
 * Pause/resume never touch matches or live snapshots: existing in-progress
 * matches stay scoreable, undoable and completable. Pause only blocks new
 * assignments and new match starts (enforced where those commands exist).
 */

export interface OpenPlaySessionInput {
  name: string;
  date: string;
  startTime: string;
  endTime: string | null;
  venueId: ID | null;
  courtIds: ID[];
  format: MatchFormat;
  maxGamesPerPlayer: number | null;
  scoring: ScoringConfig;
  notes: string;
}

export interface CreateOpenPlaySessionInput extends OpenPlaySessionInput {
  /** Optional initial roster. Participants are created as `rostered` only. */
  rosterPlayerIds?: ID[];
}

const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;
const LOCAL_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const STATUS_TRANSITIONS: Record<OpenPlaySessionStatus, OpenPlaySessionStatus[]> = {
  planned: ["active", "cancelled"],
  active: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
};

function isRealDate(value: string): boolean {
  if (!LOCAL_DATE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(year, month - 1, day);
  return parsed.getFullYear() === year && parsed.getMonth() === month - 1 && parsed.getDate() === day;
}

function validateSessionInput(db: ClubDatabase, input: OpenPlaySessionInput) {
  const issues = [];
  if (!input.name.trim()) issues.push(commandIssue("name", "Session name is required."));
  if (!isRealDate(input.date)) issues.push(commandIssue("date", "Enter a valid session date."));
  if (!LOCAL_TIME.test(input.startTime)) issues.push(commandIssue("startTime", "Enter a valid start time (HH:mm)."));
  if (input.endTime !== null && !LOCAL_TIME.test(input.endTime)) {
    issues.push(commandIssue("endTime", "Enter a valid end time (HH:mm) or leave it empty."));
  }
  if (input.format !== "singles" && input.format !== "doubles") {
    issues.push(commandIssue("format", "Choose singles or doubles."));
  }
  if (
    input.maxGamesPerPlayer !== null &&
    (!Number.isInteger(input.maxGamesPerPlayer) || input.maxGamesPerPlayer < 1)
  ) {
    issues.push(commandIssue("maxGamesPerPlayer", "Maximum games must be a whole number of at least 1, or empty."));
  }

  if (input.scoring.mode !== "side-out") {
    issues.push(commandIssue("scoring.mode", "Traditional side-out scoring is the only supported mode."));
  }
  for (const message of validateRules(input.scoring)) issues.push(commandIssue("scoring", message));

  if (input.venueId !== null && !db.venues.some((venue) => venue.id === input.venueId)) {
    issues.push(commandIssue("venueId", "Choose an existing venue."));
  }
  if (new Set(input.courtIds).size !== input.courtIds.length) {
    issues.push(commandIssue("courtIds", "A court can only be selected once."));
  }
  for (const courtId of input.courtIds) {
    const court = db.courts.find((candidate) => candidate.id === courtId);
    if (!court) {
      issues.push(commandIssue("courtIds", `Unknown court "${courtId}".`));
    } else if (input.venueId === null) {
      issues.push(commandIssue("courtIds", "Choose a venue before selecting courts."));
    } else if (court.venueId !== input.venueId) {
      issues.push(commandIssue("courtIds", `Court "${court.name}" belongs to another venue.`));
    }
  }
  return issues;
}

function validateRoster(db: ClubDatabase, playerIds: ID[]) {
  const issues = [];
  if (new Set(playerIds).size !== playerIds.length) {
    issues.push(commandIssue("rosterPlayerIds", "A player can only be rostered once."));
  }
  for (const playerId of playerIds) {
    const player = db.players.find((candidate) => candidate.id === playerId);
    if (!player) issues.push(commandIssue("rosterPlayerIds", `Unknown player "${playerId}".`));
    else if (player.status !== "active") {
      issues.push(commandIssue("rosterPlayerIds", `"${player.fullName}" is inactive and cannot be rostered.`));
    }
  }
  return issues;
}

export function createOpenPlaySession(
  db: ClubDatabase,
  input: CreateOpenPlaySessionInput,
  ctx: CommandContext,
): CommandResult<ID> {
  const issues = [...validateSessionInput(db, input), ...validateRoster(db, input.rosterPlayerIds ?? [])];
  if (issues.length > 0) return commandFailed(issues);

  const session: OpenPlaySession = {
    id: ctx.createId(),
    name: input.name.trim(),
    date: input.date,
    startTime: input.startTime,
    endTime: input.endTime,
    venueId: input.venueId,
    courtIds: [...input.courtIds],
    notes: input.notes.trim(),
    format: input.format,
    maxGamesPerPlayer: input.maxGamesPerPlayer,
    scoringSnapshot: { ...input.scoring },
    status: "planned",
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
  const participants = (input.rosterPlayerIds ?? []).map((playerId) => ({
    id: ctx.createId(),
    sessionId: session.id,
    playerId,
    status: "rostered" as const,
    arrivedAt: null,
    lastAvailableAt: null,
    departedAt: null,
    notes: "",
    createdAt: ctx.now,
    updatedAt: ctx.now,
  }));
  const next: ClubDatabase = {
    ...db,
    openPlaySessions: [...db.openPlaySessions, session],
    sessionParticipants: [...db.sessionParticipants, ...participants],
  };
  return commit(next, session.id, [
    audit(ctx, "session.create", "open-play-session", session.id, `Open Play session "${session.name}" created.`),
  ]);
}

export function updateOpenPlaySession(
  db: ClubDatabase,
  input: OpenPlaySessionInput & { sessionId: ID },
  ctx: CommandContext,
): CommandResult {
  const existing = db.openPlaySessions.find((session) => session.id === input.sessionId);
  if (!existing) return commandFailed([commandIssue("sessionId", "Unknown Open Play session.")]);
  if (existing.status === "completed" || existing.status === "cancelled") {
    return commandFailed([
      commandIssue("sessionId", "Only a planned or active session can be edited."),
    ]);
  }
  const issues = validateSessionInput(db, input);
  if (issues.length > 0) return commandFailed(issues);

  const name = input.name.trim();
  const notes = input.notes.trim();
  const unchangedFields =
    name === existing.name &&
    input.date === existing.date &&
    input.startTime === existing.startTime &&
    input.endTime === existing.endTime &&
    input.venueId === existing.venueId &&
    JSON.stringify(input.courtIds) === JSON.stringify(existing.courtIds) &&
    input.format === existing.format &&
    input.maxGamesPerPlayer === existing.maxGamesPerPlayer &&
    JSON.stringify(input.scoring) === JSON.stringify(existing.scoringSnapshot);
  if (unchangedFields) return unchanged(db, undefined);

  const sessions = db.openPlaySessions.map((session) =>
    session.id === existing.id
      ? {
          ...session,
          name,
          date: input.date,
          startTime: input.startTime,
          endTime: input.endTime,
          venueId: input.venueId,
          courtIds: [...input.courtIds],
          notes,
          format: input.format,
          maxGamesPerPlayer: input.maxGamesPerPlayer,
          scoringSnapshot: { ...input.scoring },
          updatedAt: ctx.now,
        }
      : session,
  );
  return commit({ ...db, openPlaySessions: sessions }, undefined, [
    audit(ctx, "session.update", "open-play-session", existing.id, `Open Play session "${name}" updated.`),
  ]);
}

export function setOpenPlaySessionStatus(
  db: ClubDatabase,
  input: { sessionId: ID; status: OpenPlaySessionStatus },
  ctx: CommandContext,
): CommandResult {
  const existing = db.openPlaySessions.find((session) => session.id === input.sessionId);
  if (!existing) return commandFailed([commandIssue("sessionId", "Unknown Open Play session.")]);
  if (existing.status === input.status) return unchanged(db, undefined);
  if (!STATUS_TRANSITIONS[existing.status].includes(input.status)) {
    return commandFailed([
      commandIssue("status", `A ${existing.status} session cannot become ${input.status}.`),
    ]);
  }

  const sessionMatches = db.matches.filter((match) => match.sessionId === existing.id);
  if (
    (input.status === "completed" || input.status === "cancelled") &&
    sessionMatches.some((match) => match.status === "in-progress")
  ) {
    return commandFailed([
      commandIssue("status", "Finish or void every in-progress match before changing this session's status."),
    ]);
  }
  if (input.status === "completed" && sessionMatches.some((match) => match.status === "scheduled")) {
    return commandFailed([
      commandIssue("status", "Resolve the remaining scheduled matches before completing the session."),
    ]);
  }

  const sessions = db.openPlaySessions.map((session) =>
    session.id === existing.id ? { ...session, status: input.status, updatedAt: ctx.now } : session,
  );
  const action =
    input.status === "active" ? "session.start" : input.status === "completed" ? "session.complete" : "session.cancel";
  const summary =
    input.status === "active"
      ? `Open Play session "${existing.name}" started.`
      : input.status === "completed"
        ? `Open Play session "${existing.name}" completed.`
        : `Open Play session "${existing.name}" cancelled.`;
  return commit({ ...db, openPlaySessions: sessions }, undefined, [
    audit(ctx, action, "open-play-session", existing.id, summary),
  ]);
}

/**
 * Pause/resume an Active session without a schema change. The audit entry is
 * the durable state; matches and live snapshots are never touched.
 */
export function setOpenPlaySessionPaused(
  db: ClubDatabase,
  input: { sessionId: ID; paused: boolean },
  ctx: CommandContext,
): CommandResult {
  const existing = db.openPlaySessions.find((session) => session.id === input.sessionId);
  if (!existing) return commandFailed([commandIssue("sessionId", "Unknown Open Play session.")]);
  if (existing.status !== "active") {
    return commandFailed([commandIssue("status", "Only an active session can be paused or resumed.")]);
  }
  if (isSessionPaused(db, existing.id) === input.paused) return unchanged(db, undefined);

  const entry = audit(
    ctx,
    input.paused ? SESSION_PAUSE_ACTION : SESSION_RESUME_ACTION,
    "open-play-session",
    existing.id,
    input.paused
      ? `Open Play session "${existing.name}" paused. New match starts and assignments are blocked; live matches continue.`
      : `Open Play session "${existing.name}" resumed.`,
  );
  return commit(db, undefined, [entry]);
}

// ————— Manual session match assignment and queue editing (M5.3) —————

function compareQueue(
  a: { scheduledOrder: number | null; createdAt: string },
  b: { scheduledOrder: number | null; createdAt: string },
): number {
  return (
    (a.scheduledOrder ?? Number.MAX_SAFE_INTEGER) - (b.scheduledOrder ?? Number.MAX_SAFE_INTEGER) ||
    a.createdAt.localeCompare(b.createdAt)
  );
}

function nextQueueOrder(db: ClubDatabase, sessionId: ID): number {
  return (
    db.matches
      .filter((match) => match.sessionId === sessionId)
      .reduce((max, match) => Math.max(max, match.scheduledOrder ?? 0), 0) + 1
  );
}

/**
 * Creates a scheduled session match using the session's scoring snapshot.
 * Availability (present/late, active, roster membership) is enforced by the
 * shared match-assignment validation.
 */
export function createSessionMatch(
  db: ClubDatabase,
  input: {
    sessionId: ID;
    courtId: ID | null;
    format: MatchFormat;
    sideA: ID[];
    sideB: ID[];
    scheduledOrder?: number | null;
  },
  ctx: CommandContext,
): CommandResult<ID> {
  const session = db.openPlaySessions.find((candidate) => candidate.id === input.sessionId);
  if (!session) return commandFailed([commandIssue("sessionId", "Unknown Open Play session.")]);
  if (session.status !== "active") {
    return commandFailed([commandIssue("sessionId", "Start the session before assigning matches.")]);
  }
  if (isSessionPaused(db, session.id)) {
    return commandFailed([commandIssue("sessionId", "Resume the session before assigning matches.")]);
  }
  if (input.format !== session.format) {
    return commandFailed([
      commandIssue("format", `This session uses ${session.format}; create a ${session.format} match instead.`),
    ]);
  }
  if (!session.scoringSnapshot) {
    return commandFailed([commandIssue("scoring", "This session has no scoring configuration.")]);
  }
  const scoringIssues = [];
  if (session.scoringSnapshot.mode !== "side-out") {
    scoringIssues.push(commandIssue("scoring", "Traditional side-out scoring is the only supported mode."));
  }
  for (const message of validateRules(session.scoringSnapshot)) {
    scoringIssues.push(commandIssue("scoring", message));
  }
  if (scoringIssues.length > 0) return commandFailed(scoringIssues);

  return createMatch(
    db,
    {
      format: input.format,
      sideA: input.sideA,
      sideB: input.sideB,
      scoring: { ...session.scoringSnapshot },
      category: "open-play",
      sessionId: session.id,
      courtId: input.courtId,
      scheduledOrder: input.scheduledOrder ?? nextQueueOrder(db, session.id),
    },
    ctx,
  );
}

/** Applies a complete new order to the session's scheduled queue. */
export function reorderSessionQueue(
  db: ClubDatabase,
  input: { sessionId: ID; orderedMatchIds: ID[] },
  ctx: CommandContext,
): CommandResult {
  const session = db.openPlaySessions.find((candidate) => candidate.id === input.sessionId);
  if (!session) return commandFailed([commandIssue("sessionId", "Unknown Open Play session.")]);
  if (session.status !== "active") {
    return commandFailed([commandIssue("sessionId", "Only an active session's queue can be reordered.")]);
  }
  if (isSessionPaused(db, session.id)) {
    return commandFailed([commandIssue("sessionId", "Resume the session before editing its queue.")]);
  }
  const scheduled = db.matches
    .filter((match) => match.sessionId === session.id && match.status === "scheduled")
    .sort(compareQueue);
  const currentIds = scheduled.map((match) => match.id);
  const requested = input.orderedMatchIds;
  if (
    requested.length !== currentIds.length ||
    new Set(requested).size !== requested.length ||
    !requested.every((id) => currentIds.includes(id))
  ) {
    return commandFailed([
      commandIssue("orderedMatchIds", "The new order must contain every scheduled match exactly once."),
    ]);
  }
  if (currentIds.every((id, index) => id === requested[index])) return unchanged(db, undefined);

  const matches = db.matches.map((match) => {
    const index = requested.indexOf(match.id);
    return index >= 0 ? { ...match, scheduledOrder: index + 1, updatedAt: ctx.now } : match;
  });
  return commit({ ...db, matches }, undefined, [
    audit(
      ctx,
      "session.queue-reorder",
      "open-play-session",
      session.id,
      `Scheduled queue reordered for "${session.name}".`,
    ),
  ]);
}

/** Voids one scheduled session match with a required reason; the record is kept. */
export function voidScheduledSessionMatch(
  db: ClubDatabase,
  input: { matchId: ID; reason: string },
  ctx: CommandContext,
): CommandResult {
  const match = db.matches.find((candidate) => candidate.id === input.matchId);
  if (!match) return commandFailed([commandIssue("matchId", "Unknown match.")]);
  if (match.sessionId === null) {
    return commandFailed([commandIssue("matchId", "This match is not part of an Open Play session.")]);
  }
  if (match.status !== "scheduled") {
    return commandFailed([commandIssue("matchId", "Only a scheduled match can be removed from the queue.")]);
  }
  const session = db.openPlaySessions.find((candidate) => candidate.id === match.sessionId);
  if (!session || session.status === "completed" || session.status === "cancelled") {
    return commandFailed([commandIssue("matchId", "A closed session's queue cannot be changed.")]);
  }
  return voidMatch(db, input, ctx);
}

/**
 * Starts one scheduled session match after checking session lifecycle, pause,
 * court availability and player availability. Scoring conflicts are also
 * enforced by database validation.
 */
export function startSessionMatch(
  db: ClubDatabase,
  input: { matchId: ID; firstServer: "A" | "B" },
  ctx: CommandContext,
): CommandResult {
  const match = db.matches.find((candidate) => candidate.id === input.matchId);
  if (!match) return commandFailed([commandIssue("matchId", "Unknown match.")]);
  if (match.sessionId === null) {
    return commandFailed([commandIssue("matchId", "This match is not part of an Open Play session.")]);
  }
  if (match.status !== "scheduled") {
    return commandFailed([commandIssue("matchId", "Only a scheduled match can be started.")]);
  }
  const session = db.openPlaySessions.find((candidate) => candidate.id === match.sessionId);
  if (!session) return commandFailed([commandIssue("matchId", "Unknown Open Play session.")]);
  if (session.status !== "active") {
    return commandFailed([commandIssue("matchId", "Start the session before starting a match.")]);
  }
  if (isSessionPaused(db, session.id)) {
    return commandFailed([commandIssue("matchId", "Resume the session before starting a match.")]);
  }
  if (match.courtId === null) {
    return commandFailed([commandIssue("matchId", "Assign a court before starting this match.")]);
  }
  if (db.matches.some((candidate) => candidate.status === "in-progress" && candidate.courtId === match.courtId)) {
    return commandFailed([commandIssue("matchId", "This court already has a match in progress.")]);
  }
  for (const entry of [...match.sides.A.players, ...match.sides.B.players]) {
    const player = db.players.find((candidate) => candidate.id === entry.playerId);
    if (!player || player.status !== "active") {
      return commandFailed([commandIssue("matchId", `"${entry.name}" is inactive; resolve the assignment first.`)]);
    }
    const participant = db.sessionParticipants.find(
      (candidate) => candidate.sessionId === session.id && candidate.playerId === entry.playerId,
    );
    if (!participant) {
      return commandFailed([commandIssue("matchId", `"${entry.name}" is not on the session roster.`)]);
    }
    if (participant.status !== "present" && participant.status !== "late") {
      return commandFailed([
        commandIssue("matchId", `"${entry.name}" is not available (${participant.status}); resolve attendance first.`),
      ]);
    }
    const inAnotherMatch = db.matches.some(
      (candidate) =>
        candidate.status === "in-progress" &&
        candidate.id !== match.id &&
        [...candidate.sides.A.players, ...candidate.sides.B.players].some((p) => p.playerId === entry.playerId),
    );
    if (inAnotherMatch) {
      return commandFailed([commandIssue("matchId", `"${entry.name}" is already in an in-progress match.`)]);
    }
  }
  return startMatch(db, { matchId: match.id, firstServer: input.firstServer }, ctx);
}

/**
 * Completes an Active session. In-progress matches must be finished or voided
 * first; remaining scheduled matches must be explicitly resolved (voided with
 * a reason) in the same transaction. No match or audit history is discarded.
 */
export function completeSession(
  db: ClubDatabase,
  input: { sessionId: ID; resolutionReason?: string },
  ctx: CommandContext,
): CommandResult {
  const session = db.openPlaySessions.find((candidate) => candidate.id === input.sessionId);
  if (!session) return commandFailed([commandIssue("sessionId", "Unknown Open Play session.")]);
  if (session.status !== "active") {
    return commandFailed([commandIssue("sessionId", "Only an active session can be completed.")]);
  }
  const sessionMatches = db.matches.filter((match) => match.sessionId === session.id);
  if (sessionMatches.some((match) => match.status === "in-progress")) {
    return commandFailed([
      commandIssue("status", "Finish or void every in-progress match before completing the session."),
    ]);
  }

  const scheduled = sessionMatches.filter((match) => match.status === "scheduled");
  let base = db;
  const activity = [];
  if (scheduled.length > 0) {
    const reason = input.resolutionReason?.trim() ?? "";
    if (!reason) {
      return commandFailed([
        commandIssue(
          "resolutionReason",
          `${scheduled.length} scheduled match(es) remain. Void them with a reason or start them first.`,
        ),
      ]);
    }
    const ids = new Set(scheduled.map((match) => match.id));
    const entry = audit(
      ctx,
      "session.queue-resolved",
      "open-play-session",
      session.id,
      `${scheduled.length} scheduled match(es) voided when completing "${session.name}": ${reason}`,
    );
    base = {
      ...db,
      matches: db.matches.map((match) =>
        ids.has(match.id)
          ? { ...match, status: "void" as const, voidReason: reason, voidedAt: ctx.now, updatedAt: ctx.now }
          : match,
      ),
      activityLog: [...db.activityLog, entry],
    };
    activity.push(entry);
  }

  const completed = setOpenPlaySessionStatus(base, { sessionId: session.id, status: "completed" }, ctx);
  if (!completed.ok) return completed;
  return {
    ok: true,
    db: completed.db,
    value: undefined,
    activity: [...activity, ...completed.activity],
  };
}
