import {
  commandFailed,
  commandIssue,
  type CommandContext,
  type CommandResult,
} from "./result";
import { auditEntry as audit, commitDatabase as commit, unchangedDatabase as unchanged } from "./helpers";
import type { ClubDatabase, Court, Division, ID, MatchFormat, RatingParameters, ScoringConfig, Venue } from "../types";
import { validateRatingParameters } from "../rating/engine";
import { validateApprovedRules } from "../scoring/sideOut";

/**
 * Club configuration commands (PRD §4.3, §12, §13.2).
 *
 * Every command returns a completely validated next database or structured
 * issues. Permanent deletion is intentionally not implemented: divisions,
 * venues and courts are deactivated so existing references stay valid.
 */

function withSettings(db: ClubDatabase, patch: Partial<ClubDatabase["settings"]>, now: string): ClubDatabase {
  return { ...db, settings: { ...db.settings, ...patch, updatedAt: now } };
}

function normalizedName(name: string): string {
  return name.trim().toLocaleLowerCase();
}

function divisionNameTaken(divisions: Division[], name: string, exceptId?: ID): boolean {
  return divisions.some((d) => d.id !== exceptId && normalizedName(d.name) === normalizedName(name));
}

// ————— Club details —————

export function updateClubDetails(
  db: ClubDatabase,
  input: { clubName: string; clubDetails: string },
  ctx: CommandContext,
): CommandResult {
  const clubName = input.clubName.trim();
  const clubDetails = input.clubDetails.trim();
  if (clubName === db.settings.clubName && clubDetails === db.settings.clubDetails) {
    return unchanged(db, undefined);
  }
  const next = withSettings(db, { clubName, clubDetails }, ctx.now);
  return commit(next, undefined, [
    audit(ctx, "club-details.update", "settings", null, "Club name/details updated."),
  ]);
}

// ————— Rating parameters (PRD §9.2, §9.9, §12) —————

/**
 * Updates the club-wide rating parameters. The change is prospective: every
 * existing match keeps the parameter snapshot recorded when it was created,
 * and no ledger row is rewritten. Historical replay stays a separate explicit
 * operation (a correction replays deterministically under those snapshots).
 */
export function updateRatingParameters(
  db: ClubDatabase,
  input: RatingParameters,
  ctx: CommandContext,
): CommandResult {
  const messages = validateRatingParameters(input);
  if (messages.length > 0) {
    return commandFailed(messages.map((message) => commandIssue("ratingParameters", message)));
  }
  const lowestRating = db.players.reduce(
    (lowest, player) => Math.min(lowest, player.rating),
    db.settings.ratingParameters.startingRating,
  );
  if (input.minimumRating > lowestRating) {
    return commandFailed([
      commandIssue(
        "minimumRating",
        `Minimum rating cannot exceed the lowest current player rating (${lowestRating.toFixed(2)}).`,
      ),
    ]);
  }
  const current = db.settings.ratingParameters;
  const same =
    current.startingRating === input.startingRating &&
    current.minimumRating === input.minimumRating &&
    current.kFactor === input.kFactor &&
    current.marginMultiplier === input.marginMultiplier &&
    current.expectedOutcomeDivisor === input.expectedOutcomeDivisor &&
    current.maximumRatingChange === input.maximumRatingChange &&
    current.maximumRating === input.maximumRating;
  if (same) return unchanged(db, undefined);
  const next = withSettings(
    db,
    {
      ratingParameters: {
        ...input,
        formulaVersion: current.formulaVersion,
        parameterVersion: current.parameterVersion,
      },
      // Validation keeps these flat settings mirrors of the formula parameters.
      minimumRating: input.minimumRating,
      defaultStartingRating: input.startingRating,
    },
    ctx.now,
  );
  return commit(next, undefined, [
    audit(
      ctx,
      "rating-parameters.update",
      "settings",
      null,
      "Rating parameters updated. The change applies prospectively only; existing matches keep their recorded parameter snapshots and ledger rows are never rewritten.",
    ),
  ]);
}

// ————— Session and match defaults (PRD §12) —————

