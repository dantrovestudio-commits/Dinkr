import type {
  ClubDatabase,
  ID,
  Player,
  PlayerStatus,
  RatingApplication,
} from "../types";
import {
  commandFailed,
  commandIssue,
  type CommandContext,
  type CommandResult,
} from "./result";
import { auditEntry as audit, commitDatabase as commit, unchangedDatabase as unchanged } from "./helpers";
import { activeInitialAssessments, hasMatchBasedApplications, isReversed } from "../playerLedger";

/**
 * Player management commands (PRD §4, §13).
 *
 * Identity is the stable player ID. Per PRD §3.2/§13.1 names are display
 * values, never identifiers, so two players may legitimately share a name;
 * duplicate *IDs* are rejected by database validation. Editing always updates
 * the record with the given ID and never appends a second one.
 */

export interface PlayerDetailsInput {
  fullName: string;
  divisionId: ID;
  phone: string;
  email: string;
  notes: string;
  /** Optional profile image URL. Empty means initials are shown. */
  avatarUrl?: string;
}

export interface RegisterPlayerInput extends PlayerDetailsInput {
  initialRating: number;
}

function validateDetails(
  db: ClubDatabase,
  input: PlayerDetailsInput,
  currentDivisionId?: ID,
): ReturnType<typeof commandIssue>[] {
  const issues: ReturnType<typeof commandIssue>[] = [];
  if (!input.fullName.trim()) issues.push(commandIssue("fullName", "Player name is required."));
  const division = db.settings.divisions.find((d) => d.id === input.divisionId);
  if (!division) {
    issues.push(commandIssue("divisionId", "Choose an existing division."));
  } else if (!division.active && input.divisionId !== currentDivisionId) {
    issues.push(commandIssue("divisionId", "Choose an active division for a new assignment."));
  }
  const avatarUrl = (input.avatarUrl ?? "").trim();
  if (avatarUrl && !/^(https?:\/\/|data:image\/)/i.test(avatarUrl)) {
    issues.push(commandIssue("avatarUrl", "Avatar must be an http(s) image URL, a data image, or empty."));
  }
  return issues;
}

/** v3 ledger metadata shared by every non-match baseline row. */
function baselineLedgerFields(db: ClubDatabase): Pick<
  RatingApplication,
  | "matchCategory"
  | "calculationParameters"
  | "parameterVersion"
  | "formulaVersion"
  | "sourceResultVersion"
  | "supersededBy"
  | "supersededAt"
  | "supersededReason"
  | "administrator"
  | "replacesApplicationId"
  | "replayBatchId"
> {
  const parameters = { ...db.settings.ratingParameters };
  return {
    matchCategory: null,
    calculationParameters: parameters,
    parameterVersion: parameters.parameterVersion,
    formulaVersion: parameters.formulaVersion,
    sourceResultVersion: null,
    supersededBy: null,
    supersededAt: null,
    supersededReason: null,
    administrator: null,
    replacesApplicationId: null,
    replayBatchId: null,
  };
}

function validateRating(db: ClubDatabase, rating: number): ReturnType<typeof commandIssue>[] {
  if (typeof rating !== "number" || !Number.isFinite(rating)) {
    return [commandIssue("rating", "Enter a valid numerical rating.")];
  }
  const issues: ReturnType<typeof commandIssue>[] = [];
  const minimum = db.settings.minimumRating;
  const maximum = db.settings.ratingParameters.maximumRating;
  if (rating < minimum) {
    issues.push(commandIssue("rating", `Rating must be at least ${minimum.toFixed(2)}.`));
  }
  if (maximum !== null && rating > maximum) {
    issues.push(commandIssue("rating", `Rating must not exceed ${maximum.toFixed(2)}.`));
  }
  return issues;
}

