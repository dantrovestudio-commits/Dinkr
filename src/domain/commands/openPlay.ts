import type {
  ClubDatabase,
  ID,
  MatchFormat,
  OpenPlaySeries,
  OpenPlaySession,
  OpenPlaySessionStatus,
  RecurrencePattern,
  ScoringConfig,
} from "../types";
import {
  commandFailed,
  commandIssue,
  type CommandContext,
  type CommandResult,
} from "./result";
import { auditEntry as audit, commitDatabase as commit, unchangedDatabase as unchanged } from "./helpers";
import { validateApprovedRules } from "../scoring/sideOut";
import { SESSION_PAUSE_ACTION, SESSION_RESUME_ACTION, isSessionPaused } from "../openPlayState";
import { createMatch, startMatch, voidMatch } from "./matches";
import { localDateOf, occurrenceDatesInWindow, occurrenceKey } from "../openPlaySeries";
import { generateMatchmakingDecision } from "../matchmaking/generator";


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
  targetCompletedMatches: number;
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
  if (!Number.isInteger(input.targetCompletedMatches) || input.targetCompletedMatches < 1) {
    issues.push(commandIssue("targetCompletedMatches", "Target completed matches must be a whole number of at least 1."));
  }

  if (input.scoring.mode !== "side-out") {
    issues.push(commandIssue("scoring.mode", "Traditional side-out scoring is the only supported mode."));
  }
  for (const message of validateApprovedRules(input.scoring)) issues.push(commandIssue("scoring", message));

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
    targetCompletedMatches: input.targetCompletedMatches,
    maxGamesPerPlayer: input.maxGamesPerPlayer,
    scoringSnapshot: { ...input.scoring },
    status: "planned",
    seriesId: null,
    seriesOccurrenceKey: null,
    seriesRevision: null,
    seriesOverride: false,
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
    input.targetCompletedMatches === existing.targetCompletedMatches &&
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
          targetCompletedMatches: input.targetCompletedMatches,
          maxGamesPerPlayer: input.maxGamesPerPlayer,
          scoringSnapshot: { ...input.scoring },
          seriesOverride: existing.seriesId !== null ? true : existing.seriesOverride,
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
    scheduledStartAt?: string | null;
    assignmentOrigin?: "manual" | "generated" | "regenerated";
    overrideReason?: string | null;
    locked?: boolean;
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
  for (const message of validateApprovedRules(session.scoringSnapshot)) {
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
      scheduledStartAt: input.scheduledStartAt ?? null,
      assignmentOrigin: input.assignmentOrigin ?? "manual",
      overrideReason: input.overrideReason ?? null,
      locked: input.locked ?? false,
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

// ————— Recurring Open Play series (Addendum §18.12, RC-1–RC-3) —————

export interface OpenPlaySeriesInput {
  name: string;
  startTime: string;
  endTime: string | null;
  durationMinutes: number;
  venueId: ID | null;
  courtIds: ID[];
  notes: string;
  format: MatchFormat;
  targetCompletedMatches: number;
  maxGamesPerPlayer: number | null;
  scoring: ScoringConfig;
  pattern: RecurrencePattern;
  anchorDate: string;
  weekdays: number[];
}

function validateSeriesInput(db: ClubDatabase, input: OpenPlaySeriesInput) {
  const issues = [];
  if (!input.name.trim()) issues.push(commandIssue("name", "Series name is required."));
  if (!LOCAL_TIME.test(input.startTime)) issues.push(commandIssue("startTime", "Enter a valid start time (HH:mm)."));
  if (input.endTime !== null && !LOCAL_TIME.test(input.endTime)) {
    issues.push(commandIssue("endTime", "Enter a valid end time (HH:mm) or leave it empty."));
  }
  if (input.endTime !== null && input.endTime <= input.startTime) {
    issues.push(commandIssue("endTime", "End time must be later than the start time."));
  }
  if (!Number.isInteger(input.durationMinutes) || input.durationMinutes < 1) {
    issues.push(commandIssue("durationMinutes", "Duration must be a whole number of minutes."));
  }
  if (!isRealDate(input.anchorDate)) issues.push(commandIssue("anchorDate", "Enter a valid anchor date."));
  if (!Number.isInteger(input.targetCompletedMatches) || input.targetCompletedMatches < 1) {
    issues.push(commandIssue("targetCompletedMatches", "Target completed matches must be at least 1."));
  }
  if (input.maxGamesPerPlayer !== null && (!Number.isInteger(input.maxGamesPerPlayer) || input.maxGamesPerPlayer < 1)) {
    issues.push(commandIssue("maxGamesPerPlayer", "Maximum games must be a whole number of at least 1, or empty."));
  }
  if (input.format !== "singles" && input.format !== "doubles") {
    issues.push(commandIssue("format", "Choose singles or doubles."));
  }
  if (input.scoring.mode !== "side-out") {
    issues.push(commandIssue("scoring.mode", "Traditional side-out scoring is the only supported mode."));
  }
  for (const message of validateApprovedRules(input.scoring)) issues.push(commandIssue("scoring", message));
  if (input.venueId !== null && !db.venues.some((venue) => venue.id === input.venueId)) {
    issues.push(commandIssue("venueId", "Choose an existing venue."));
  }
  if (new Set(input.courtIds).size !== input.courtIds.length) {
    issues.push(commandIssue("courtIds", "A court can only be selected once."));
  }
  for (const courtId of input.courtIds) {
    const court = db.courts.find((candidate) => candidate.id === courtId);
    if (!court) issues.push(commandIssue("courtIds", `Unknown court "${courtId}".`));
    else if (input.venueId === null) issues.push(commandIssue("courtIds", "Choose a venue before selecting courts."));
    else if (court.venueId !== input.venueId) issues.push(commandIssue("courtIds", `Court "${court.name}" belongs to another venue.`));
  }
  if (new Set(input.weekdays).size !== input.weekdays.length) {
    issues.push(commandIssue("weekdays", "A weekday can only be selected once."));
  }
  if (input.weekdays.some((weekday) => !Number.isInteger(weekday) || weekday < 0 || weekday > 6)) {
    issues.push(commandIssue("weekdays", "Weekdays must be between 0 (Sunday) and 6 (Saturday)."));
  }
  if (input.pattern === "selected-weekdays" && input.weekdays.length === 0) {
    issues.push(commandIssue("weekdays", "Choose at least one weekday."));
  }
  return issues;
}

export function createOpenPlaySeries(
  db: ClubDatabase,
  input: OpenPlaySeriesInput,
  ctx: CommandContext,
): CommandResult<ID> {
  const issues = validateSeriesInput(db, input);
  if (issues.length > 0) return commandFailed(issues);
  const series: OpenPlaySeries = {
    id: ctx.createId(),
    name: input.name.trim(),
    startTime: input.startTime,
    endTime: input.endTime,
    durationMinutes: input.durationMinutes,
    venueId: input.venueId,
    courtIds: [...input.courtIds],
    notes: input.notes.trim(),
    format: input.format,
    targetCompletedMatches: input.targetCompletedMatches,
    maxGamesPerPlayer: input.maxGamesPerPlayer,
    scoringSnapshot: { ...input.scoring },
    pattern: input.pattern,
    anchorDate: input.anchorDate,
    weekdays: [...input.weekdays].sort((a, b) => a - b),
    active: true,
    templateRevision: 1,
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
  return commit({ ...db, openPlaySeries: [...db.openPlaySeries, series] }, series.id, [
    audit(ctx, "open-play-series.create", "open-play-series", series.id, `Recurring Open Play series "${series.name}" created (${series.pattern}).`),
  ]);
}

export function updateOpenPlaySeries(
  db: ClubDatabase,
  input: OpenPlaySeriesInput & { seriesId: ID },
  ctx: CommandContext,
): CommandResult {
  const existing = db.openPlaySeries.find((series) => series.id === input.seriesId);
  if (!existing) return commandFailed([commandIssue("seriesId", "Unknown series.")]);
  const issues = validateSeriesInput(db, input);
  if (issues.length > 0) return commandFailed(issues);
  const openPlaySeries = db.openPlaySeries.map((series) =>
    series.id === existing.id
      ? {
          ...series,
          name: input.name.trim(),
          startTime: input.startTime,
          endTime: input.endTime,
          durationMinutes: input.durationMinutes,
          venueId: input.venueId,
          courtIds: [...input.courtIds],
          notes: input.notes.trim(),
          format: input.format,
          targetCompletedMatches: input.targetCompletedMatches,
          maxGamesPerPlayer: input.maxGamesPerPlayer,
          scoringSnapshot: { ...input.scoring },
          pattern: input.pattern,
          anchorDate: input.anchorDate,
          weekdays: [...input.weekdays].sort((a, b) => a - b),
          templateRevision: series.templateRevision + 1,
          updatedAt: ctx.now,
        }
      : series,
  );
  return commit({ ...db, openPlaySeries }, undefined, [
    audit(ctx, "open-play-series.update", "open-play-series", existing.id, `Recurring series "${input.name.trim()}" updated; template revision ${existing.templateRevision + 1}.`),
  ]);
}

export function setOpenPlaySeriesActive(
  db: ClubDatabase,
  input: { seriesId: ID; active: boolean },
  ctx: CommandContext,
): CommandResult {
  const existing = db.openPlaySeries.find((series) => series.id === input.seriesId);
  if (!existing) return commandFailed([commandIssue("seriesId", "Unknown series.")]);
  if (existing.active === input.active) return unchanged(db, undefined);
  const openPlaySeries = db.openPlaySeries.map((series) =>
    series.id === existing.id ? { ...series, active: input.active, updatedAt: ctx.now } : series,
  );
  return commit({ ...db, openPlaySeries }, undefined, [
    audit(
      ctx,
      input.active ? "open-play-series.activate" : "open-play-series.deactivate",
      "open-play-series",
      existing.id,
      input.active
        ? `Recurring series "${existing.name}" reactivated; future occurrences may generate again.`
        : `Recurring series "${existing.name}" deactivated. Existing occurrences and history are preserved; no future occurrences generate.`,
    ),
  ]);
}

/** Builds missing occurrences for the rolling window; existing keys (any status) are never duplicated. */
function buildOccurrenceSessions(
  db: ClubDatabase,
  series: OpenPlaySeries,
  now: string,
  createId: () => ID,
): OpenPlaySession[] {
  const fromDate = localDateOf(now);
  const nowMs = Date.parse(now);
  const existingKeys = new Set(
    db.openPlaySessions
      .map((session) => session.seriesOccurrenceKey)
      .filter((key): key is string => key !== null),
  );
  const created: OpenPlaySession[] = [];
  for (const date of occurrenceDatesInWindow(series, fromDate)) {
    const startMs = Date.parse(`${date}T${series.startTime}`);
    if (!Number.isFinite(startMs) || startMs <= nowMs) continue;
    const key = occurrenceKey(series.id, date, series.startTime);
    if (existingKeys.has(key)) continue;
    existingKeys.add(key);
    created.push({
      id: createId(),
      name: series.name,
      date,
      startTime: series.startTime,
      endTime: series.endTime,
      venueId: series.venueId,
      courtIds: [...series.courtIds],
      notes: series.notes,
      format: series.format,
      targetCompletedMatches: series.targetCompletedMatches,
      maxGamesPerPlayer: series.maxGamesPerPlayer,
      scoringSnapshot: { ...series.scoringSnapshot },
      status: "planned",
      seriesId: series.id,
      seriesOccurrenceKey: key,
      seriesRevision: series.templateRevision,
      seriesOverride: false,
      createdAt: now,
      updatedAt: now,
    });
  }
  return created;
}

/** Rolling eight-week generation; idempotent per series/local date/start time. */
export function generateOpenPlaySeriesOccurrences(
  db: ClubDatabase,
  input: { seriesId: ID },
  ctx: CommandContext,
): CommandResult<number> {
  const series = db.openPlaySeries.find((candidate) => candidate.id === input.seriesId);
  if (!series) return commandFailed([commandIssue("seriesId", "Unknown series.")]);
  if (!series.active) return unchanged(db, 0);
  const created = buildOccurrenceSessions(db, series, ctx.now, ctx.createId);
  if (created.length === 0) return unchanged(db, 0);
  return commit({ ...db, openPlaySessions: [...db.openPlaySessions, ...created] }, created.length, [
    audit(
      ctx,
      "open-play-series.generate",
      "open-play-series",
      series.id,
      `${created.length} occurrence(s) generated for "${series.name}" over the next eight weeks; existing occurrences (including cancelled) were preserved.`,
    ),
  ]);
}

export type SeriesEditScope = "occurrence" | "this-and-future" | "entire-series";

export interface SeriesScopeEditFields {
  name?: string;
  startTime?: string;
  endTime?: string | null;
  venueId?: ID | null;
  courtIds?: ID[];
  notes?: string;
  format?: MatchFormat;
  targetCompletedMatches?: number;
  maxGamesPerPlayer?: number | null;
  scoring?: ScoringConfig;
  pattern?: RecurrencePattern;
  anchorDate?: string;
  weekdays?: number[];
}

const TEMPLATE_ONLY_KEYS: ReadonlyArray<keyof SeriesScopeEditFields> = ["pattern", "anchorDate", "weekdays"];

/**
 * Scoped series edit (RC-2). Planned/active occurrences update in place to
 * retain IDs and links; completed, cancelled or in-progress occurrences only
 * accept notes. The template changes for all scopes above the single occurrence.
 */
export function editSeriesOccurrence(
  db: ClubDatabase,
  input: { sessionId: ID; scope: SeriesEditScope; fields: SeriesScopeEditFields; reason?: string },
  ctx: CommandContext,
): CommandResult {
  const session = db.openPlaySessions.find((candidate) => candidate.id === input.sessionId);
  if (!session) return commandFailed([commandIssue("sessionId", "Unknown Open Play session.")]);
  if (session.seriesId === null) {
    return commandFailed([commandIssue("sessionId", "This session is not part of a recurring series.")]);
  }
  const series = db.openPlaySeries.find((candidate) => candidate.id === session.seriesId);
  if (!series) return commandFailed([commandIssue("sessionId", "The session's series is missing.")]);
  const fields = input.fields;
  const hasTemplateKeys = TEMPLATE_ONLY_KEYS.some((key) => fields[key] !== undefined);
  if (input.scope === "occurrence" && hasTemplateKeys) {
    return commandFailed([
      commandIssue("scope", "Recurrence pattern fields can only be changed with a series-wide scope."),
    ]);
  }
  const nonNoteKeys = Object.keys(fields).filter((key) => key !== "notes");
  const historical = (candidate: OpenPlaySession): boolean =>
    candidate.status === "completed" ||
    candidate.status === "cancelled" ||
    db.matches.some((match) => match.sessionId === candidate.id && match.status === "in-progress");

  if (input.scope === "occurrence" && historical(session) && nonNoteKeys.length > 0) {
    return commandFailed([
      commandIssue("scope", "Play has started or the occurrence is closed: only notes may change."),
    ]);
  }

  // Build the merged template candidate for validation.
  const mergedSeries: OpenPlaySeriesInput = {
    name: fields.name ?? series.name,
    startTime: fields.startTime ?? series.startTime,
    endTime: fields.endTime === undefined ? series.endTime : fields.endTime,
    durationMinutes: series.durationMinutes,
    venueId: fields.venueId === undefined ? series.venueId : fields.venueId,
    courtIds: fields.courtIds ?? series.courtIds,
    notes: fields.notes ?? series.notes,
    format: fields.format ?? series.format,
    targetCompletedMatches: fields.targetCompletedMatches ?? series.targetCompletedMatches,
    maxGamesPerPlayer: fields.maxGamesPerPlayer === undefined ? series.maxGamesPerPlayer : fields.maxGamesPerPlayer,
    scoring: fields.scoring ?? series.scoringSnapshot,
    pattern: fields.pattern ?? series.pattern,
    anchorDate: fields.anchorDate ?? series.anchorDate,
    weekdays: fields.weekdays ?? series.weekdays,
  };
  const issues = validateSeriesInput(db, mergedSeries);
  if (issues.length > 0) return commandFailed(issues);

  const targets =
    input.scope === "occurrence"
      ? [session]
      : db.openPlaySessions.filter(
          (candidate) =>
            candidate.seriesId === series.id &&
            (input.scope === "entire-series" ||
              candidate.date > session.date ||
              (candidate.date === session.date && candidate.startTime >= session.startTime)),
        );

  const keyOwners = new Map<string, ID>();
  for (const candidate of db.openPlaySessions) {
    if (candidate.seriesOccurrenceKey !== null) keyOwners.set(candidate.seriesOccurrenceKey, candidate.id);
  }

  const updatedById = new Map<ID, OpenPlaySession>();
  for (const target of targets) {
    const isHistorical = historical(target);
    if (isHistorical && nonNoteKeys.length > 0) {
      if (fields.notes !== undefined) updatedById.set(target.id, { ...target, notes: fields.notes, updatedAt: ctx.now });
      continue;
    }
    const startTime = fields.startTime ?? target.startTime;
    const nextKey = occurrenceKey(series.id, target.date, startTime);
    const owner = keyOwners.get(nextKey);
    if (owner !== undefined && owner !== target.id) {
      return commandFailed([
        commandIssue("startTime", `Another occurrence already occupies ${target.date} ${startTime}.`),
      ]);
    }
    if (target.seriesOccurrenceKey !== null) keyOwners.delete(target.seriesOccurrenceKey);
    keyOwners.set(nextKey, target.id);
    const changedAnything = nonNoteKeys.some((key) => (fields as Record<string, unknown>)[key] !== undefined);
    updatedById.set(target.id, {
      ...target,
      name: fields.name ?? target.name,
      startTime,
      endTime: fields.endTime === undefined ? target.endTime : fields.endTime,
      venueId: fields.venueId === undefined ? target.venueId : fields.venueId,
      courtIds: fields.courtIds ?? target.courtIds,
      notes: fields.notes ?? target.notes,
      format: fields.format ?? target.format,
      targetCompletedMatches: fields.targetCompletedMatches ?? target.targetCompletedMatches,
      maxGamesPerPlayer:
        fields.maxGamesPerPlayer === undefined ? target.maxGamesPerPlayer : fields.maxGamesPerPlayer,
      scoringSnapshot: fields.scoring ? { ...fields.scoring } : target.scoringSnapshot,
      seriesOccurrenceKey: nextKey,
      seriesOverride: input.scope === "occurrence" ? changedAnything || target.seriesOverride : target.seriesOverride,
      updatedAt: ctx.now,
    });
  }

  const seriesChanged = input.scope !== "occurrence";
  const updatedSeries: OpenPlaySeries = seriesChanged
    ? {
        ...series,
        name: mergedSeries.name.trim(),
        startTime: mergedSeries.startTime,
        endTime: mergedSeries.endTime,
        venueId: mergedSeries.venueId,
        courtIds: [...mergedSeries.courtIds],
        notes: mergedSeries.notes.trim(),
        format: mergedSeries.format,
        targetCompletedMatches: mergedSeries.targetCompletedMatches,
        maxGamesPerPlayer: mergedSeries.maxGamesPerPlayer,
        scoringSnapshot: { ...mergedSeries.scoring },
        pattern: mergedSeries.pattern,
        anchorDate: mergedSeries.anchorDate,
        weekdays: [...mergedSeries.weekdays].sort((a, b) => a - b),
        templateRevision: series.templateRevision + 1,
        updatedAt: ctx.now,
      }
    : series;

  const workingDb: ClubDatabase = {
    ...db,
    openPlaySeries: db.openPlaySeries.map((candidate) => (candidate.id === series.id ? updatedSeries : candidate)),
    openPlaySessions: db.openPlaySessions.map((candidate) => updatedById.get(candidate.id) ?? candidate),
  };
  const generated = seriesChanged ? buildOccurrenceSessions(workingDb, updatedSeries, ctx.now, ctx.createId) : [];
  const next: ClubDatabase = {
    ...workingDb,
    openPlaySessions: [...workingDb.openPlaySessions, ...generated],
  };
  const scopeLabel =
    input.scope === "occurrence" ? "this occurrence only" : input.scope === "this-and-future" ? "this and future occurrences" : "the entire series";
  return commit(next, undefined, [
    audit(
      ctx,
      "open-play-series.scope-edit",
      "open-play-series",
      series.id,
      `Series edit (${scopeLabel}) applied to ${updatedById.size} occurrence(s)${
        generated.length > 0 ? `; ${generated.length} new occurrence(s) generated` : ""
      }${input.reason?.trim() ? `: ${input.reason.trim()}` : "."}`,
    ),
  ]);
}

/** Cancels one occurrence and keeps it as a generation exception (RC-3). */
export function cancelSeriesOccurrence(
  db: ClubDatabase,
  input: { sessionId: ID; reason: string },
  ctx: CommandContext,
): CommandResult {
  const session = db.openPlaySessions.find((candidate) => candidate.id === input.sessionId);
  if (!session) return commandFailed([commandIssue("sessionId", "Unknown Open Play session.")]);
  if (session.seriesId === null || session.seriesOccurrenceKey === null) {
    return commandFailed([commandIssue("sessionId", "This session is not a recurring-series occurrence.")]);
  }
  const reason = input.reason.trim();
  if (!reason) return commandFailed([commandIssue("reason", "A reason is required to cancel an occurrence.")]);
  const cancelled = setOpenPlaySessionStatus(db, { sessionId: session.id, status: "cancelled" }, ctx);
  if (!cancelled.ok) return cancelled;
  const exception = audit(
    ctx,
    "open-play-series.exception",
    "open-play-series",
    session.seriesId,
    `Occurrence ${session.seriesOccurrenceKey} cancelled (${reason}); it remains recorded so generation never recreates it. No matches or rating changes were created.`,
  );
  const saved = commit(
    { ...cancelled.db, activityLog: [...cancelled.db.activityLog, exception] },
    undefined,
    [],
  );
  if (!saved.ok) return saved;
  return { ...saved, activity: [...cancelled.activity, exception] };
}

// ————— Automatic weighted matchmaking (Addendum §18.2, M-1–M-6) —————

export interface MatchmakingCandidateChoice {
  sideA: ID[];
  sideB: ID[];
  score: number;
}

export type GenerateNextSessionMatchValue =
  | { status: "created"; matchId: ID }
  | { status: "tied"; candidates: MatchmakingCandidateChoice[] }
  | { status: "none"; reasons: string[] };

/**
 * Creates the highest-scoring valid match. Exact top-score ties change
 * nothing and are returned for explicit host selection (M-3).
 */
export function generateNextSessionMatch(
  db: ClubDatabase,
  input: {
    sessionId: ID;
    courtId?: ID | null;
    overrideSoftMax?: boolean;
    overrideRest?: boolean;
    /** Host-selected candidate from a previous exact tie. */
    candidate?: { sideA: ID[]; sideB: ID[] };
  },
  ctx: CommandContext,
): CommandResult<GenerateNextSessionMatchValue> {
  const session = db.openPlaySessions.find((candidate) => candidate.id === input.sessionId);
  if (!session) return commandFailed([commandIssue("sessionId", "Unknown Open Play session.")]);
  if (session.status !== "active") {
    return commandFailed([commandIssue("sessionId", "Start the session before generating matches.")]);
  }
  if (isSessionPaused(db, session.id)) {
    return commandFailed([commandIssue("sessionId", "Resume the session before generating matches.")]);
  }
  const overrideReason =
    input.overrideSoftMax || input.overrideRest
      ? `Host override of ${[input.overrideSoftMax ? "soft maximum" : null, input.overrideRest ? "rest rule" : null].filter(Boolean).join(" and ")}.`
      : null;

  if (input.candidate) {
    const created = createSessionMatch(
      db,
      {
        sessionId: session.id,
        courtId: input.courtId ?? null,
        format: session.format,
        sideA: input.candidate.sideA,
        sideB: input.candidate.sideB,
        assignmentOrigin: "generated",
        overrideReason,
      },
      ctx,
    );
    if (!created.ok) return created;
    return { ...created, value: { status: "created", matchId: created.value } };
  }

  const decision = generateMatchmakingDecision(db, session.id, ctx.now, {
    courtIds: input.courtId ? [input.courtId] : undefined,
    overrideSoftMax: input.overrideSoftMax,
    overrideRest: input.overrideRest,
  });
  if (!decision) return commandFailed([commandIssue("sessionId", "The session could not be read.")]);
  if (decision.best.length === 0) {
    return unchanged(db, {
      status: "none",
      reasons: [
        `Need ${decision.playersPerMatch} eligible player(s) and a free court.`,
        ...decision.excluded.map((entry) => `${entry.playerName}: ${entry.reason}`),
      ],
    });
  }
  if (decision.tied) {
    return unchanged(db, {
      status: "tied",
      candidates: decision.best.map((candidate) => ({
        sideA: candidate.sideA,
        sideB: candidate.sideB,
        score: candidate.scores.total,
      })),
    });
  }
  const top = decision.best[0];
  const created = createSessionMatch(
    db,
    {
      sessionId: session.id,
      courtId: input.courtId ?? decision.courtId,
      format: session.format,
      sideA: top.sideA,
      sideB: top.sideB,
      assignmentOrigin: "generated",
      overrideReason,
    },
    ctx,
  );
  if (!created.ok) return created;
  return { ...created, value: { status: "created", matchId: created.value } };
}

export interface RegenerateSessionQueueValue {
  voided: number;
  created: number;
  tied: MatchmakingCandidateChoice[];
}

/**
 * Recomputes only unstarted, unlocked assignments. Completed results,
 * in-progress matches/live snapshots and locked matches are preserved.
 */
export function regenerateSessionQueue(
  db: ClubDatabase,
  input: { sessionId: ID },
  ctx: CommandContext,
): CommandResult<RegenerateSessionQueueValue> {
  const session = db.openPlaySessions.find((candidate) => candidate.id === input.sessionId);
  if (!session) return commandFailed([commandIssue("sessionId", "Unknown Open Play session.")]);
  if (session.status !== "active") {
    return commandFailed([commandIssue("sessionId", "Only an active session's queue can be regenerated.")]);
  }
  if (isSessionPaused(db, session.id)) {
    return commandFailed([commandIssue("sessionId", "Resume the session before regenerating its queue.")]);
  }
  const removable = db.matches.filter(
    (match) => match.sessionId === session.id && match.status === "scheduled" && !match.locked,
  );
  let working = db;
  const activity = [];
  let voided = 0;
  for (const match of removable) {
    const result = voidMatch(working, { matchId: match.id, reason: "Queue regenerated by host." }, ctx);
    if (!result.ok) return result;
    working = result.db;
    activity.push(...result.activity);
    voided += 1;
  }

  let created = 0;
  let tied: MatchmakingCandidateChoice[] = [];
  for (;;) {
    const step = generateNextSessionMatch(working, { sessionId: session.id }, ctx);
    if (!step.ok) return step;
    if (step.value.status !== "created") {
      if (step.value.status === "tied") tied = step.value.candidates;
      break;
    }
    working = step.db;
    activity.push(...step.activity);
    created += 1;
  }
  if (voided === 0 && created === 0) return unchanged(db, { voided: 0, created: 0, tied: [] });
  return { ok: true, db: working, value: { voided, created, tied }, activity };
}