export function updateClubDefaults(
  db: ClubDatabase,
  input: {
    scoringDefaults: ScoringConfig;
    openPlayDefaults: { format: MatchFormat; targetCompletedMatches: number; maxGamesPerPlayer: number | null };
  },
  ctx: CommandContext,
): CommandResult {
  const issues = [];
  if (input.scoringDefaults.mode !== "side-out") {
    issues.push(commandIssue("scoringDefaults", "Traditional side-out scoring is the only supported mode."));
  }
  for (const message of validateApprovedRules(input.scoringDefaults)) {
    issues.push(commandIssue("scoringDefaults", message));
  }
  if (input.openPlayDefaults.format !== "singles" && input.openPlayDefaults.format !== "doubles") {
    issues.push(commandIssue("openPlayDefaults.format", "Choose singles or doubles."));
  }
  if (!Number.isInteger(input.openPlayDefaults.targetCompletedMatches) || input.openPlayDefaults.targetCompletedMatches < 1) {
    issues.push(commandIssue("openPlayDefaults.targetCompletedMatches", "Target completed matches must be at least 1."));
  }
  if (
    input.openPlayDefaults.maxGamesPerPlayer !== null &&
    (!Number.isInteger(input.openPlayDefaults.maxGamesPerPlayer) || input.openPlayDefaults.maxGamesPerPlayer < 1)
  ) {
    issues.push(commandIssue("openPlayDefaults.maxGamesPerPlayer", "Maximum games must be a whole number of at least 1, or empty."));
  }
  if (issues.length > 0) return commandFailed(issues);

  const current = db.settings;
  const sameScoring =
    current.scoringDefaults.targetScore === input.scoringDefaults.targetScore &&
    current.scoringDefaults.winByTwo === input.scoringDefaults.winByTwo &&
    current.scoringDefaults.bestOf === input.scoringDefaults.bestOf;
  const sameOpenPlay =
    current.openPlayDefaults.format === input.openPlayDefaults.format &&
    current.openPlayDefaults.targetCompletedMatches === input.openPlayDefaults.targetCompletedMatches &&
    current.openPlayDefaults.maxGamesPerPlayer === input.openPlayDefaults.maxGamesPerPlayer;
  if (sameScoring && sameOpenPlay) return unchanged(db, undefined);

  const next = withSettings(
    db,
    {
      scoringDefaults: { ...input.scoringDefaults },
      openPlayDefaults: { ...input.openPlayDefaults },
    },
    ctx.now,
  );
  return commit(next, undefined, [
    audit(
      ctx,
      "club-defaults.update",
      "settings",
      null,
      "Open Play and scoring defaults updated. Existing sessions and matches keep their recorded snapshots.",
    ),
  ]);
}

// ————— Divisions (never deleted) —————

export function addDivision(
  db: ClubDatabase,
  input: { name: string },
  ctx: CommandContext,
): CommandResult<ID> {
  const name = input.name.trim();
  if (!name) return commandFailed([commandIssue("name", "Division name is required.")]);
  if (divisionNameTaken(db.settings.divisions, name)) {
    return commandFailed([commandIssue("name", `A division named "${name}" already exists.`)]);
  }
  const sortOrder = db.settings.divisions.reduce((max, d) => Math.max(max, d.sortOrder), 0) + 1;
  const division: Division = { id: ctx.createId(), name, sortOrder, active: true };
  const next = withSettings(
    db,
    { divisions: [...db.settings.divisions, division] },
    ctx.now,
  );
  return commit(next, division.id, [
    audit(ctx, "division.add", "settings", null, `Division "${name}" added.`),
  ]);
}