export function registerPlayer(
  db: ClubDatabase,
  input: RegisterPlayerInput,
  ctx: CommandContext,
): CommandResult<ID> {
  const issues = [...validateDetails(db, input), ...validateRating(db, input.initialRating)];
  if (issues.length > 0) return commandFailed(issues);

  const rating = input.initialRating;
  const player: Player = {
    id: ctx.createId(),
    fullName: input.fullName.trim(),
    avatarUrl: (input.avatarUrl ?? "").trim(),
    phone: input.phone.trim(),
    email: input.email.trim(),
    status: "active",
    divisionId: input.divisionId,
    rating,
    createdAt: ctx.now,
    updatedAt: ctx.now,
    notes: input.notes.trim(),
  };
  // A baseline snapshot, never a match result: no match, opponent, win/loss,
  // statistics, or match-derived change.
  const assessment: RatingApplication = {
    id: ctx.createId(),
    matchId: null,
    playerId: player.id,
    ratingBefore: rating,
    delta: 0,
    ratingAfter: rating,
    ...baselineLedgerFields(db),
    timestamp: ctx.now,
    reversalReference: null,
    kind: "initial-assessment",
    reason: "Host-assigned initial rating baseline.",
  };
  const next: ClubDatabase = {
    ...db,
    players: [...db.players, player],
    ratingApplications: [...db.ratingApplications, assessment],
  };
  return commit(next, player.id, [
    audit(ctx, "player.create", "player", player.id, `Player "${player.fullName}" registered.`),
    audit(
      ctx,
      "rating.initial-assessment",
      "rating-application",
      assessment.id,
      `Initial rating ${rating.toFixed(2)} recorded as a baseline assessment (no match effect).`,
    ),
  ]);
}

export function updatePlayer(
  db: ClubDatabase,
  input: PlayerDetailsInput & { playerId: ID },
  ctx: CommandContext,
): CommandResult {
  const existing = db.players.find((player) => player.id === input.playerId);
  if (!existing) return commandFailed([commandIssue("playerId", "Unknown player.")]);
  const issues = validateDetails(db, input, existing.divisionId);
  if (issues.length > 0) return commandFailed(issues);

  const fullName = input.fullName.trim();
  const phone = input.phone.trim();
  const email = input.email.trim();
  const notes = input.notes.trim();
  const avatarUrl = (input.avatarUrl ?? existing.avatarUrl).trim();
  if (
    fullName === existing.fullName &&
    input.divisionId === existing.divisionId &&
    phone === existing.phone &&
    email === existing.email &&
    notes === existing.notes &&
    avatarUrl === existing.avatarUrl
  ) {
    return unchanged(db, undefined);
  }
  const players = db.players.map((player) =>
    player.id === existing.id
      ? { ...player, fullName, divisionId: input.divisionId, phone, email, notes, avatarUrl, updatedAt: ctx.now }
      : player,
  );
  return commit({ ...db, players }, undefined, [
    audit(ctx, "player.update", "player", existing.id, `Player "${fullName}" updated.`),
  ]);
}

export function setPlayerStatus(
  db: ClubDatabase,
  input: { playerId: ID; status: PlayerStatus },
  ctx: CommandContext,
): CommandResult {
  const existing = db.players.find((player) => player.id === input.playerId);
  if (!existing) return commandFailed([commandIssue("playerId", "Unknown player.")]);
  if (existing.status === input.status) return unchanged(db, undefined);
  const players = db.players.map((player) =>
    player.id === existing.id ? { ...player, status: input.status, updatedAt: ctx.now } : player,
  );
  return commit({ ...db, players }, undefined, [
    audit(
      ctx,
      input.status === "active" ? "player.reactivate" : "player.deactivate",
      "player",
      existing.id,
      `Player "${existing.fullName}" ${input.status === "active" ? "reactivated" : "deactivated"}. History and references are unchanged.`,
    ),
  ]);
}