export function renameDivision(
  db: ClubDatabase,
  input: { divisionId: ID; name: string },
  ctx: CommandContext,
): CommandResult {
  const division = db.settings.divisions.find((d) => d.id === input.divisionId);
  if (!division) return commandFailed([commandIssue("divisionId", "Unknown division.")]);
  const name = input.name.trim();
  if (!name) return commandFailed([commandIssue("name", "Division name is required.")]);
  if (divisionNameTaken(db.settings.divisions, name, division.id)) {
    return commandFailed([commandIssue("name", `A division named "${name}" already exists.`)]);
  }
  if (name === division.name) return unchanged(db, undefined);
  const divisions = db.settings.divisions.map((d) => (d.id === division.id ? { ...d, name } : d));
  const next = withSettings(db, { divisions }, ctx.now);
  return commit(next, undefined, [
    audit(ctx, "division.rename", "settings", null, `Division "${division.name}" renamed to "${name}".`),
  ]);
}

export function setDivisionActive(
  db: ClubDatabase,
  input: { divisionId: ID; active: boolean },
  ctx: CommandContext,
): CommandResult {
  const division = db.settings.divisions.find((d) => d.id === input.divisionId);
  if (!division) return commandFailed([commandIssue("divisionId", "Unknown division.")]);
  if (division.active === input.active) return unchanged(db, undefined);
  const divisions = db.settings.divisions.map((d) =>
    d.id === division.id ? { ...d, active: input.active } : d,
  );
  const next = withSettings(db, { divisions }, ctx.now);
  return commit(next, undefined, [
    audit(
      ctx,
      input.active ? "division.reactivate" : "division.deactivate",
      "settings",
      null,
      `Division "${division.name}" ${input.active ? "reactivated" : "deactivated"}. Existing player references are unchanged.`,
    ),
  ]);
}

/** Applies a complete new division order (every division exactly once). */
export function setDivisionOrder(
  db: ClubDatabase,
  input: { orderedIds: ID[] },
  ctx: CommandContext,
): CommandResult {
  const current = [...db.settings.divisions].sort((a, b) => a.sortOrder - b.sortOrder);
  const currentIds = current.map((d) => d.id);
  const requested = input.orderedIds;
  const sameMembers =
    requested.length === currentIds.length &&
    new Set(requested).size === requested.length &&
    requested.every((id) => currentIds.includes(id));
  if (!sameMembers) {
    return commandFailed([commandIssue("orderedIds", "The new order must contain every division exactly once.")]);
  }
  if (currentIds.every((id, i) => id === requested[i])) return unchanged(db, undefined);
  const byId = new Map(db.settings.divisions.map((d) => [d.id, d]));
  const divisions = requested.map((id, index) => ({ ...byId.get(id)!, sortOrder: index + 1 }));
  const next = withSettings(db, { divisions }, ctx.now);
  return commit(next, undefined, [
    audit(ctx, "division.reorder", "settings", null, "Division order updated."),
  ]);
}

// ————— Venues (deactivate instead of delete) —————

export function addVenue(
  db: ClubDatabase,
  input: { name: string; address: string; notes: string },
  ctx: CommandContext,
): CommandResult<ID> {
  const name = input.name.trim();
  if (!name) return commandFailed([commandIssue("name", "Venue name is required.")]);
  const venue: Venue = {
    id: ctx.createId(),
    name,
    address: input.address.trim(),
    notes: input.notes.trim(),
    active: true,
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
  const next = {
    ...db,
    venues: [...db.venues, venue],
    settings: { ...db.settings, venueIds: [...db.settings.venueIds, venue.id], updatedAt: ctx.now },
  };
  return commit(next, venue.id, [audit(ctx, "venue.add", "venue", venue.id, `Venue "${name}" added.`)]);
}

export function updateVenue(
  db: ClubDatabase,
  input: { venueId: ID; name: string; address: string; notes: string },
  ctx: CommandContext,
): CommandResult {
  const venue = db.venues.find((v) => v.id === input.venueId);
  if (!venue) return commandFailed([commandIssue("venueId", "Unknown venue.")]);
  const name = input.name.trim();
  if (!name) return commandFailed([commandIssue("name", "Venue name is required.")]);
  const address = input.address.trim();
  const notes = input.notes.trim();
  if (name === venue.name && address === venue.address && notes === venue.notes) return unchanged(db, undefined);
  const venues = db.venues.map((v) =>
    v.id === venue.id ? { ...v, name, address, notes, updatedAt: ctx.now } : v,
  );
  const next = { ...db, venues, settings: { ...db.settings, updatedAt: ctx.now } };
  return commit(next, undefined, [
    audit(ctx, "venue.update", "venue", venue.id, `Venue "${venue.name}" updated.`),
  ]);
}

export function setVenueActive(
  db: ClubDatabase,
  input: { venueId: ID; active: boolean },
  ctx: CommandContext,
): CommandResult {
  const venue = db.venues.find((v) => v.id === input.venueId);
  if (!venue) return commandFailed([commandIssue("venueId", "Unknown venue.")]);
  if (venue.active === input.active) return unchanged(db, undefined);
  const venues = db.venues.map((v) =>
    v.id === venue.id ? { ...v, active: input.active, updatedAt: ctx.now } : v,
  );
  const next = { ...db, venues, settings: { ...db.settings, updatedAt: ctx.now } };
  return commit(next, undefined, [
    audit(
      ctx,
      input.active ? "venue.reactivate" : "venue.deactivate",
      "venue",
      venue.id,
      `Venue "${venue.name}" ${input.active ? "reactivated" : "deactivated"}; stored courts and references are unchanged.`,
    ),
  ]);
}

// ————— Courts (deactivate instead of delete) —————

export function addCourt(
  db: ClubDatabase,
  input: { venueId: ID; name: string },
  ctx: CommandContext,
): CommandResult<ID> {
  const name = input.name.trim();
  if (!name) return commandFailed([commandIssue("name", "Court name is required.")]);
  if (!db.venues.some((v) => v.id === input.venueId)) {
    return commandFailed([commandIssue("venueId", "Choose an existing venue.")]);
  }
  const sortOrder = db.courts.reduce((max, c) => Math.max(max, c.sortOrder), 0) + 1;
  const court: Court = {
    id: ctx.createId(),
    venueId: input.venueId,
    name,
    sortOrder,
    active: true,
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
  const next = {
    ...db,
    courts: [...db.courts, court],
    settings: { ...db.settings, courtIds: [...db.settings.courtIds, court.id], updatedAt: ctx.now },
  };
  return commit(next, court.id, [audit(ctx, "court.add", "court", court.id, `Court "${name}" added.`)]);
}

export function updateCourt(
  db: ClubDatabase,
  input: { courtId: ID; venueId: ID; name: string },
  ctx: CommandContext,
): CommandResult {
  const court = db.courts.find((c) => c.id === input.courtId);
  if (!court) return commandFailed([commandIssue("courtId", "Unknown court.")]);
  const name = input.name.trim();
  if (!name) return commandFailed([commandIssue("name", "Court name is required.")]);
  if (!db.venues.some((v) => v.id === input.venueId)) {
    return commandFailed([commandIssue("venueId", "Choose an existing venue.")]);
  }
  if (name === court.name && input.venueId === court.venueId) return unchanged(db, undefined);
  const courts = db.courts.map((c) =>
    c.id === court.id ? { ...c, name, venueId: input.venueId, updatedAt: ctx.now } : c,
  );
  const next = { ...db, courts, settings: { ...db.settings, updatedAt: ctx.now } };
  return commit(next, undefined, [
    audit(ctx, "court.update", "court", court.id, `Court "${court.name}" updated.`),
  ]);
}

export function setCourtActive(
  db: ClubDatabase,
  input: { courtId: ID; active: boolean },
  ctx: CommandContext,
): CommandResult {
  const court = db.courts.find((c) => c.id === input.courtId);
  if (!court) return commandFailed([commandIssue("courtId", "Unknown court.")]);
  if (court.active === input.active) return unchanged(db, undefined);
  const courts = db.courts.map((c) =>
    c.id === court.id ? { ...c, active: input.active, updatedAt: ctx.now } : c,
  );
  const next = { ...db, courts, settings: { ...db.settings, updatedAt: ctx.now } };
  return commit(next, undefined, [
    audit(
      ctx,
      input.active ? "court.reactivate" : "court.deactivate",
      "court",
      court.id,
      `Court "${court.name}" ${input.active ? "reactivated" : "deactivated"}.`,
    ),
  ]);
}