/** Host reassessment of the rating baseline. Blocked once match-based rating history exists. */
export function reassessPlayerRating(
  db: ClubDatabase,
  input: { playerId: ID; rating: number; note: string },
  ctx: CommandContext,
): CommandResult {
  const existing = db.players.find((player) => player.id === input.playerId);
  if (!existing) return commandFailed([commandIssue("playerId", "Unknown player.")]);
  const issues = validateRating(db, input.rating);
  if (issues.length > 0) return commandFailed(issues);
  if (hasMatchBasedApplications(db, existing.id)) {
    return commandFailed([
      commandIssue(
        "rating",
        "This player has match-based rating history. Reassessment is blocked until rating replay is available.",
      ),
    ]);
  }

  const rating = input.rating;
  const note = input.note.trim();
  const assessment: RatingApplication = {
    id: ctx.createId(),
    matchId: null,
    playerId: existing.id,
    ratingBefore: rating,
    delta: 0,
    ratingAfter: rating,
    ...baselineLedgerFields(db),
    timestamp: ctx.now,
    reversalReference: null,
    kind: "initial-assessment",
    reason: note ? `Host reassessment: ${note}` : "Host reassessment baseline.",
  };
  const players = db.players.map((player) =>
    player.id === existing.id ? { ...player, rating, updatedAt: ctx.now } : player,
  );
  const next: ClubDatabase = {
    ...db,
    players,
    ratingApplications: [...db.ratingApplications, assessment],
  };
  return commit(next, undefined, [
    audit(
      ctx,
      "rating.reassess",
      "rating-application",
      assessment.id,
      `Rating baseline reassessed to ${rating.toFixed(2)} for "${existing.fullName}". Previous assessments kept.`,
    ),
  ]);
}

/**
 * Reverses the current baseline assessment. Only allowed when no match-based
 * history depends on it and another baseline remains; never rewrites history.
 */
export function reverseInitialAssessment(
  db: ClubDatabase,
  input: { applicationId: ID; reason: string },
  ctx: CommandContext,
): CommandResult {
  const target = db.ratingApplications.find((application) => application.id === input.applicationId);
  if (!target || target.kind !== "initial-assessment") {
    return commandFailed([commandIssue("applicationId", "Choose an initial assessment to reverse.")]);
  }
  const player = db.players.find((candidate) => candidate.id === target.playerId);
  if (!player) return commandFailed([commandIssue("applicationId", "The assessment's player is missing.")]);
  if (isReversed(db, target.id)) {
    return commandFailed([commandIssue("applicationId", "This assessment was already reversed.")]);
  }
  if (hasMatchBasedApplications(db, player.id)) {
    return commandFailed([
      commandIssue(
        "applicationId",
        "Match-based rating history depends on this baseline. Reversal is blocked until rating replay is available.",
      ),
    ]);
  }
  const baselines = activeInitialAssessments(db, player.id);
  if (baselines[baselines.length - 1]?.id !== target.id) {
    return commandFailed([commandIssue("applicationId", "Only the current assessment baseline can be reversed.")]);
  }
  if (baselines.length < 2) {
    return commandFailed([
      commandIssue("applicationId", "The only assessment baseline cannot be reversed; at least one must remain."),
    ]);
  }

  const previous = baselines[baselines.length - 2];
  const reason = input.reason.trim() || "Host reversed an initial assessment.";
  const reversal: RatingApplication = {
    id: ctx.createId(),
    matchId: null,
    playerId: player.id,
    ratingBefore: target.ratingAfter,
    delta: previous.ratingAfter - target.ratingAfter,
    ratingAfter: previous.ratingAfter,
    ...baselineLedgerFields(db),
    timestamp: ctx.now,
    reversalReference: target.id,
    kind: "reversal",
    reason,
  };
  const players = db.players.map((candidate) =>
    candidate.id === player.id ? { ...candidate, rating: previous.ratingAfter, updatedAt: ctx.now } : candidate,
  );
  const next: ClubDatabase = {
    ...db,
    players,
    ratingApplications: [...db.ratingApplications, reversal],
  };
  return commit(next, undefined, [
    audit(
      ctx,
      "rating.reverse-assessment",
      "rating-application",
      reversal.id,
      `Initial assessment ${target.id} reversed; current baseline is ${previous.ratingAfter.toFixed(2)}.`,
    ),
  ]);
}
