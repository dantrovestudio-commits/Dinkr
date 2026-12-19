import {
  CLUB_SCHEMA_VERSION,
  SEEDING_ALGORITHM_VERSION,
  type ClubDatabase,
  type ID,
  type Match,
  type MatchFormat,
  type ScoringConfig,
  type Tournament,
  type TournamentEntry,
  type TournamentEntryMode,
  type TournamentEntryStatus,
  type TournamentFormat,
  type TournamentMatchReference,
  type TournamentPool,
  type TournamentSnapshot,
  type TournamentStage,
} from "../types";
import {
  commandFailed,
  commandIssue,
  type CommandContext,
  type CommandResult,
} from "./result";
import { auditEntry as audit, commitDatabase as commit, unchangedDatabase as unchanged } from "./helpers";
import { validateApprovedRules } from "../scoring/sideOut";
import { validateTournamentSnapshotPayload } from "../validation";
import { defaultRatingEligibility, recordAdministrativeResult, updateScheduledMatch } from "./matches";
import { buildRoundRobinRounds } from "../tournaments/roundRobin";
import { orderEntriesForSeeding, poolSizesFor, snakeAllocate, swissDefaultRounds, swissPairings } from "../tournaments/formats";
import { advanceTournamentBracket, dependentTournamentMatchIds } from "../tournaments/progression";
import { deriveSwissStandings } from "../tournaments/swiss";
import { tournamentRestConflicts } from "../tournaments/scheduling";
import { deriveDashboardOverview } from "../overview";
import { derivePoolStandings } from "../projections/tournamentStandings";

/**
 * Tournament foundation commands (PRD §10.2–10.4, §10.13, §15.2).
 *
 * M9.1 supports draft setup, roster entries, manual seeds and event linking
 * only. No fixtures, pools, brackets, standings, scheduling or progression are
 * generated: those remain blocked by the §18 tournament gates.
 */

const TOURNAMENT_FORMATS: TournamentFormat[] = [
  "round-robin",
  "swiss",
  "pool-play",
  "single-elimination",
  "double-elimination",
  "consolation",
];
const ENTRY_MODES: TournamentEntryMode[] = ["singles", "fixed-doubles"];
const ACTIVE_ENTRY_STATUSES: TournamentEntryStatus[] = ["active", "checked-in", "late"];

const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;
const LOCAL_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function isRealDate(value: string): boolean {
  if (!LOCAL_DATE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(year, month - 1, day);
  return parsed.getFullYear() === year && parsed.getMonth() === month - 1 && parsed.getDate() === day;
}

/** FNV-1a 32-bit hash used to derive a reproducible draw seed from a stable ID. */
export function deterministicDrawSeed(value: string): number {
  let hash = 2166136261;
  for (const character of value) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}

export interface TournamentInput {
  name: string;
  date: string;
  startTime: string;
  venueId: ID | null;
  courtIds: ID[];
  format: MatchFormat;
  tournamentFormat: TournamentFormat;
  entryMode: TournamentEntryMode;
  scoring: ScoringConfig;
  notes: string;
  /** Optional event to link through Event.linkedTournamentId. */
  eventId: ID | null;
}

function validateTournamentScoring(scoring: ScoringConfig) {
  const issues: ReturnType<typeof commandIssue>[] = [];
  if (scoring.mode !== "side-out") {
    issues.push(commandIssue("scoring", "Traditional side-out scoring is the only supported mode."));
  }
  for (const message of validateApprovedRules(scoring)) issues.push(commandIssue("scoring", message));
  return issues;
}

function validateTournamentInput(db: ClubDatabase, input: TournamentInput) {
  const issues = [];
  if (!input.name.trim()) issues.push(commandIssue("name", "Tournament name is required."));
  if (!isRealDate(input.date)) issues.push(commandIssue("date", "Enter a valid tournament date."));
  if (!LOCAL_TIME.test(input.startTime)) issues.push(commandIssue("startTime", "Enter a valid start time (HH:mm)."));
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
  if (input.format !== "singles" && input.format !== "doubles") {
    issues.push(commandIssue("format", "Choose singles or doubles."));
  }
  if (!TOURNAMENT_FORMATS.includes(input.tournamentFormat)) {
    issues.push(commandIssue("tournamentFormat", "Choose a supported tournament format."));
  }
  if (!ENTRY_MODES.includes(input.entryMode)) {
    issues.push(commandIssue("entryMode", "Choose singles or fixed-doubles entries."));
  } else if (
    (input.entryMode === "singles" && input.format !== "singles") ||
    (input.entryMode === "fixed-doubles" && input.format !== "doubles")
  ) {
    issues.push(commandIssue("entryMode", "Entry mode must match the tournament match format."));
  }
  if (input.scoring !== null) {
    issues.push(...validateTournamentScoring(input.scoring));
  }  if (input.eventId !== null && !db.events.some((event) => event.id === input.eventId)) {
    issues.push(commandIssue("eventId", "Choose an existing event."));
  }
  return issues;
}

/**
 * Links the requested event to this tournament and unlinks the event previously
 * shown in the form (only when it actually points at this tournament). Other
 * events linked from the Events module are preserved. Returns issues on conflict.
 */
function applyEventLink(
  db: ClubDatabase,
  tournamentId: ID,
  requestedEventId: ID | null,
  previousEventId: ID | null,
  ctx: CommandContext,
): ClubDatabase | ReturnType<typeof commandIssue>[] {
  if (requestedEventId === previousEventId) return db;
  if (requestedEventId !== null) {
    const target = db.events.find((event) => event.id === requestedEventId);
    if (!target) return [commandIssue("eventId", "Choose an existing event.")];
    if (target.linkedTournamentId !== null && target.linkedTournamentId !== tournamentId) {
      return [commandIssue("eventId", "That event is already linked to another tournament.")];
    }
  }
  const events = db.events.map((event) => {
    if (
      previousEventId !== null &&
      event.id === previousEventId &&
      requestedEventId !== previousEventId &&
      event.linkedTournamentId === tournamentId
    ) {
      return { ...event, linkedTournamentId: null, updatedAt: ctx.now };
    }
    if (requestedEventId !== null && event.id === requestedEventId) {
      return { ...event, linkedTournamentId: tournamentId, updatedAt: ctx.now };
    }
    return event;
  });
  return { ...db, events };
}

export function createTournament(
  db: ClubDatabase,
  input: TournamentInput,
  ctx: CommandContext,
): CommandResult<ID> {
  const issues = validateTournamentInput(db, input);
  if (issues.length > 0) return commandFailed(issues);

  const id = ctx.createId();
  const linked = applyEventLink(db, id, input.eventId, null, ctx);
  if (Array.isArray(linked)) return commandFailed(linked);

  const tournament: Tournament = {
    id,
    name: input.name.trim(),
    date: input.date,
    startTime: input.startTime,
    venueId: input.venueId,
    courtIds: [...input.courtIds],
    format: input.format,
    tournamentFormat: input.tournamentFormat,
    entryMode: input.entryMode,
    scoringSnapshot: { ...input.scoring },
    // The deterministic draw seed is persisted with the tournament config.
    seedingConfig: {
      drawSeed: deterministicDrawSeed(id),
      algorithm: SEEDING_ALGORITHM_VERSION,
      rawDraws: [],
      order: [],
      seededAt: null,
    },
    qualificationRules: {},
    status: "draft",
    rosterLockedAt: null,
    notes: input.notes.trim(),
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
  const next: ClubDatabase = { ...linked, tournaments: [...linked.tournaments, tournament] };
  return commit(next, tournament.id, [
    audit(ctx, "tournament.create", "tournament", tournament.id, `Tournament "${tournament.name}" created.`),
  ]);
}

export function updateTournament(
  db: ClubDatabase,
  input: TournamentInput & { tournamentId: ID },
  ctx: CommandContext,
): CommandResult {
  const existing = db.tournaments.find((candidate) => candidate.id === input.tournamentId);
  if (!existing) return commandFailed([commandIssue("tournamentId", "Unknown tournament.")]);
  if (existing.status !== "draft") {
    return commandFailed([commandIssue("tournamentId", "Only a draft tournament can be edited.")]);
  }
  const issues = validateTournamentInput(db, input);
  if (issues.length > 0) return commandFailed(issues);

  const previousEventId = db.events.find((event) => event.linkedTournamentId === existing.id)?.id ?? null;
  const linked = applyEventLink(db, existing.id, input.eventId, previousEventId, ctx);
  if (Array.isArray(linked)) return commandFailed(linked);

  const name = input.name.trim();
  const notes = input.notes.trim();
  const fieldsUnchanged =
    name === existing.name &&
    input.date === existing.date &&
    input.startTime === existing.startTime &&
    input.venueId === existing.venueId &&
    JSON.stringify(input.courtIds) === JSON.stringify(existing.courtIds) &&
    input.format === existing.format &&
    input.tournamentFormat === existing.tournamentFormat &&
    input.entryMode === existing.entryMode &&
    JSON.stringify(input.scoring) === JSON.stringify(existing.scoringSnapshot) &&
    notes === existing.notes;
  if (fieldsUnchanged && linked === db) return unchanged(db, undefined);

  const tournaments = linked.tournaments.map((tournament) =>
    tournament.id === existing.id
      ? {
          ...tournament,
          name,
          date: input.date,
          startTime: input.startTime,
          venueId: input.venueId,
          courtIds: [...input.courtIds],
          format: input.format,
          tournamentFormat: input.tournamentFormat,
          entryMode: input.entryMode,
          scoringSnapshot: { ...input.scoring },
          notes,
          updatedAt: ctx.now,
        }
      : tournament,
  );
  return commit({ ...linked, tournaments }, undefined, [
    audit(ctx, "tournament.update", "tournament", existing.id, `Tournament "${name}" updated.`),
  ]);
}

// ————— Entries, teams and manual seeds (M9.1) —————

export interface TournamentEntryInput {
  tournamentId: ID;
  playerIds: ID[];
  name: string;
  seed: number | null;
}

export function entryPlayerCount(entryMode: TournamentEntryMode): number {
  return entryMode === "singles" ? 1 : 2;
}

function validateEntry(
  db: ClubDatabase,
  tournament: Tournament,
  input: { playerIds: ID[]; name: string; seed: number | null },
  existingEntryId?: ID,
) {
  const issues = [];
  const expected = entryPlayerCount(tournament.entryMode);
  if (input.playerIds.length !== expected) {
    issues.push(commandIssue("playerIds", `${tournament.entryMode} entries require exactly ${expected} player(s).`));
  }
  if (new Set(input.playerIds).size !== input.playerIds.length) {
    issues.push(commandIssue("playerIds", "A player can only appear once in an entry."));
  }
  for (const playerId of input.playerIds) {
    const player = db.players.find((candidate) => candidate.id === playerId);
    if (!player) issues.push(commandIssue("playerIds", `Unknown player "${playerId}".`));
    else if (player.status !== "active") issues.push(commandIssue("playerIds", `"${player.fullName}" is inactive.`));

    const conflict = db.tournamentEntries.find(
      (entry) =>
        entry.tournamentId === tournament.id &&
        entry.id !== existingEntryId &&
        ACTIVE_ENTRY_STATUSES.includes(entry.status) &&
        entry.playerIds.includes(playerId),
    );
    if (conflict) {
      issues.push(commandIssue("playerIds", `"${player?.fullName ?? playerId}" already has an active entry in this tournament.`));
    }
  }
  if (input.seed !== null) {
    if (!Number.isInteger(input.seed) || input.seed < 1) {
      issues.push(commandIssue("seed", "A seed must be a whole number of at least 1, or empty."));
    } else {
      const seedConflict = db.tournamentEntries.find(
        (entry) =>
          entry.tournamentId === tournament.id &&
          entry.id !== existingEntryId &&
          ACTIVE_ENTRY_STATUSES.includes(entry.status) &&
          entry.seed === input.seed,
      );
      if (seedConflict) issues.push(commandIssue("seed", `Seed ${input.seed} is already assigned to "${seedConflict.name}".`));
    }
  }
  if (!input.name.trim()) issues.push(commandIssue("name", "Entry name is required."));
  return issues;
}

export function addTournamentEntry(
  db: ClubDatabase,
  input: TournamentEntryInput,
  ctx: CommandContext,
): CommandResult<ID> {
  const tournament = db.tournaments.find((candidate) => candidate.id === input.tournamentId);
  if (!tournament) return commandFailed([commandIssue("tournamentId", "Unknown tournament.")]);
  if (tournament.rosterLockedAt !== null) {
    return commandFailed([commandIssue("tournamentId", "The roster is locked. Unlock it before changing entries.")]);
  }
  if (tournament.status !== "draft") {
    return commandFailed([commandIssue("tournamentId", "Entries can only be changed while the tournament is a draft.")]);
  }
  const issues = validateEntry(db, tournament, input);
  if (issues.length > 0) return commandFailed(issues);

  const entry: TournamentEntry = {
    id: ctx.createId(),
    tournamentId: tournament.id,
    name: input.name.trim(),
    playerIds: [...input.playerIds],
    seed: input.seed,
    poolId: null,
    status: "active",
    checkedInAt: null,
    replacementAudit: [],
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
  const next: ClubDatabase = { ...db, tournamentEntries: [...db.tournamentEntries, entry] };
  return commit(next, entry.id, [
    audit(
      ctx,
      "tournament.entry.add",
      "tournament-entry",
      entry.id,
      `Entry "${entry.name}" added to "${tournament.name}"${entry.seed !== null ? ` with seed ${entry.seed}` : ""}.`,
    ),
  ]);
}

export function updateTournamentEntry(
  db: ClubDatabase,
  input: { entryId: ID; playerIds: ID[]; name: string; seed: number | null },
  ctx: CommandContext,
): CommandResult {
  const existing = db.tournamentEntries.find((candidate) => candidate.id === input.entryId);
  if (!existing) return commandFailed([commandIssue("entryId", "Unknown tournament entry.")]);
  const tournament = db.tournaments.find((candidate) => candidate.id === existing.tournamentId);
  if (!tournament) return commandFailed([commandIssue("entryId", "The entry's tournament is missing.")]);
  if (tournament.rosterLockedAt !== null) {
    return commandFailed([commandIssue("entryId", "The roster is locked. Unlock it before changing entries.")]);
  }
  if (tournament.status !== "draft") {
    return commandFailed([commandIssue("entryId", "Entries can only be changed while the tournament is a draft.")]);
  }
  const issues = validateEntry(db, tournament, input, existing.id);
  if (issues.length > 0) return commandFailed(issues);

  if (
    existing.name === input.name.trim() &&
    JSON.stringify(existing.playerIds) === JSON.stringify(input.playerIds) &&
    existing.seed === input.seed
  ) {
    return unchanged(db, undefined);
  }
  const tournamentEntries = db.tournamentEntries.map((entry) =>
    entry.id === existing.id
      ? { ...entry, name: input.name.trim(), playerIds: [...input.playerIds], seed: input.seed, updatedAt: ctx.now }
      : entry,
  );
  return commit({ ...db, tournamentEntries }, undefined, [
    audit(ctx, "tournament.entry.update", "tournament-entry", existing.id, `Entry "${input.name.trim()}" updated.`),
  ]);
}

export function removeTournamentEntry(
  db: ClubDatabase,
  input: { entryId: ID },
  ctx: CommandContext,
): CommandResult {
  const existing = db.tournamentEntries.find((candidate) => candidate.id === input.entryId);
  if (!existing) return commandFailed([commandIssue("entryId", "Unknown tournament entry.")]);
  const tournament = db.tournaments.find((candidate) => candidate.id === existing.tournamentId);
  if (!tournament) return commandFailed([commandIssue("entryId", "The entry's tournament is missing.")]);
  if (tournament.rosterLockedAt !== null) {
    return commandFailed([commandIssue("entryId", "The roster is locked. Unlock it before changing entries.")]);
  }
  if (tournament.status !== "draft") {
    return commandFailed([commandIssue("entryId", "Entries can only be changed while the tournament is a draft.")]);
  }
  const referencedByPool = db.tournamentPools.some((pool) => pool.entryIds.includes(existing.id));
  const referencedByMatch = db.tournamentMatchReferences.some(
    (reference) =>
      (reference.slotA.type === "entrant" && reference.slotA.entryId === existing.id) ||
      (reference.slotB.type === "entrant" && reference.slotB.entryId === existing.id),
  );
  if (referencedByPool || referencedByMatch) {
    return commandFailed([
      commandIssue("entryId", "This entry is referenced by tournament pools or matches and cannot be removed."),
    ]);
  }

  const next: ClubDatabase = {
    ...db,
    tournamentEntries: db.tournamentEntries.filter((entry) => entry.id !== existing.id),
  };
  return commit(next, undefined, [
    audit(ctx, "tournament.entry.remove", "tournament-entry", existing.id, `Entry "${existing.name}" removed from "${tournament.name}".`),
  ]);
}

/**
 * Roster lock (PRD §10.2, §10.13). While locked, ordinary roster edits
 * (add/edit/remove/walk-in) are refused; operations that the PRD explicitly
 * permits on a locked roster (status, replacement, disqualification) remain
 * available through their audited workflows.
 */
export function setTournamentRosterLock(
  db: ClubDatabase,
  input: { tournamentId: ID; locked: boolean; reason?: string },
  ctx: CommandContext,
): CommandResult {
  const tournament = db.tournaments.find((candidate) => candidate.id === input.tournamentId);
  if (!tournament) return commandFailed([commandIssue("tournamentId", "Unknown tournament.")]);
  if (tournament.status === "completed" || tournament.status === "cancelled") {
    return commandFailed([commandIssue("tournamentId", "A closed tournament's roster lock cannot change.")]);
  }
  if (input.locked === (tournament.rosterLockedAt !== null)) return unchanged(db, undefined);
  const reason = input.reason?.trim() ?? "";
  const tournaments = db.tournaments.map((candidate) =>
    candidate.id === tournament.id
      ? { ...candidate, rosterLockedAt: input.locked ? ctx.now : null, updatedAt: ctx.now }
      : candidate,
  );
  return commit({ ...db, tournaments }, undefined, [
    audit(
      ctx,
      input.locked ? "tournament.roster.lock" : "tournament.roster.unlock",
      "tournament",
      tournament.id,
      `${input.locked ? "Roster locked" : "Roster unlocked"}${reason ? `: ${reason}` : "."}`,
    ),
  ]);
}

// ————— Round Robin fixture generation (M9.2) —————
export interface RoundRobinGenerationValue {
  rounds: number;
  matches: number;
  byes: number;
}

function orderedActiveEntries(db: ClubDatabase, tournament: Tournament): TournamentEntry[] {
  // Manual seeds order the circle; host-assigned only, never rating-based.
  return db.tournamentEntries
    .filter((entry) => entry.tournamentId === tournament.id && ACTIVE_ENTRY_STATUSES.includes(entry.status))
    .sort(
      (a, b) =>
        (a.seed ?? Number.MAX_SAFE_INTEGER) - (b.seed ?? Number.MAX_SAFE_INTEGER) ||
        a.name.localeCompare(b.name) ||
        a.id.localeCompare(b.id),
    );
}

function entrySide(db: ClubDatabase, entry: TournamentEntry): Match["sides"]["A"] {
  return {
    label: entry.name,
    players: entry.playerIds.map((playerId) => ({
      playerId,
      name: db.players.find((player) => player.id === playerId)?.fullName ?? playerId,
    })),
  };
}

/** A scheduled tournament match for one entry on each side. */
function buildTournamentMatch(
  db: ClubDatabase,
  tournament: Tournament,
  entryA: TournamentEntry,
  entryB: TournamentEntry,
  ctx: CommandContext,
): Match {
  return {
    id: ctx.createId(),
    category: "tournament",
    sessionId: null,
    eventId: null,
    tournamentId: tournament.id,
    format: tournament.format,
    sides: { A: entrySide(db, entryA), B: entrySide(db, entryB) },
    scoring: { ...tournament.scoringSnapshot },
    ratingParameters: { ...db.settings.ratingParameters },
    games: [],
    winner: null,
    courtId: null,
    scheduledOrder: null,
    scheduledStartAt: null,
    status: "scheduled",
    resultKind: "played",
    administrativeReason: null,
    administrativeActor: null,
    ratingEligibility: defaultRatingEligibility("tournament"),
    resultVersion: 0,
    locked: false,
    assignmentOrigin: "generated",
    overrideReason: null,
    reviewRequired: false,
    reviewReason: null,
    createdAt: ctx.now,
    startedAt: null,
    completedAt: null,
    updatedAt: ctx.now,
    notes: "",
    voidReason: null,
    voidedAt: null,
    hostLabel: null,
  };
}

function validateEntriesForGeneration(
  db: ClubDatabase,
  tournament: Tournament,
  entries: TournamentEntry[],
) {
  const issues = [];
  const expected = entryPlayerCount(tournament.entryMode);
  const seenPlayers = new Set<ID>();
  const seenSeeds = new Set<number>();
  for (const entry of entries) {
    if (entry.playerIds.length !== expected) {
      issues.push(commandIssue("entries", `Entry "${entry.name}" requires ${expected} player(s).`));
    }
    if (new Set(entry.playerIds).size !== entry.playerIds.length) {
      issues.push(commandIssue("entries", `Entry "${entry.name}" lists a player twice.`));
    }
    for (const playerId of entry.playerIds) {
      const player = db.players.find((candidate) => candidate.id === playerId);
      if (!player) {
        issues.push(commandIssue("entries", `Entry "${entry.name}" references an unknown player.`));
      } else if (player.status !== "active") {
        issues.push(commandIssue("entries", `Entry "${entry.name}" includes inactive player "${player.fullName}".`));
      }
      if (seenPlayers.has(playerId)) {
        issues.push(commandIssue("entries", `Player "${player?.fullName ?? playerId}" appears in more than one active entry.`));
      }
      seenPlayers.add(playerId);
    }
    if (entry.seed !== null) {
      if (!Number.isInteger(entry.seed) || entry.seed < 1) {
        issues.push(commandIssue("entries", `Entry "${entry.name}" has an invalid seed.`));
      } else if (seenSeeds.has(entry.seed)) {
        issues.push(commandIssue("entries", `Seed ${entry.seed} is assigned more than once.`));
      }
      seenSeeds.add(entry.seed);
    }
  }
  return issues;
}

function roundRobinSnapshot(
  db: ClubDatabase,
  tournament: Tournament,
  ctx: CommandContext,
): TournamentSnapshot {
  const tournamentMatches = db.matches.filter((match) => match.tournamentId === tournament.id);
  const matchIds = new Set(tournamentMatches.map((match) => match.id));
  return {
    id: ctx.createId(),
    tournamentId: tournament.id,
    timestamp: ctx.now,
    reason: "Round-robin fixtures regenerated",
    operation: "round-robin-regenerate",
    payload: {
      tournament,
      entries: db.tournamentEntries.filter((entry) => entry.tournamentId === tournament.id),
      pools: db.tournamentPools.filter((pool) => pool.tournamentId === tournament.id),
      matches: tournamentMatches,
      matchReferences: db.tournamentMatchReferences.filter((reference) => reference.tournamentId === tournament.id),
      resultVersions: db.matchResultVersions.filter((version) => matchIds.has(version.matchId)),
      standings: [],
      capturedAt: ctx.now,
    },
    schemaVersion: CLUB_SCHEMA_VERSION,
    pinned: false,
    knownGood: true,
  };
}

/** Full schema-versioned tournament state captured before a destructive operation. */
function tournamentStateSnapshot(
  db: ClubDatabase,
  tournament: Tournament,
  ctx: CommandContext,
  reason: string,
  operation: string,
): TournamentSnapshot {
  const tournamentMatches = db.matches.filter((match) => match.tournamentId === tournament.id);
  const matchIds = new Set(tournamentMatches.map((match) => match.id));
  return {
    id: ctx.createId(),
    tournamentId: tournament.id,
    timestamp: ctx.now,
    reason,
    operation,
    payload: {
      tournament,
      entries: db.tournamentEntries.filter((entry) => entry.tournamentId === tournament.id),
      pools: db.tournamentPools.filter((pool) => pool.tournamentId === tournament.id),
      matches: tournamentMatches,
      matchReferences: db.tournamentMatchReferences.filter((reference) => reference.tournamentId === tournament.id),
      resultVersions: db.matchResultVersions.filter((version) => matchIds.has(version.matchId)),
      standings: [],
      capturedAt: ctx.now,
    },
    schemaVersion: CLUB_SCHEMA_VERSION,
    pinned: false,
    knownGood: true,
  };
}


export function generateRoundRobin(
  db: ClubDatabase,
  input: { tournamentId: ID; replaceExisting?: boolean },
  ctx: CommandContext,
): CommandResult<RoundRobinGenerationValue> {
  const tournament = db.tournaments.find((candidate) => candidate.id === input.tournamentId);
  if (!tournament) return commandFailed([commandIssue("tournamentId", "Unknown tournament.")]);
  if (tournament.status !== "draft") {
    return commandFailed([commandIssue("tournamentId", "Fixtures can only be generated for a draft tournament.")]);
  }
  if (tournament.tournamentFormat !== "round-robin") {
    return commandFailed([
      commandIssue("tournamentId", "Only Round Robin generation is available; other formats await PRD §18 rules."),
    ]);
  }
  const scoring = tournament.scoringSnapshot;
  if (!scoring) {
    return commandFailed([
      commandIssue("scoring", "Configure the tournament scoring rules before generating fixtures (§18.3)."),
    ]);
  }
  const scoringIssues = validateTournamentScoring(scoring);
  if (scoringIssues.length > 0) return commandFailed(scoringIssues);

  const entries = orderedActiveEntries(db, tournament);
  if (entries.length < 2) {
    return commandFailed([commandIssue("entries", "At least two active entries are needed to generate fixtures.")]);
  }
  const entryIssues = validateEntriesForGeneration(db, tournament, entries);
  if (entryIssues.length > 0) return commandFailed(entryIssues);

  // Only round-robin fixtures are owned by this command; other tournament
  // matches/references (pools, brackets, manual records) must be preserved.
  const existingReferences = db.tournamentMatchReferences.filter(
    (reference) => reference.tournamentId === tournament.id && reference.stage === "round-robin",
  );
  const existingMatchIds = new Set(
    existingReferences.map((reference) => reference.matchId).filter((id): id is ID => id !== null),
  );
  const existingMatches = db.matches.filter((match) => existingMatchIds.has(match.id));
  const hasExisting = existingMatches.length > 0 || existingReferences.length > 0;
  if (hasExisting) {
    if (!input.replaceExisting) {
      return commandFailed([
        commandIssue("replaceExisting", "Fixtures already exist. Confirm replacement before regenerating."),
      ]);
    }
    const started = existingMatches.find((match) => match.status !== "scheduled");
    if (started) {
      return commandFailed([
        commandIssue("replaceExisting", "Existing fixtures have results or live matches; regeneration is blocked."),
      ]);
    }
  }

  const rounds = buildRoundRobinRounds(entries);
  const newMatches: Match[] = [];
  const newReferences: TournamentMatchReference[] = [];
  for (const round of rounds) {
    for (const [sideA, sideB] of round.matches) {
      const match = buildTournamentMatch(db, tournament, sideA, sideB, ctx);
      newMatches.push(match);
      newReferences.push({
        id: ctx.createId(),
        tournamentId: tournament.id,
        matchId: match.id,
        stage: "round-robin",
        round: round.round,
        poolId: null,
        slotA: { type: "entrant", entryId: sideA.id },
        slotB: { type: "entrant", entryId: sideB.id },
      });
    }
  }

  let base = db;
  if (hasExisting) {
    base = { ...db, tournamentSnapshots: [...db.tournamentSnapshots, roundRobinSnapshot(db, tournament, ctx)] };
  }
  const next: ClubDatabase = {
    ...base,
    matches: [...base.matches.filter((match) => !existingMatchIds.has(match.id)), ...newMatches],
    tournamentMatchReferences: [
      ...base.tournamentMatchReferences.filter(
        (reference) =>
          !(reference.tournamentId === tournament.id && reference.stage === "round-robin"),
      ),
      ...newReferences,
    ],
    tournaments: base.tournaments.map((candidate) =>
      candidate.id === tournament.id ? { ...candidate, updatedAt: ctx.now } : candidate,
    ),
  };
  const byes = rounds.filter((round) => round.bye !== null).length;
  return commit(
    next,
    { rounds: rounds.length, matches: newMatches.length, byes },
    [
      audit(
        ctx,
        "tournament.round-robin.generate",
        "tournament",
        tournament.id,
        `Round robin generated: ${rounds.length} round(s), ${newMatches.length} match(es)${hasExisting ? ", previous fixtures snapshotted" : ""}.`,
      ),
    ],
  );
}

// ————— Seeding and pools (Addendum §18.5, P-1–P-6) —————

interface ComputedSeeding {
  entries: TournamentEntry[];
  order: ID[];
  rawDraws: Tournament["seedingConfig"]["rawDraws"];
  drawSeed: number;
}

/**
 * Deterministic seeding facts: manual seeds first, then official rating,
 * eligible-match count and the recorded Mulberry32 draw. Names never matter.
 */
function computeSeeding(db: ClubDatabase, tournament: Tournament): ComputedSeeding {
  const entries = db.tournamentEntries.filter(
    (entry) => entry.tournamentId === tournament.id && ACTIVE_ENTRY_STATUSES.includes(entry.status),
  );
  const eligibleCounts = deriveDashboardOverview(db).ratingOverview.eligibleMatchCounts;
  const facts = entries.map((entry) => {
    const ratings = entry.playerIds.map(
      (playerId) => db.players.find((player) => player.id === playerId)?.rating ?? 0,
    );
    const rating = ratings.length > 0 ? ratings.reduce((sum, value) => sum + value, 0) / ratings.length : 0;
    const eligibleCount = entry.playerIds.reduce((sum, playerId) => sum + (eligibleCounts[playerId] ?? 0), 0);
    return { entryId: entry.id, manualSeed: entry.seed, rating, eligibleCount };
  });
  const drawSeed = tournament.seedingConfig.drawSeed ?? deterministicDrawSeed(tournament.id);
  const { order, rawDraws } = orderEntriesForSeeding(facts, drawSeed);
  return { entries, order, rawDraws, drawSeed };
}

export function seedTournament(
  db: ClubDatabase,
  input: { tournamentId: ID },
  ctx: CommandContext,
): CommandResult<ID[]> {
  const tournament = db.tournaments.find((candidate) => candidate.id === input.tournamentId);
  if (!tournament) return commandFailed([commandIssue("tournamentId", "Unknown tournament.")]);
  if (tournament.status !== "draft") {
    return commandFailed([commandIssue("tournamentId", "Seeding is configured before the tournament starts.")]);
  }
  const seeding = computeSeeding(db, tournament);
  if (seeding.entries.length === 0) {
    return commandFailed([commandIssue("entries", "Add at least one active entry before seeding.")]);
  }
  const entryIssues = validateEntriesForGeneration(db, tournament, seeding.entries);
  if (entryIssues.length > 0) return commandFailed(entryIssues);

  const tournaments = db.tournaments.map((candidate) =>
    candidate.id === tournament.id
      ? {
          ...candidate,
          seedingConfig: {
            ...candidate.seedingConfig,
            drawSeed: seeding.drawSeed,
            algorithm: SEEDING_ALGORITHM_VERSION,
            rawDraws: seeding.rawDraws,
            order: seeding.order,
            seededAt: ctx.now,
          },
          updatedAt: ctx.now,
        }
      : candidate,
  );
  return commit({ ...db, tournaments }, seeding.order, [
    audit(
      ctx,
      "tournament.seed",
      "tournament",
      tournament.id,
      `Seeding computed for "${tournament.name}" with draw seed ${seeding.drawSeed}: ${seeding.order.length} entr${seeding.order.length === 1 ? "y" : "ies"} ordered.`,
    ),
  ]);
}

export interface PoolPlayGenerationValue {
  pools: number;
  matches: number;
  byes: number;
}

/**
 * Creates balanced pools with snake placement and a Round Robin inside each.
 * Regeneration snapshots first and blocks when existing pool matches started.
 */
export function generatePoolPlay(
  db: ClubDatabase,
  input: { tournamentId: ID; replaceExisting?: boolean },
  ctx: CommandContext,
): CommandResult<PoolPlayGenerationValue> {
  const tournament = db.tournaments.find((candidate) => candidate.id === input.tournamentId);
  if (!tournament) return commandFailed([commandIssue("tournamentId", "Unknown tournament.")]);
  if (tournament.status !== "draft") {
    return commandFailed([commandIssue("tournamentId", "Pools can only be generated for a draft tournament.")]);
  }
  if (tournament.tournamentFormat !== "pool-play") {
    return commandFailed([commandIssue("tournamentId", "This tournament is not configured for pool play.")]);
  }
  const scoring = tournament.scoringSnapshot;
  const scoringIssues = validateTournamentScoring(scoring);
  if (scoringIssues.length > 0) return commandFailed(scoringIssues);

  const seeding = computeSeeding(db, tournament);
  if (seeding.entries.length < 2) {
    return commandFailed([commandIssue("entries", "At least two active entries are needed to build pools.")]);
  }
  const entryIssues = validateEntriesForGeneration(db, tournament, seeding.entries);
  if (entryIssues.length > 0) return commandFailed(entryIssues);

  const existingReferences = db.tournamentMatchReferences.filter(
    (reference) => reference.tournamentId === tournament.id && reference.stage === "pool",
  );
  const existingMatchIds = new Set(
    existingReferences.map((reference) => reference.matchId).filter((id): id is ID => id !== null),
  );
  const existingMatches = db.matches.filter((match) => existingMatchIds.has(match.id));
  const hasExisting = existingMatches.length > 0 || existingReferences.length > 0;
  if (hasExisting) {
    if (!input.replaceExisting) {
      return commandFailed([commandIssue("replaceExisting", "Pools already exist. Confirm replacement before regenerating.")]);
    }
    if (existingMatches.some((match) => match.status !== "scheduled")) {
      return commandFailed([
        commandIssue("replaceExisting", "Existing pool matches have results or live state; regeneration is blocked."),
      ]);
    }
  }

  const sizes = poolSizesFor(seeding.entries.length);
  const allocation = snakeAllocate(seeding.order, sizes);
  const entryById = new Map(seeding.entries.map((entry) => [entry.id, entry]));
  const pools: TournamentPool[] = allocation.map((entryIds, index) => ({
    id: ctx.createId(),
    tournamentId: tournament.id,
    name: `Pool ${index + 1}`,
    entryIds,
    sortOrder: index + 1,
  }));
  const poolIdByEntry = new Map<ID, ID>();
  for (const pool of pools) for (const entryId of pool.entryIds) poolIdByEntry.set(entryId, pool.id);

  const newMatches: Match[] = [];
  const newReferences: TournamentMatchReference[] = [];
  let byes = 0;
  for (const pool of pools) {
    const poolEntries = pool.entryIds.map((entryId) => entryById.get(entryId)!);
    const rounds = buildRoundRobinRounds(poolEntries);
    for (const round of rounds) {
      if (round.bye !== null) byes += 1;
      for (const [sideA, sideB] of round.matches) {
        const match = buildTournamentMatch(db, tournament, sideA, sideB, ctx);
        newMatches.push(match);
        newReferences.push({
          id: ctx.createId(),
          tournamentId: tournament.id,
          matchId: match.id,
          stage: "pool",
          round: round.round,
          poolId: pool.id,
          slotA: { type: "entrant", entryId: sideA.id },
          slotB: { type: "entrant", entryId: sideB.id },
        });
      }
    }
  }

  const tournamentEntries = db.tournamentEntries.map((entry) =>
    entry.tournamentId === tournament.id && poolIdByEntry.has(entry.id)
      ? { ...entry, poolId: poolIdByEntry.get(entry.id)!, updatedAt: ctx.now }
      : entry,
  );
  let base: ClubDatabase = db;
  if (hasExisting) {
    base = {
      ...db,
      tournamentSnapshots: [
        ...db.tournamentSnapshots,
        tournamentStateSnapshot(db, tournament, ctx, "Pool play regenerated", "pool-play-regenerate"),
      ],
    };
  }
  const tournaments = base.tournaments.map((candidate) =>
    candidate.id === tournament.id
      ? {
          ...candidate,
          seedingConfig: {
            ...candidate.seedingConfig,
            drawSeed: seeding.drawSeed,
            algorithm: SEEDING_ALGORITHM_VERSION,
            rawDraws: seeding.rawDraws,
            order: seeding.order,
            seededAt: ctx.now,
          },
          updatedAt: ctx.now,
        }
      : candidate,
  );
  const next: ClubDatabase = {
    ...base,
    tournaments,
    tournamentPools: [
      ...base.tournamentPools.filter((pool) => pool.tournamentId !== tournament.id),
      ...pools,
    ],
    tournamentEntries,
    matches: [...base.matches.filter((match) => !existingMatchIds.has(match.id)), ...newMatches],
    tournamentMatchReferences: [
      ...base.tournamentMatchReferences.filter(
        (reference) => !(reference.tournamentId === tournament.id && reference.stage === "pool"),
      ),
      ...newReferences,
    ],
  };
  return commit(next, { pools: pools.length, matches: newMatches.length, byes }, [
    audit(
      ctx,
      "tournament.pool-play.generate",
      "tournament",
      tournament.id,
      `Pool play generated: ${pools.length} pool(s), ${newMatches.length} match(es)${hasExisting ? ", previous pools snapshotted" : ""}.`,
    ),
  ]);
}

// ————— Pool qualification and championship stage (P-4, P-5) —————

export interface PoolQualificationValue {
  qualifiedEntryIds: ID[];
  advancingPerPool: number;
}

export type ChampionshipFormat = "single-elimination" | "round-robin" | "none";

/**
 * Persists the explicit qualification rules. There is no universal advancing
 * count (P-4), so the host must set it; changing the rules invalidates any
 * earlier derived qualification but never existing championship fixtures.
 */
export function configurePoolQualification(
  db: ClubDatabase,
  input: { tournamentId: ID; poolAdvancePerPool: number | null; championshipFormat: ChampionshipFormat },
  ctx: CommandContext,
): CommandResult {
  const tournament = db.tournaments.find((candidate) => candidate.id === input.tournamentId);
  if (!tournament) return commandFailed([commandIssue("tournamentId", "Unknown tournament.")]);
  if (tournament.status === "completed" || tournament.status === "cancelled") {
    return commandFailed([commandIssue("tournamentId", "A closed tournament's qualification rules cannot change.")]);
  }
  if (
    input.poolAdvancePerPool !== null &&
    (!Number.isInteger(input.poolAdvancePerPool) || input.poolAdvancePerPool < 1)
  ) {
    return commandFailed([
      commandIssue("poolAdvancePerPool", "Advancing entries per pool must be a whole number of at least 1, or empty."),
    ]);
  }
  const current = tournament.qualificationRules;
  const changed =
    (current.poolAdvancePerPool ?? null) !== input.poolAdvancePerPool ||
    (current.championshipFormat ?? "none") !== input.championshipFormat;
  if (!changed) return unchanged(db, undefined);
  const championshipExists = db.tournamentMatchReferences.some(
    (reference) => reference.tournamentId === tournament.id && reference.stage === "championship",
  );
  if (championshipExists) {
    return commandFailed([
      commandIssue("tournamentId", "The championship stage already exists; its qualification rules are locked."),
    ]);
  }
  const tournaments = db.tournaments.map((candidate) =>
    candidate.id === tournament.id
      ? {
          ...candidate,
          qualificationRules: {
            ...candidate.qualificationRules,
            poolAdvancePerPool: input.poolAdvancePerPool,
            championshipFormat: input.championshipFormat,
            qualifiedEntryIds: [],
            poolTieResolutions: [],
          },
          updatedAt: ctx.now,
        }
      : candidate,
  );
  return commit({ ...db, tournaments }, undefined, [
    audit(
      ctx,
      "tournament.qualification.configure",
      "tournament",
      tournament.id,
      `Pool qualification configured: ${input.poolAdvancePerPool ?? "not set"} advancing per pool; championship format ${input.championshipFormat}. Earlier qualification and tie resolutions were invalidated.`,
    ),
  ]);
}

/**
 * Records the host's explicit choice for a pool whose final advancing place is
 * tied. The rules forbid auto-qualifying a tied team and forbid an invented
 * sporting tiebreak, so the choice is stored with its reason and actor.
 */
export function resolvePoolTie(
  db: ClubDatabase,
  input: {
    tournamentId: ID;
    poolId: ID;
    advancingEntryIds: ID[];
    reason: string;
    actor?: string | null;
  },
  ctx: CommandContext,
): CommandResult {
  const tournament = db.tournaments.find((candidate) => candidate.id === input.tournamentId);
  if (!tournament) return commandFailed([commandIssue("tournamentId", "Unknown tournament.")]);
  const pool = db.tournamentPools.find(
    (candidate) => candidate.id === input.poolId && candidate.tournamentId === tournament.id,
  );
  if (!pool) return commandFailed([commandIssue("poolId", "Unknown pool in this tournament.")]);
  const advance = tournament.qualificationRules.poolAdvancePerPool;
  if (advance === null || advance === undefined || !Number.isInteger(advance) || advance < 1) {
    return commandFailed([commandIssue("poolAdvancePerPool", "Configure how many entries advance from each pool first (P-4).")]);
  }
  const reason = input.reason.trim();
  if (!reason) return commandFailed([commandIssue("reason", "A reason is required for the tie resolution.")]);
  if (input.advancingEntryIds.length !== advance) {
    return commandFailed([commandIssue("advancingEntryIds", `Select exactly ${advance} advancing entr${advance === 1 ? "y" : "ies"}.`)]);
  }
  if (new Set(input.advancingEntryIds).size !== input.advancingEntryIds.length) {
    return commandFailed([commandIssue("advancingEntryIds", "An entry can only be selected once.")]);
  }
  const groups = derivePoolStandings(db, tournament.id);
  const group = groups?.find((candidate) => candidate.poolId === pool.id);
  if (!group) return commandFailed([commandIssue("poolId", "Pool standings are not available.")]);
  const boundary = group.rows[Math.min(advance, group.rows.length) - 1];
  const boundaryPosition = boundary?.position ?? 0;
  const eligible = new Set(
    group.rows.filter((row) => (row.position ?? Number.POSITIVE_INFINITY) <= boundaryPosition).map((row) => row.entryId),
  );
  for (const entryId of input.advancingEntryIds) {
    if (!pool.entryIds.includes(entryId)) {
      return commandFailed([commandIssue("advancingEntryIds", "A selected entry is not in this pool.")]);
    }
    if (!eligible.has(entryId)) {
      return commandFailed([
        commandIssue("advancingEntryIds", "A selected entry is ranked below the tie boundary; only tied-or-better entries can be chosen."),
      ]);
    }
  }
  const resolution = {
    poolId: pool.id,
    advancingEntryIds: [...input.advancingEntryIds],
    reason,
    actor: input.actor?.trim() || null,
    timestamp: ctx.now,
  };
  const tournaments = db.tournaments.map((candidate) =>
    candidate.id === tournament.id
      ? {
          ...candidate,
          qualificationRules: {
            ...candidate.qualificationRules,
            poolTieResolutions: [
              ...(candidate.qualificationRules.poolTieResolutions ?? []).filter((entry) => entry.poolId !== pool.id),
              resolution,
            ],
            qualifiedEntryIds: [],
          },
          updatedAt: ctx.now,
        }
      : candidate,
  );
  return commit({ ...db, tournaments }, undefined, [
    audit(
      ctx,
      "tournament.pool.tie-resolve",
      "tournament-pool",
      pool.id,
      `Host resolved the ${pool.name} tie: ${input.advancingEntryIds.join(", ")} advance (${reason}). Requalification is required.`,
    ),
  ]);
}

/**
 * Derives the advancing entries from completed pool standings and persists
 * them. Requires a resolved pool field with no unresolved tie at a boundary
 * (P-4, P-5). Never auto-qualifies a tied team.
 */
export function qualifyPoolEntries(
  db: ClubDatabase,
  input: { tournamentId: ID },
  ctx: CommandContext,
): CommandResult<PoolQualificationValue> {
  const tournament = db.tournaments.find((candidate) => candidate.id === input.tournamentId);
  if (!tournament) return commandFailed([commandIssue("tournamentId", "Unknown tournament.")]);
  if (tournament.tournamentFormat !== "pool-play") {
    return commandFailed([commandIssue("tournamentId", "Pool qualification applies to a pool-play tournament.")]);
  }
  const advance = tournament.qualificationRules.poolAdvancePerPool;
  if (advance === null || advance === undefined || !Number.isInteger(advance) || advance < 1) {
    return commandFailed([commandIssue("poolAdvancePerPool", "Configure how many entries advance from each pool first (P-4).")]);
  }
  const groups = derivePoolStandings(db, tournament.id);
  if (!groups || groups.length === 0) {
    return commandFailed([commandIssue("tournamentId", "Generate pools before qualifying entries.")]);
  }
  const issues = [];
  const qualifiedEntryIds: ID[] = [];
  for (const group of groups) {
    if (!group.resolved) {
      issues.push(
        commandIssue(
          "pool",
          `${group.poolName}: every pool match must be completed or void before qualification (${group.scheduledMatches} scheduled, ${group.inProgressMatches} in progress).`,
        ),
      );
      continue;
    }
    if (group.completedMatches === 0) {
      issues.push(commandIssue("pool", `${group.poolName}: no completed matches, so no standings exist.`));
      continue;
    }
    if (group.rows.length < advance) {
      issues.push(commandIssue("pool", `${group.poolName}: only ${group.rows.length} entr${group.rows.length === 1 ? "y" : "ies"} for ${advance} advancing place(s).`));
      continue;
    }
    const boundary = group.rows[advance - 1];
    const next = group.rows[advance] ?? null;
    const tieBlocked = boundary.tied || (next !== null && next.position === boundary.position);
    if (tieBlocked) {
      const resolution = (tournament.qualificationRules.poolTieResolutions ?? []).find(
        (entry) => entry.poolId === group.poolId,
      );
      const boundaryPosition = boundary.position ?? 0;
      const eligible = new Set(
        group.rows
          .filter((row) => (row.position ?? Number.POSITIVE_INFINITY) <= boundaryPosition)
          .map((row) => row.entryId),
      );
      const validResolution =
        resolution !== undefined &&
        resolution.advancingEntryIds.length === advance &&
        new Set(resolution.advancingEntryIds).size === resolution.advancingEntryIds.length &&
        resolution.advancingEntryIds.every((entryId) => eligible.has(entryId));
      if (!validResolution) {
        const tiedNames = group.rows
          .filter((row) => row.position === boundary.position)
          .map((row) => row.entryName);
        issues.push(
          commandIssue(
            "pool",
            `${group.poolName}: unresolved tie for the final advancing place (${tiedNames.join(", ")}). The host must resolve it explicitly; no tiebreak is invented.`,
          ),
        );
        continue;
      }
      qualifiedEntryIds.push(...resolution.advancingEntryIds);
      continue;
    }
    qualifiedEntryIds.push(...group.rows.slice(0, advance).map((row) => row.entryId));
  }
  if (issues.length > 0) return commandFailed(issues);
  const current = tournament.qualificationRules.qualifiedEntryIds ?? [];
  if (current.length === qualifiedEntryIds.length && current.every((entryId, index) => entryId === qualifiedEntryIds[index])) {
    return unchanged(db, { qualifiedEntryIds, advancingPerPool: advance });
  }
  const tournaments = db.tournaments.map((candidate) =>
    candidate.id === tournament.id
      ? {
          ...candidate,
          qualificationRules: { ...candidate.qualificationRules, qualifiedEntryIds: [...qualifiedEntryIds] },
          updatedAt: ctx.now,
        }
      : candidate,
  );
  return commit({ ...db, tournaments }, { qualifiedEntryIds, advancingPerPool: advance }, [
    audit(
      ctx,
      "tournament.pool.qualify",
      "tournament",
      tournament.id,
      `${qualifiedEntryIds.length} entr${qualifiedEntryIds.length === 1 ? "y" : "ies"} qualified from ${groups.length} pool(s) (${advance} per pool). Tie resolutions were applied where recorded.`,
    ),
  ]);
}

export interface ChampionshipGenerationValue {
  format: Exclude<ChampionshipFormat, "none">;
  entries: number;
  matches: number;
}

/**
 * Generates the post-pool championship stage from the persisted qualified
 * entries. Single elimination uses the canonical bracket blueprint (materialized
 * through the normal progression pass); round robin creates every fixture.
 */
export function generateChampionshipStage(
  db: ClubDatabase,
  input: { tournamentId: ID; replaceExisting?: boolean },
  ctx: CommandContext,
): CommandResult<ChampionshipGenerationValue> {
  const tournament = db.tournaments.find((candidate) => candidate.id === input.tournamentId);
  if (!tournament) return commandFailed([commandIssue("tournamentId", "Unknown tournament.")]);
  if (tournament.status === "completed" || tournament.status === "cancelled") {
    return commandFailed([commandIssue("tournamentId", "A closed tournament cannot generate a championship stage.")]);
  }
  if (tournament.tournamentFormat !== "pool-play") {
    return commandFailed([
      commandIssue("tournamentId", "Championship-from-pools applies only to a pool-play tournament."),
    ]);
  }
  const qualified = tournament.qualificationRules.qualifiedEntryIds ?? [];
  if (qualified.length < 2) {
    return commandFailed([commandIssue("qualifiedEntryIds", "Qualify the pool entries before generating the championship stage (P-4).")]);
  }
  const format = tournament.qualificationRules.championshipFormat;
  if (!format || format === "none") {
    return commandFailed([commandIssue("championshipFormat", "Choose a championship format first.")]);
  }
  const entryById = new Map(db.tournamentEntries.map((entry) => [entry.id, entry]));
  for (const entryId of qualified) {
    const entry = entryById.get(entryId);
    if (!entry || entry.tournamentId !== tournament.id) {
      return commandFailed([commandIssue("qualifiedEntryIds", `Qualified entry "${entryId}" no longer exists.` )]);
    }
    if (!ACTIVE_ENTRY_STATUSES.includes(entry.status)) {
      return commandFailed([commandIssue("qualifiedEntryIds", `Qualified entry "${entry.name}" is no longer active.`)]);
    }
  }
  if (new Set(qualified).size !== qualified.length) {
    return commandFailed([commandIssue("qualifiedEntryIds", "A qualified entry is listed more than once.")]);
  }

  const existingReferences = db.tournamentMatchReferences.filter(
    (reference) => reference.tournamentId === tournament.id && reference.stage === "championship",
  );
  const existingMatchIds = new Set(
    existingReferences.map((reference) => reference.matchId).filter((id): id is ID => id !== null),
  );
  const existingMatches = db.matches.filter((match) => existingMatchIds.has(match.id));
  if (existingReferences.length > 0) {
    if (!input.replaceExisting) {
      return commandFailed([
        commandIssue("replaceExisting", "A championship stage already exists. Confirm replacement before regenerating."),
      ]);
    }
    if (existingMatches.some((match) => match.status !== "scheduled")) {
      return commandFailed([
        commandIssue("replaceExisting", "Existing championship matches have results or live state; regeneration is blocked."),
      ]);
    }
  }

  let base: ClubDatabase = {
    ...db,
    matches: db.matches.filter((match) => !existingMatchIds.has(match.id)),
    tournamentMatchReferences: db.tournamentMatchReferences.filter(
      (reference) => !(reference.tournamentId === tournament.id && reference.stage === "championship"),
    ),
  };
  if (existingReferences.length > 0) {
    base = {
      ...base,
      tournamentSnapshots: [
        ...base.tournamentSnapshots,
        tournamentStateSnapshot(db, tournament, ctx, "Championship stage regenerated", "championship-regenerate"),
      ],
    };
  }

  const seedingOrder =
    tournament.seedingConfig.order && tournament.seedingConfig.order.length >= 2
      ? tournament.seedingConfig.order
      : qualified;
  const tournamentForAdvance: Tournament = {
    ...tournament,
    seedingConfig: { ...tournament.seedingConfig, order: seedingOrder },
  };
  let next = base;
  let created = 0;
  if (format === "single-elimination") {
    const advanced = advanceTournamentBracket({
      tournament: tournamentForAdvance,
      entries: db.tournamentEntries.filter((entry) => entry.tournamentId === tournament.id),
      matches: base.matches,
      references: base.tournamentMatchReferences,
      players: base.players,
      settings: base.settings,
      now: ctx.now,
      createId: ctx.createId,
    });
    next = { ...base, matches: advanced.matches, tournamentMatchReferences: advanced.references };
    created = advanced.references.filter(
      (reference) => reference.stage === "championship" && reference.matchId !== null,
    ).length;
  } else {
    const entries = qualified.map((entryId) => entryById.get(entryId)!);
    const rounds = buildRoundRobinRounds(entries);
    const newMatches: Match[] = [];
    const newReferences: TournamentMatchReference[] = [];
    for (const round of rounds) {
      for (const [sideA, sideB] of round.matches) {
        const match = buildTournamentMatch(db, tournament, sideA, sideB, ctx);
        newMatches.push(match);
        newReferences.push({
          id: ctx.createId(),
          tournamentId: tournament.id,
          matchId: match.id,
          stage: "championship",
          round: round.round,
          poolId: null,
          position: newReferences.length,
          slotA: { type: "entrant", entryId: sideA.id },
          slotB: { type: "entrant", entryId: sideB.id },
          bracketLabel: `Championship round ${round.round}`,
          byeEntryId: null,
          sideEntryIds: { A: sideA.id, B: sideB.id },
        });
      }
    }
    next = {
      ...base,
      matches: [...base.matches, ...newMatches],
      tournamentMatchReferences: [...base.tournamentMatchReferences, ...newReferences],
    };
    created = newMatches.length;
  }

  if ((tournament.seedingConfig.order?.length ?? 0) < 2) {
    next = {
      ...next,
      tournaments: next.tournaments.map((candidate) =>
        candidate.id === tournament.id ? tournamentForAdvance : candidate,
      ),
    };
  }
  return commit(next, { format, entries: qualified.length, matches: created }, [
    audit(
      ctx,
      "tournament.championship.generate",
      "tournament",
      tournament.id,
      `Championship stage (${format}) generated from ${qualified.length} qualified entr${qualified.length === 1 ? "y" : "ies"}: ${created} match(es)${
        existingReferences.length > 0 ? ", previous stage snapshotted" : ""
      }.`,
    ),
  ]);
}

// ————— Elimination bracket generation (P-6, DE-1, C-1) —————

export interface EliminationGenerationValue {
  rounds: number;
  matches: number;
  byes: number;
}

type EliminationKind = "single-elimination" | "double-elimination";

const ELIMINATION_OWNED_STAGES: Record<EliminationKind, TournamentStage[]> = {
  "single-elimination": ["winners"],
  "double-elimination": ["winners", "losers", "final", "grand-final-reset"],
};

/**
 * Generates an elimination bracket from the persisted seeding order. Highest
 * seeds receive byes through the canonical slot order; a bye is an explicit
 * record, never a played match. Regeneration snapshots first and is blocked
 * once any owned match has a result or live state.
 */
function generateEliminationBracket(
  db: ClubDatabase,
  input: { tournamentId: ID; replaceExisting?: boolean },
  ctx: CommandContext,
  kind: EliminationKind,
): CommandResult<EliminationGenerationValue> {
  const tournament = db.tournaments.find((candidate) => candidate.id === input.tournamentId);
  if (!tournament) return commandFailed([commandIssue("tournamentId", "Unknown tournament.")]);
  if (tournament.status !== "draft") {
    return commandFailed([commandIssue("tournamentId", "A bracket can only be generated for a draft tournament.")]);
  }
  if (tournament.tournamentFormat !== kind) {
    return commandFailed([commandIssue("tournamentId", `This tournament is not configured for ${kind.replace("-", " ")}.`)]);
  }
  const scoringIssues = validateTournamentScoring(tournament.scoringSnapshot);
  if (scoringIssues.length > 0) return commandFailed(scoringIssues);

  const seeding = computeSeeding(db, tournament);
  if (seeding.entries.length < 2) {
    return commandFailed([commandIssue("entries", "At least two active entries are needed to build a bracket.")]);
  }
  const entryIssues = validateEntriesForGeneration(db, tournament, seeding.entries);
  if (entryIssues.length > 0) return commandFailed(entryIssues);

  const ownedStages = ELIMINATION_OWNED_STAGES[kind];
  const existingReferences = db.tournamentMatchReferences.filter(
    (reference) => reference.tournamentId === tournament.id && ownedStages.includes(reference.stage),
  );
  const existingMatchIds = new Set(
    existingReferences.map((reference) => reference.matchId).filter((id): id is ID => id !== null),
  );
  const existingMatches = db.matches.filter((match) => existingMatchIds.has(match.id));
  const hasExisting = existingReferences.length > 0;
  if (hasExisting) {
    if (!input.replaceExisting) {
      return commandFailed([commandIssue("replaceExisting", "A bracket already exists. Confirm replacement before regenerating.")]);
    }
    if (existingMatches.some((match) => match.status !== "scheduled")) {
      return commandFailed([
        commandIssue("replaceExisting", "Existing bracket matches have results or live state; regeneration is blocked."),
      ]);
    }
  }

  const tournamentWithSeeding: Tournament = {
    ...tournament,
    seedingConfig: {
      ...tournament.seedingConfig,
      drawSeed: seeding.drawSeed,
      algorithm: SEEDING_ALGORITHM_VERSION,
      rawDraws: seeding.rawDraws,
      order: seeding.order,
      seededAt: ctx.now,
    },
    updatedAt: ctx.now,
  };
  let base: ClubDatabase = {
    ...db,
    tournaments: db.tournaments.map((candidate) =>
      candidate.id === tournament.id ? tournamentWithSeeding : candidate,
    ),
    tournamentMatchReferences: db.tournamentMatchReferences.filter(
      (reference) => !(reference.tournamentId === tournament.id && ownedStages.includes(reference.stage)),
    ),
    matches: db.matches.filter((match) => !existingMatchIds.has(match.id)),
  };
  if (hasExisting) {
    base = {
      ...base,
      tournamentSnapshots: [
        ...base.tournamentSnapshots,
        tournamentStateSnapshot(
          db,
          tournament,
          ctx,
          `${kind === "single-elimination" ? "Single" : "Double"}-elimination bracket regenerated`,
          `${kind}-regenerate`,
        ),
      ],
    };
  }
  const advanced = advanceTournamentBracket({
    tournament: tournamentWithSeeding,
    entries: seeding.entries,
    matches: base.matches,
    references: base.tournamentMatchReferences,
    players: base.players,
    settings: base.settings,
    now: ctx.now,
    createId: ctx.createId,
  });
  const next: ClubDatabase = {
    ...base,
    matches: advanced.matches,
    tournamentMatchReferences: advanced.references,
  };
  const rounds = seeding.entries.length < 2 ? 0 : Math.ceil(Math.log2(seeding.entries.length));
  return commit(next, { rounds, matches: advanced.createdMatchIds.length, byes: advanced.createdByeCount }, [
    audit(
      ctx,
      `tournament.${kind}.generate`,
      "tournament",
      tournament.id,
      `${kind === "single-elimination" ? "Single" : "Double"}-elimination bracket generated: ${rounds} winners round(s), ${advanced.createdMatchIds.length} match(es), ${advanced.createdByeCount} bye(s)${
        hasExisting ? ", previous bracket snapshotted" : ""
      }.`,
    ),
  ]);
}

export function generateSingleElimination(
  db: ClubDatabase,
  input: { tournamentId: ID; replaceExisting?: boolean },
  ctx: CommandContext,
): CommandResult<EliminationGenerationValue> {
  return generateEliminationBracket(db, input, ctx, "single-elimination");
}

export function generateDoubleElimination(
  db: ClubDatabase,
  input: { tournamentId: ID; replaceExisting?: boolean },
  ctx: CommandContext,
): CommandResult<EliminationGenerationValue> {
  return generateEliminationBracket(db, input, ctx, "double-elimination");
}

// ————— Swiss round generation (SW-1–SW-3) —————

export interface SwissRoundGenerationValue {
  round: number;
  matches: number;
  byeEntryId: ID | null;
  roundsConfigured: number;
}

/**
 * Generates the next Swiss round from the current standings. The previous
 * round must be fully completed; pairings avoid repeat opponents first, then
 * pair similar ranks, and an odd field receives an explicit bye worth one
 * tournament point (never a played match).
 */
export function generateSwissRound(
  db: ClubDatabase,
  input: { tournamentId: ID },
  ctx: CommandContext,
): CommandResult<SwissRoundGenerationValue> {
  const tournament = db.tournaments.find((candidate) => candidate.id === input.tournamentId);
  if (!tournament) return commandFailed([commandIssue("tournamentId", "Unknown tournament.")]);
  if (tournament.tournamentFormat !== "swiss") {
    return commandFailed([commandIssue("tournamentId", "This tournament is not configured for Swiss.")]);
  }
  if (tournament.status === "completed" || tournament.status === "cancelled") {
    return commandFailed([commandIssue("tournamentId", "A closed tournament cannot generate rounds.")]);
  }
  const scoringIssues = validateTournamentScoring(tournament.scoringSnapshot);
  if (scoringIssues.length > 0) return commandFailed(scoringIssues);

  const entries = db.tournamentEntries
    .filter((entry) => entry.tournamentId === tournament.id && ACTIVE_ENTRY_STATUSES.includes(entry.status))
    .sort(
      (a, b) =>
        (a.seed ?? Number.MAX_SAFE_INTEGER) - (b.seed ?? Number.MAX_SAFE_INTEGER) ||
        a.name.localeCompare(b.name) ||
        a.id.localeCompare(b.id),
    );
  if (entries.length < 2) {
    return commandFailed([commandIssue("entries", "At least two active entries are needed for Swiss rounds.")]);
  }
  const entryIssues = validateEntriesForGeneration(db, tournament, entries);
  if (entryIssues.length > 0) return commandFailed(entryIssues);

  const existing = db.tournamentMatchReferences.filter(
    (reference) => reference.tournamentId === tournament.id && reference.stage === "swiss",
  );
  const currentRound = existing.reduce((maximum, reference) => Math.max(maximum, reference.round), 0);
  const roundsConfigured = tournament.qualificationRules.swissRounds ?? swissDefaultRounds(entries.length);
  if (currentRound > 0) {
    for (const reference of existing.filter((candidate) => candidate.round === currentRound)) {
      if (reference.matchId === null) continue;
      const match = db.matches.find((candidate) => candidate.id === reference.matchId);
      if (!match || match.status !== "completed") {
        return commandFailed([
          commandIssue("tournamentId", "Complete every match in the current Swiss round before generating the next round."),
        ]);
      }
    }
    if (currentRound >= roundsConfigured) {
      return commandFailed([commandIssue("tournamentId", "All configured Swiss rounds have already been generated.")]);
    }
  }
  const nextRound = currentRound + 1;
  const seeding = computeSeeding(db, tournament);
  const seedByEntry = new Map(seeding.order.map((entryId, index) => [entryId, index + 1]));
  const standings = deriveSwissStandings(entries, existing, db.matches, seedByEntry);
  const activeIds = new Set(entries.map((entry) => entry.id));
  const ranked =
    nextRound === 1
      ? seeding.order.filter((entryId) => activeIds.has(entryId))
      : standings.ordered.filter((entryId) => activeIds.has(entryId));
  const priorOpponents = new Map(standings.rows.map((row) => [row.entryId, row.opponents]));
  const byeCounts = new Map(standings.rows.map((row) => [row.entryId, row.byeCount]));
  const { pairs, bye } = swissPairings(ranked, priorOpponents, byeCounts);
  if (pairs.length === 0 && bye === null) {
    return commandFailed([commandIssue("entries", "There are not enough available participants to pair a round.")]);
  }
  const entryById = new Map(entries.map((entry) => [entry.id, entry]));
  const newMatches: Match[] = [];
  const newReferences: TournamentMatchReference[] = [];
  pairs.forEach(([entryA, entryB], index) => {
    const match = buildTournamentMatch(db, tournament, entryById.get(entryA)!, entryById.get(entryB)!, ctx);
    newMatches.push(match);
    newReferences.push({
      id: ctx.createId(),
      tournamentId: tournament.id,
      matchId: match.id,
      stage: "swiss",
      round: nextRound,
      poolId: null,
      position: index,
      slotA: { type: "entrant", entryId: entryA },
      slotB: { type: "entrant", entryId: entryB },
      bracketLabel: `Swiss round ${nextRound}`,
      sideEntryIds: { A: entryA, B: entryB },
    });
  });
  if (bye !== null) {
    newReferences.push({
      id: ctx.createId(),
      tournamentId: tournament.id,
      matchId: null,
      stage: "swiss",
      round: nextRound,
      poolId: null,
      position: pairs.length,
      slotA: { type: "entrant", entryId: bye },
      slotB: { type: "empty" },
      bracketLabel: `Swiss round ${nextRound} bye`,
      byeEntryId: bye,
    });
  }
  const tournaments = db.tournaments.map((candidate) =>
    candidate.id === tournament.id
      ? {
          ...candidate,
          qualificationRules: { ...candidate.qualificationRules, swissRounds: roundsConfigured },
          updatedAt: ctx.now,
        }
      : candidate,
  );
  const next: ClubDatabase = {
    ...db,
    tournaments,
    matches: [...db.matches, ...newMatches],
    tournamentMatchReferences: [...db.tournamentMatchReferences, ...newReferences],
  };
  return commit(
    next,
    { round: nextRound, matches: newMatches.length, byeEntryId: bye, roundsConfigured },
    [
      audit(
        ctx,
        "tournament.swiss.generate",
        "tournament",
        tournament.id,
        `Swiss round ${nextRound} generated: ${newMatches.length} match(es)${bye !== null ? ", one bye" : ""}.`,
      ),
    ],
  );
}

// ————— Consolation (C-1) —————

export interface ConsolationGenerationValue {
  entries: number;
  matches: number;
  byes: number;
}

function entryLossesInTournament(db: ClubDatabase, tournamentId: ID, entryId: ID): number {
  let losses = 0;
  for (const reference of db.tournamentMatchReferences) {
    if (reference.tournamentId !== tournamentId || reference.matchId === null) continue;
    const match = db.matches.find((candidate) => candidate.id === reference.matchId);
    if (!match || match.status !== "completed" || match.winner === null) continue;
    const loserSide = match.winner === "A" ? "B" : "A";
    if (reference.sideEntryIds?.[loserSide] === entryId) losses += 1;
  }
  return losses;
}

/**
 * Builds the optional consolation path from host-selected championship-eliminated
 * entrants. Eligibility and entry stage are persisted before play; consolation
 * results never affect the championship path.
 */
export function generateConsolation(
  db: ClubDatabase,
  input: { tournamentId: ID; entryIds?: ID[]; entryStage?: TournamentStage; replaceExisting?: boolean },
  ctx: CommandContext,
): CommandResult<ConsolationGenerationValue> {
  const tournament = db.tournaments.find((candidate) => candidate.id === input.tournamentId);
  if (!tournament) return commandFailed([commandIssue("tournamentId", "Unknown tournament.")]);
  if (tournament.status === "completed" || tournament.status === "cancelled") {
    return commandFailed([commandIssue("tournamentId", "A closed tournament cannot create a consolation path.")]);
  }
  const scoringIssues = validateTournamentScoring(tournament.scoringSnapshot);
  if (scoringIssues.length > 0) return commandFailed(scoringIssues);

  const selected = input.entryIds ?? tournament.qualificationRules.consolationEntryIds ?? [];
  if (selected.length < 2) {
    return commandFailed([commandIssue("entryIds", "Select at least two entries for consolation.")]);
  }
  if (new Set(selected).size !== selected.length) {
    return commandFailed([commandIssue("entryIds", "An entry can only enter consolation once.")]);
  }
  const entryById = new Map(db.tournamentEntries.map((entry) => [entry.id, entry]));
  const qualified = tournament.qualificationRules.qualifiedEntryIds ?? null;
  const championshipStages: TournamentStage[] = ["pool", "championship", "winners", "losers", "final", "grand-final-reset"];
  const hasChampionship = db.tournamentMatchReferences.some(
    (reference) => reference.tournamentId === tournament.id && championshipStages.includes(reference.stage),
  );
  const entryStage =
    input.entryStage ??
    tournament.qualificationRules.consolationEntryStage ??
    (tournament.tournamentFormat === "consolation" ? "consolation" : null);
  if (entryStage === null) {
    return commandFailed([commandIssue("entryStage", "Choose the championship stage at which consolation entries are eligible.")]);
  }
  for (const entryId of selected) {
    const entry = entryById.get(entryId);
    if (!entry || entry.tournamentId !== tournament.id) {
      return commandFailed([commandIssue("entryIds", `Unknown entry "${entryId}" in this tournament.`)]);
    }
    if (!ACTIVE_ENTRY_STATUSES.includes(entry.status)) {
      return commandFailed([commandIssue("entryIds", `Entry "${entry.name}" is not active.`)]);
    }
    if (qualified !== null) {
      if (qualified.includes(entryId)) {
        return commandFailed([commandIssue("entryIds", `Entry "${entry.name}" has not been eliminated from the championship path.`)]);
      }
    } else if (hasChampionship) {
      const requiredLosses = tournament.tournamentFormat === "double-elimination" ? 2 : 1;
      if (entryLossesInTournament(db, tournament.id, entryId) < requiredLosses) {
        return commandFailed([commandIssue("entryIds", `Entry "${entry.name}" has not been eliminated from the championship path.`)]);
      }
    } else if (tournament.tournamentFormat !== "consolation") {
      return commandFailed([
        commandIssue("entryIds", "Generate the championship stage first so consolation eligibility can be verified."),
      ]);
    }
  }

  const seeding = computeSeeding(db, tournament);
  const ordered = [
    ...seeding.order.filter((entryId) => selected.includes(entryId)),
    ...selected.filter((entryId) => !seeding.order.includes(entryId)),
  ];
  const existingReferences = db.tournamentMatchReferences.filter(
    (reference) => reference.tournamentId === tournament.id && reference.stage === "consolation",
  );
  const existingMatchIds = new Set(
    existingReferences.map((reference) => reference.matchId).filter((id): id is ID => id !== null),
  );
  const existingMatches = db.matches.filter((match) => existingMatchIds.has(match.id));
  const hasExisting = existingReferences.length > 0;
  if (hasExisting) {
    if (!input.replaceExisting) {
      return commandFailed([commandIssue("replaceExisting", "A consolation path already exists. Confirm replacement.")]);
    }
    if (existingMatches.some((match) => match.status !== "scheduled")) {
      return commandFailed([
        commandIssue("replaceExisting", "Existing consolation matches have results or live state; regeneration is blocked."),
      ]);
    }
  }

  const tournaments = db.tournaments.map((candidate) =>
    candidate.id === tournament.id
      ? {
          ...candidate,
          qualificationRules: {
            ...candidate.qualificationRules,
            consolationEnabled: true,
            consolationEntryIds: ordered,
            consolationEntryStage: entryStage,
          },
          updatedAt: ctx.now,
        }
      : candidate,
  );
  const tournamentWithRules = tournaments.find((candidate) => candidate.id === tournament.id)!;
  let base: ClubDatabase = {
    ...db,
    tournaments,
    tournamentMatchReferences: db.tournamentMatchReferences.filter(
      (reference) => !(reference.tournamentId === tournament.id && reference.stage === "consolation"),
    ),
    matches: db.matches.filter((match) => !existingMatchIds.has(match.id)),
  };
  if (hasExisting) {
    base = {
      ...base,
      tournamentSnapshots: [
        ...base.tournamentSnapshots,
        tournamentStateSnapshot(db, tournament, ctx, "Consolation path regenerated", "consolation-regenerate"),
      ],
    };
  }
  const advanced = advanceTournamentBracket({
    tournament: tournamentWithRules,
    entries: db.tournamentEntries.filter((entry) => entry.tournamentId === tournament.id),
    matches: base.matches,
    references: base.tournamentMatchReferences,
    players: base.players,
    settings: base.settings,
    now: ctx.now,
    createId: ctx.createId,
  });
  const next: ClubDatabase = {
    ...base,
    matches: advanced.matches,
    tournamentMatchReferences: advanced.references,
  };
  return commit(
    next,
    { entries: ordered.length, matches: advanced.createdMatchIds.length, byes: advanced.createdByeCount },
    [
      audit(
        ctx,
        "tournament.consolation.generate",
        "tournament",
        tournament.id,
        `Consolation path generated for ${ordered.length} entr${ordered.length === 1 ? "y" : "ies"}: ${advanced.createdMatchIds.length} match(es), ${advanced.createdByeCount} bye(s).`,
      ),
    ],
  );
}




/**
 * Manually assigns a court and queue position to a scheduled tournament match.
 * No rest optimization or automatic scheduling policy is applied (§18.10);
 * conflicts are rejected by the shared scheduled-slot validation.
 */
// ————— Tournament operations: entry status (O-1/O-3) —————

const ENTRY_STATUS_TRANSITIONS: Record<TournamentEntryStatus, TournamentEntryStatus[]> = {
  active: ["checked-in", "late", "no-show", "withdrawn", "disqualified"],
  "checked-in": ["active", "late", "withdrawn", "disqualified"],
  late: ["active", "checked-in", "withdrawn", "disqualified"],
  "no-show": ["active", "withdrawn", "disqualified"],
  withdrawn: ["active"],
  disqualified: ["active"],
};

export function allowedTournamentEntryTransitions(from: TournamentEntryStatus): TournamentEntryStatus[] {
  return [...ENTRY_STATUS_TRANSITIONS[from]];
}

/**
 * Records a participant operation (check-in, late arrival, no-show,
 * withdrawal, disqualification) without rewriting any completed match.
 * Reasons are required for adverse operations and every change is appended
 * to the entry's replacement audit history.
 */
export function setTournamentEntryStatus(
  db: ClubDatabase,
  input: { entryId: ID; status: TournamentEntryStatus; reason?: string; actor?: string | null },
  ctx: CommandContext,
): CommandResult {
  const entry = db.tournamentEntries.find((candidate) => candidate.id === input.entryId);
  if (!entry) return commandFailed([commandIssue("entryId", "Unknown tournament entry.")]);
  const tournament = db.tournaments.find((candidate) => candidate.id === entry.tournamentId);
  if (!tournament) return commandFailed([commandIssue("entryId", "The entry's tournament is missing.")]);
  if (tournament.status === "completed" || tournament.status === "cancelled") {
    return commandFailed([commandIssue("entryId", "A closed tournament's entries cannot change.")]);
  }
  if (!ENTRY_STATUS_TRANSITIONS[entry.status]) {
    return commandFailed([commandIssue("status", "Unknown entry status.")]);
  }
  if (entry.status === input.status) return unchanged(db, undefined);
  if (!ENTRY_STATUS_TRANSITIONS[entry.status].includes(input.status)) {
    return commandFailed([
      commandIssue("status", `Entry status cannot change from ${entry.status} to ${input.status}.`),
    ]);
  }
  const reason = input.reason?.trim() ?? "";
  if ((input.status === "withdrawn" || input.status === "disqualified" || input.status === "no-show") && !reason) {
    return commandFailed([commandIssue("reason", `A reason is required to mark an entry ${input.status}.`)]);
  }
  const checkedInAt =
    input.status === "checked-in" || input.status === "late" ? (entry.checkedInAt ?? ctx.now) : entry.checkedInAt;
  const operation = `${entry.status}->${input.status}`;
  const tournamentEntries = db.tournamentEntries.map((candidate) =>
    candidate.id === entry.id
      ? {
          ...candidate,
          status: input.status,
          checkedInAt,
          replacementAudit: [
            ...candidate.replacementAudit,
            {
              timestamp: ctx.now,
              operation,
              summary: reason ? `${operation}: ${reason}` : operation,
              actor: input.actor?.trim() || null,
              reason: reason || null,
            },
          ],
          updatedAt: ctx.now,
        }
      : candidate,
  );
  return commit({ ...db, tournamentEntries }, undefined, [
    audit(
      ctx,
      "tournament.entry.status",
      "tournament-entry",
      entry.id,
      `Entry "${entry.name}" in "${tournament.name}": ${entry.status} → ${input.status}${reason ? ` (${reason})` : ""}. Completed results are preserved.`,
      entry.status,
      input.status,
    ),
  ]);
}

function matchSideHasPlayers(match: Match, playerIds: ReadonlySet<ID>, side: "A" | "B"): boolean {
  return match.sides[side].players.some((player) => playerIds.has(player.playerId));
}

/**
 * Records an adverse entry operation (withdrawal, no-show, disqualification)
 * and resolves that entry's unplayed scheduled matches as administrative
 * forfeits in favour of the opponent. Completed matches are never rewritten;
 * a snapshot is saved first and dependent bracket matches are flagged for
 * explicit host review (O-3).
 */
export function resolveTournamentEntryExit(
  db: ClubDatabase,
  input: {
    entryId: ID;
    status: Extract<TournamentEntryStatus, "withdrawn" | "no-show" | "disqualified">;
    reason: string;
    actor?: string | null;
  },
  ctx: CommandContext,
): CommandResult<{ forfeits: number; flagged: number }> {
  const changed = setTournamentEntryStatus(
    db,
    { entryId: input.entryId, status: input.status, reason: input.reason, actor: input.actor },
    ctx,
  );
  if (!changed.ok) return changed;
  let current = changed.db;
  const entry = current.tournamentEntries.find((candidate) => candidate.id === input.entryId)!;
  const tournament = current.tournaments.find((candidate) => candidate.id === entry.tournamentId)!;
  const playerIds = new Set(entry.playerIds);
  const scheduled = current.matches.filter(
    (match) => match.tournamentId === tournament.id && match.status === "scheduled",
  );
  const affected = scheduled.filter(
    (match) =>
      matchSideHasPlayers(match, playerIds, "A") !== matchSideHasPlayers(match, playerIds, "B"),
  );
  const ambiguous = scheduled.filter(
    (match) => matchSideHasPlayers(match, playerIds, "A") && matchSideHasPlayers(match, playerIds, "B"),
  );
  if (ambiguous.length > 0) {
    return commandFailed([
      commandIssue("entryId", "The entry appears on both sides of a scheduled match; resolve that match manually first."),
    ]);
  }
  if (affected.length === 0) return { ...changed, value: { forfeits: 0, flagged: 0 } };

  current = {
    ...current,
    tournamentSnapshots: [
      ...current.tournamentSnapshots,
      tournamentStateSnapshot(
        db,
        tournament,
        ctx,
        `Entry ${input.status} match resolution`,
        `entry-${input.status}-resolve`,
      ),
    ],
  };
  const resolvedIds: ID[] = [];
  // Only matches that already existed can become inconsistent; nodes created by
  // the progression below are consistent by construction.
  const preExistingDependent = new Set<ID>();
  for (const match of affected) {
    for (const dependentId of dependentTournamentMatchIds(current.tournamentMatchReferences, match.id)) {
      preExistingDependent.add(dependentId);
    }
  }
  for (const match of affected) {
    const winner = matchSideHasPlayers(match, playerIds, "A") ? "B" : "A";
    const result = recordAdministrativeResult(
      current,
      {
        matchId: match.id,
        resultKind: "forfeit",
        winner,
        reason: `Entry ${input.status}: ${input.reason.trim()}`,
        actor: input.actor,
      },
      ctx,
    );
    if (!result.ok) return result;
    current = result.db;
    resolvedIds.push(match.id);
  }
  const dependent = new Set(
    [...preExistingDependent].filter((matchId) => current.matches.some((match) => match.id === matchId)),
  );
  const matches =
    dependent.size === 0
      ? current.matches
      : current.matches.map((match) =>
          dependent.has(match.id)
            ? {
                ...match,
                reviewRequired: true,
                reviewReason: `Upstream entry ${input.status}: ${input.reason.trim()}`,
                updatedAt: ctx.now,
              }
            : match,
        );
  return commit({ ...current, matches }, { forfeits: resolvedIds.length, flagged: dependent.size }, [
    audit(
      ctx,
      "tournament.entry.exit-resolve",
      "tournament-operation",
      entry.id,
      `Entry "${entry.name}" marked ${input.status}; ${resolvedIds.length} unplayed match(es) resolved administratively${
        dependent.size > 0 ? `, ${dependent.size} dependent match(es) flagged for review` : ""
      }. Completed results preserved.`,
    ),
  ]);
}

/**
 * Replaces an entry's identity. Before play this is a normal roster edit;
 * after play begins it requires explicit host approval, preserves the
 * original identity, audits the change, and only rewrites unstarted matches.
 * Completed matches are never touched.
 */
export function replaceTournamentEntry(
  db: ClubDatabase,
  input: {
    entryId: ID;
    playerIds: ID[];
    name: string;
    reason: string;
    actor?: string | null;
    approveAfterPlay?: boolean;
  },
  ctx: CommandContext,
): CommandResult {
  const entry = db.tournamentEntries.find((candidate) => candidate.id === input.entryId);
  if (!entry) return commandFailed([commandIssue("entryId", "Unknown tournament entry.")]);
  const tournament = db.tournaments.find((candidate) => candidate.id === entry.tournamentId);
  if (!tournament) return commandFailed([commandIssue("entryId", "The entry's tournament is missing.")]);
  if (tournament.status === "completed" || tournament.status === "cancelled") {
    return commandFailed([commandIssue("entryId", "A closed tournament's entries cannot change.")]);
  }
  const reason = input.reason.trim();
  if (!reason) return commandFailed([commandIssue("reason", "A replacement reason is required.")]);
  const entryIssues = validateEntry(
    db,
    tournament,
    { playerIds: input.playerIds, name: input.name, seed: entry.seed },
    entry.id,
  );
  if (entryIssues.length > 0) return commandFailed(entryIssues);

  const oldPlayerIds = new Set(entry.playerIds);
  const playedMatches = db.matches.filter(
    (match) =>
      match.tournamentId === tournament.id &&
      (match.status === "completed" || match.status === "in-progress") &&
      [...match.sides.A.players, ...match.sides.B.players].some((player) => oldPlayerIds.has(player.playerId)),
  );
  if (playedMatches.length > 0 && !input.approveAfterPlay) {
    return commandFailed([
      commandIssue(
        "entryId",
        "Play has already begun for this entry. Host approval is required to replace it prospectively.",
      ),
    ]);
  }

  const name = input.name.trim();
  const replacement: TournamentEntry = {
    ...entry,
    name,
    playerIds: [...input.playerIds],
    originalName: entry.originalName ?? entry.name,
    originalPlayerIds: entry.originalPlayerIds ?? [...entry.playerIds],
    replacementAudit: [
      ...entry.replacementAudit,
      {
        timestamp: ctx.now,
        operation: "entry-replacement",
        summary: `Replaced by "${name}" (${input.playerIds.join(", ")}): ${reason}`,
        actor: input.actor?.trim() || null,
        reason,
        beforePlayerIds: [...entry.playerIds],
        afterPlayerIds: [...input.playerIds],
      },
    ],
    updatedAt: ctx.now,
  };
  const newSide = entrySide(db, replacement);
  const affectedMatchIds: ID[] = [];
  const matches = db.matches.map((match) => {
    if (match.tournamentId !== tournament.id || match.status !== "scheduled") return match;
    const touchesOld = [...match.sides.A.players, ...match.sides.B.players].some((player) =>
      oldPlayerIds.has(player.playerId),
    );
    if (!touchesOld) return match;
    affectedMatchIds.push(match.id);
    return {
      ...match,
      sides: {
        A: match.sides.A.players.some((player) => oldPlayerIds.has(player.playerId)) ? newSide : match.sides.A,
        B: match.sides.B.players.some((player) => oldPlayerIds.has(player.playerId)) ? newSide : match.sides.B,
      },
      updatedAt: ctx.now,
    };
  });
  // Downstream bracket nodes fed by affected unstarted matches need review.
  const dependentIds = new Set<ID>();
  for (const reference of db.tournamentMatchReferences) {
    if (reference.matchId === null) continue;
    for (const slot of [reference.slotA, reference.slotB]) {
      if ((slot.type === "winner-of" || slot.type === "loser-of") && affectedMatchIds.includes(slot.matchId)) {
        dependentIds.add(reference.matchId);
      }
    }
  }
  const matchesWithReview = matches.map((match) =>
    dependentIds.has(match.id)
      ? { ...match, reviewRequired: true, reviewReason: `Entry replacement upstream: ${reason}`, updatedAt: ctx.now }
      : match,
  );
  const tournamentEntries = db.tournamentEntries.map((candidate) =>
    candidate.id === entry.id ? replacement : candidate,
  );
  return commit({ ...db, tournamentEntries, matches: matchesWithReview }, undefined, [
    audit(
      ctx,
      "tournament.entry.replace",
      "tournament-entry",
      entry.id,
      `Entry "${entry.name}" replaced by "${name}" in "${tournament.name}"${
        playedMatches.length > 0 ? " after play began" : ""
      }: ${reason}. ${affectedMatchIds.length} unstarted match(es) updated; completed results preserved.`,
      entry.name,
      name,
    ),
  ]);
}

/**
 * Adds a walk-in entrant (O-4). A draft accepts a normal roster addition. Once
 * play has begun, the only safe path is an explicit vacant bracket slot: the
 * entrant fills it without rewriting any completed or progression-dependent
 * result, and a snapshot plus audit entry is written first. Everything else is
 * blocked; a replacement uses the replacement workflow instead.
 *
 * `targetMatchId` is a scheduled match ID, or a bye reference ID when the
 * vacant slot is an explicit bye node (its `matchId` is null).
 */
export function addTournamentWalkIn(
  db: ClubDatabase,
  input: {
    tournamentId: ID;
    playerIds: ID[];
    name: string;
    reason: string;
    actor?: string | null;
    targetMatchId?: ID | null;
    targetSide?: "A" | "B" | null;
  },
  ctx: CommandContext,
): CommandResult<ID> {
  const tournament = db.tournaments.find((candidate) => candidate.id === input.tournamentId);
  if (!tournament) return commandFailed([commandIssue("tournamentId", "Unknown tournament.")]);
  if (tournament.status === "completed" || tournament.status === "cancelled") {
    return commandFailed([commandIssue("tournamentId", "A closed tournament cannot accept a walk-in.")]);
  }
  if (tournament.rosterLockedAt !== null) {
    return commandFailed([commandIssue("tournamentId", "The roster is locked. Unlock it before adding a walk-in.")]);
  }
  const entryIssues = validateEntry(
    db,
    tournament,
    { playerIds: input.playerIds, name: input.name, seed: null },
  );
  if (entryIssues.length > 0) return commandFailed(entryIssues);

  if (tournament.status === "draft") {
    return addTournamentEntry(
      db,
      { tournamentId: tournament.id, playerIds: input.playerIds, name: input.name, seed: null },
      ctx,
    );
  }

  const reason = input.reason.trim();
  if (!reason) return commandFailed([commandIssue("reason", "A reason is required for a walk-in after play begins.")]);
  if (!input.targetMatchId || !input.targetSide) {
    return commandFailed([
      commandIssue("targetMatchId", "After play begins, a walk-in needs an explicit vacant bracket slot."),
    ]);
  }
  const reference = db.tournamentMatchReferences.find(
    (candidate) => candidate.tournamentId === tournament.id && candidate.matchId === input.targetMatchId,
  );
  if (!reference) {
    const byeReference = db.tournamentMatchReferences.find(
      (candidate) =>
        candidate.tournamentId === tournament.id &&
        candidate.matchId === null &&
        candidate.byeEntryId !== null &&
        (input.targetSide === "A" ? candidate.slotA.type === "empty" : candidate.slotB.type === "empty"),
    );
    if (!byeReference || byeReference.id !== input.targetMatchId) {
      return commandFailed([
        commandIssue("targetMatchId", "That match is not a vacant slot this walk-in can fill."),
      ]);
    }
  }
  const match = db.matches.find((candidate) => candidate.id === input.targetMatchId) ?? null;
  if (match && match.status !== "scheduled") {
    return commandFailed([commandIssue("targetMatchId", "Only an unstarted match can accept a walk-in.")]);
  }
  const side = input.targetSide;
  const slot = reference
    ? (side === "A" ? reference.slotA : reference.slotB)
    : null;
  const byeReference = reference
    ? null
    : db.tournamentMatchReferences.find((candidate) => candidate.id === input.targetMatchId) ?? null;
  if (reference && slot !== null && slot.type !== "empty") {
    return commandFailed([
      commandIssue("targetSide", "That side is already occupied; use the replacement workflow instead."),
    ]);
  }
  if (byeReference && (side === "A" ? byeReference.slotA.type !== "empty" : byeReference.slotB.type !== "empty")) {
    return commandFailed([commandIssue("targetSide", "That bye slot is not empty.")]);
  }

  const entry: TournamentEntry = {
    id: ctx.createId(),
    tournamentId: tournament.id,
    name: input.name.trim(),
    playerIds: [...input.playerIds],
    seed: null,
    poolId: null,
    status: "active",
    checkedInAt: ctx.now,
    replacementAudit: [
      {
        timestamp: ctx.now,
        operation: "walk-in",
        summary: `Walk-in added: ${reason}`,
        actor: input.actor?.trim() || null,
        reason,
      },
    ],
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };

  // Materialize the vacant slot without touching any completed result.
  if (reference && match) {
    const byeEntryId = side === "A" ? reference.sideEntryIds?.B ?? null : reference.sideEntryIds?.A ?? null;
    const opponent = byeEntryId ? db.tournamentEntries.find((candidate) => candidate.id === byeEntryId) ?? null : null;
    if (!opponent) {
      return commandFailed([commandIssue("targetMatchId", "The vacant slot's opponent entry is missing.")]);
    }
    const newSide = entrySide(db, entry);
    const references = db.tournamentMatchReferences.map((candidate) =>
      candidate.id === reference.id
        ? {
            ...candidate,
            slotA: side === "A" ? { type: "entrant" as const, entryId: entry.id } : candidate.slotA,
            slotB: side === "B" ? { type: "entrant" as const, entryId: entry.id } : candidate.slotB,
            sideEntryIds: {
              A: side === "A" ? entry.id : candidate.sideEntryIds?.A ?? null,
              B: side === "B" ? entry.id : candidate.sideEntryIds?.B ?? null,
            },
          }
        : candidate,
    );
    const matches = db.matches.map((candidate) =>
      candidate.id === match.id
        ? {
            ...candidate,
            sides: {
              ...candidate.sides,
              [side]: newSide,
            },
            updatedAt: ctx.now,
          }
        : candidate,
    );
    const next: ClubDatabase = {
      ...db,
      tournamentEntries: [...db.tournamentEntries, entry],
      tournamentMatchReferences: references,
      matches,
      tournamentSnapshots: [
        ...db.tournamentSnapshots,
        tournamentStateSnapshot(db, tournament, ctx, "Walk-in added to a vacant slot", "walk-in-add"),
      ],
    };
    return commit(next, entry.id, [
      audit(
        ctx,
        "tournament.entry.walk-in",
        "tournament-entry",
        entry.id,
        `Walk-in "${entry.name}" added to "${tournament.name}" in an existing vacant match slot: ${reason}. No completed result was rewritten.`,
      ),
    ]);
  }

  // Vacant bye node: the walk-in turns the bye into a real first match.
  if (!byeReference || byeReference.matchId !== null || byeReference.byeEntryId === null) {
    return commandFailed([commandIssue("targetMatchId", "That bracket node cannot accept a walk-in.")]);
  }
  const byeEntry = db.tournamentEntries.find((candidate) => candidate.id === byeReference.byeEntryId);
  if (!byeEntry) return commandFailed([commandIssue("targetMatchId", "The bye's advancing entry is missing.")]);
  const created = buildTournamentMatch(db, tournament, byeEntry, entry, ctx);
  const references = db.tournamentMatchReferences.map((candidate) =>
    candidate.id === byeReference.id
      ? {
          ...candidate,
          matchId: created.id,
          slotA: side === "A" ? { type: "entrant" as const, entryId: entry.id } : candidate.slotA,
          slotB: side === "B" ? { type: "entrant" as const, entryId: entry.id } : candidate.slotB,
          byeEntryId: null,
          sideEntryIds: {
            A: side === "A" ? entry.id : byeEntry.id,
            B: side === "B" ? entry.id : byeEntry.id,
          },
        }
      : candidate,
  );
  const next: ClubDatabase = {
    ...db,
    tournamentEntries: [...db.tournamentEntries, entry],
    tournamentMatchReferences: references,
    matches: [...db.matches, created],
    tournamentSnapshots: [
      ...db.tournamentSnapshots,
      tournamentStateSnapshot(db, tournament, ctx, "Walk-in filled a bye slot", "walk-in-add"),
    ],
  };
  return commit(next, entry.id, [
    audit(
      ctx,
      "tournament.entry.walk-in",
      "tournament-entry",
      entry.id,
      `Walk-in "${entry.name}" added to "${tournament.name}" by filling an explicit bye slot: ${reason}. The bye became a real first-round match.`,
    ),
  ]);
}

// ————— Tournament snapshots: pin, retention, restore (SN-1–SN-3) —————
const SNAPSHOT_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;

function orderedSnapshots(db: ClubDatabase, tournamentId: ID): TournamentSnapshot[] {
  return db.tournamentSnapshots
    .filter((snapshot) => snapshot.tournamentId === tournamentId)
    // Creation timestamp descending; ID descending is only a deterministic tie order.
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp) || b.id.localeCompare(a.id));
}

export interface SnapshotProtection {
  protected: boolean;
  reason: string | null;
}

/**
 * SN-2 guards. A snapshot is protected when pinned, younger than 180 days,
 * among the latest 50 or latest 10 for its tournament, or a known-good
 * recovery anchor.
 */
export function tournamentSnapshotProtection(
  db: ClubDatabase,
  snapshot: TournamentSnapshot,
  now: string,
): SnapshotProtection {
  if (snapshot.pinned) return { protected: true, reason: "Pinned snapshots are never automatically deleted." };
  if (snapshot.knownGood) return { protected: true, reason: "Known-good recovery snapshots are never automatically deleted." };
  const ordered = orderedSnapshots(db, snapshot.tournamentId);
  const index = ordered.findIndex((candidate) => candidate.id === snapshot.id);
  if (index >= 0 && index < 10) return { protected: true, reason: "One of the latest 10 snapshots." };
  if (index >= 0 && index < 50) return { protected: true, reason: "One of the latest 50 snapshots." };
  const age = Date.parse(now) - Date.parse(snapshot.timestamp);
  if (!Number.isFinite(age) || age < SNAPSHOT_RETENTION_MS) {
    return { protected: true, reason: "Snapshots younger than 180 days are retained." };
  }
  return { protected: false, reason: null };
}

export function setTournamentSnapshotPinned(
  db: ClubDatabase,
  input: { snapshotId: ID; pinned: boolean },
  ctx: CommandContext,
): CommandResult {
  const snapshot = db.tournamentSnapshots.find((candidate) => candidate.id === input.snapshotId);
  if (!snapshot) return commandFailed([commandIssue("snapshotId", "Unknown tournament snapshot.")]);
  if (snapshot.pinned === input.pinned) return unchanged(db, undefined);
  const tournamentSnapshots = db.tournamentSnapshots.map((candidate) =>
    candidate.id === snapshot.id ? { ...candidate, pinned: input.pinned } : candidate,
  );
  return commit({ ...db, tournamentSnapshots }, undefined, [
    audit(
      ctx,
      input.pinned ? "tournament.snapshot.pin" : "tournament.snapshot.unpin",
      "tournament-snapshot",
      snapshot.id,
      `Snapshot "${snapshot.reason}" ${input.pinned ? "pinned" : "unpinned"} for tournament ${snapshot.tournamentId}.`,
    ),
  ]);
}

export function deleteTournamentSnapshot(
  db: ClubDatabase,
  input: { snapshotId: ID; confirm: boolean },
  ctx: CommandContext,
): CommandResult {
  const snapshot = db.tournamentSnapshots.find((candidate) => candidate.id === input.snapshotId);
  if (!snapshot) return commandFailed([commandIssue("snapshotId", "Unknown tournament snapshot.")]);
  if (!input.confirm) {
    return commandFailed([commandIssue("confirm", "Confirm the snapshot deletion explicitly.")]);
  }
  const protection = tournamentSnapshotProtection(db, snapshot, ctx.now);
  if (protection.protected) {
    return commandFailed([commandIssue("snapshotId", `This snapshot is protected: ${protection.reason}`)]);
  }
  return commit(
    { ...db, tournamentSnapshots: db.tournamentSnapshots.filter((candidate) => candidate.id !== snapshot.id) },
    undefined,
    [
      audit(
        ctx,
        "tournament.snapshot.delete",
        "tournament-snapshot",
        snapshot.id,
        `Snapshot "${snapshot.reason}" deleted manually for tournament ${snapshot.tournamentId}.`,
      ),
    ],
  );
}

/** Deletes only snapshots that satisfy every SN-2 retention guard. */
export function pruneTournamentSnapshots(
  db: ClubDatabase,
  input: { tournamentId: ID },
  ctx: CommandContext,
): CommandResult<{ deleted: number; kept: number }> {
  const snapshots = db.tournamentSnapshots.filter((snapshot) => snapshot.tournamentId === input.tournamentId);
  if (snapshots.length === 0) return unchanged(db, { deleted: 0, kept: 0 });
  const deletable = snapshots.filter((snapshot) => !tournamentSnapshotProtection(db, snapshot, ctx.now).protected);
  if (deletable.length === 0) return unchanged(db, { deleted: 0, kept: snapshots.length });
  const deletableIds = new Set(deletable.map((snapshot) => snapshot.id));
  const tournamentSnapshots = db.tournamentSnapshots.filter((snapshot) => !deletableIds.has(snapshot.id));
  return commit({ ...db, tournamentSnapshots }, { deleted: deletable.length, kept: snapshots.length - deletable.length }, [
    audit(
      ctx,
      "tournament.snapshot.prune",
      "tournament-snapshot",
      input.tournamentId,
      `Pruned ${deletable.length} snapshot(s) older than 180 days that were not pinned, latest, or known-good; ${snapshots.length - deletable.length} kept.`,
    ),
  ]);
}

export interface TournamentSnapshotPreview {
  snapshot: TournamentSnapshot;
  tournamentName: string;
  entries: number;
  pools: number;
  matches: number;
  matchReferences: number;
  resultVersions: number;
  validationIssues: string[];
}

/** Read-only preview used before a restore; never changes the database. */
export function previewTournamentSnapshot(db: ClubDatabase, snapshotId: ID): TournamentSnapshotPreview | null {
  const snapshot = db.tournamentSnapshots.find((candidate) => candidate.id === snapshotId);
  if (!snapshot) return null;
  const issues = validateTournamentSnapshotPayload(snapshot.payload, "payload").map((issue) => `${issue.path}: ${issue.message}`);
  return {
    snapshot,
    tournamentName: snapshot.payload.tournament.name,
    entries: snapshot.payload.entries.length,
    pools: snapshot.payload.pools.length,
    matches: snapshot.payload.matches.length,
    matchReferences: snapshot.payload.matchReferences.length,
    resultVersions: snapshot.payload.resultVersions.length,
    validationIssues: issues,
  };
}

/**
 * SN-3 restore. Validates the payload first, creates and verifies a recovery
 * snapshot of the current tournament state, then replaces only tournament-owned
 * records in one transaction. Any validation failure leaves the database
 * untouched (the command returns a failure instead of a partial database).
 */
export function restoreTournamentSnapshot(
  db: ClubDatabase,
  input: { snapshotId: ID; confirm: boolean },
  ctx: CommandContext,
): CommandResult<{ recoveredSnapshotId: ID }> {
  const snapshot = db.tournamentSnapshots.find((candidate) => candidate.id === input.snapshotId);
  if (!snapshot) return commandFailed([commandIssue("snapshotId", "Unknown tournament snapshot.")]);
  if (!input.confirm) return commandFailed([commandIssue("confirm", "Confirm the snapshot restore explicitly.")]);
  const tournament = db.tournaments.find((candidate) => candidate.id === snapshot.tournamentId);
  if (!tournament) {
    return commandFailed([commandIssue("snapshotId", "The snapshot's tournament no longer exists.")]);
  }
  const payloadIssues = validateTournamentSnapshotPayload(snapshot.payload, "payload");
  if (payloadIssues.length > 0) {
    return commandFailed([
      commandIssue("snapshotId", `The snapshot is invalid: ${payloadIssues[0].path}: ${payloadIssues[0].message}`),
    ]);
  }
  const tournamentMatches = db.matches.filter((match) => match.tournamentId === tournament.id);
  const live = tournamentMatches.filter(
    (match) =>
      match.status === "in-progress" ||
      db.liveMatchSnapshots.some((liveSnapshot) => liveSnapshot.matchId === match.id),
  );
  if (live.length > 0) {
    return commandFailed([
      commandIssue("snapshotId", "Finish or void in-progress tournament matches before restoring a snapshot."),
    ]);
  }

  const recovery = tournamentStateSnapshot(
    db,
    tournament,
    ctx,
    "Recovery snapshot before restore",
    "restore-recovery",
  );
  const tournamentMatchIds = new Set(tournamentMatches.map((match) => match.id));
  const payload = snapshot.payload;
  const next: ClubDatabase = {
    ...db,
    tournaments: db.tournaments.map((candidate) => (candidate.id === tournament.id ? payload.tournament : candidate)),
    tournamentEntries: [
      ...db.tournamentEntries.filter((entry) => entry.tournamentId !== tournament.id),
      ...payload.entries,
    ],
    tournamentPools: [
      ...db.tournamentPools.filter((pool) => pool.tournamentId !== tournament.id),
      ...payload.pools,
    ],
    tournamentMatchReferences: [
      ...db.tournamentMatchReferences.filter((reference) => reference.tournamentId !== tournament.id),
      ...payload.matchReferences,
    ],
    matches: [...db.matches.filter((match) => match.tournamentId !== tournament.id), ...payload.matches],
    matchResultVersions: [
      ...db.matchResultVersions.filter((version) => !tournamentMatchIds.has(version.matchId)),
      ...payload.resultVersions,
    ],
    liveMatchSnapshots: db.liveMatchSnapshots.filter((liveSnapshot) => !tournamentMatchIds.has(liveSnapshot.matchId)),
    tournamentSnapshots: [...db.tournamentSnapshots, recovery],
  };
  return commit(next, { recoveredSnapshotId: recovery.id }, [
    audit(
      ctx,
      "tournament.snapshot.restore",
      "tournament-snapshot",
      snapshot.id,
      `Tournament "${tournament.name}" restored from snapshot "${snapshot.reason}". A recovery snapshot (${recovery.id}) preserves the pre-restore state.`,
    ),
  ]);
}

export function scheduleTournamentMatch(
  db: ClubDatabase,
  input: {
    matchId: ID;
    courtId: ID | null;
    scheduledOrder: number | null;
    scheduledStartAt?: string | null;
    restOverrideReason?: string;
    restOverrideActor?: string | null;
  },
  ctx: CommandContext,
): CommandResult {
  const match = db.matches.find((candidate) => candidate.id === input.matchId);
  if (!match) return commandFailed([commandIssue("matchId", "Unknown match.")]);
  if (match.tournamentId === null) {
    return commandFailed([commandIssue("matchId", "This match is not part of a tournament.")]);
  }
  if (match.status !== "scheduled") {
    return commandFailed([commandIssue("matchId", "Only a scheduled match can be assigned a court or queue position.")]);
  }
  const tournament = db.tournaments.find((candidate) => candidate.id === match.tournamentId);
  if (!tournament) return commandFailed([commandIssue("matchId", "The match's tournament is missing.")]);
  if (tournament.status === "completed" || tournament.status === "cancelled") {
    return commandFailed([commandIssue("matchId", "A closed tournament's schedule cannot be changed.")]);
  }
  if (input.courtId !== null && !tournament.courtIds.includes(input.courtId)) {
    return commandFailed([commandIssue("courtId", "Choose a court assigned to this tournament.")]);
  }
  if (
    input.scheduledOrder !== null &&
    (!Number.isInteger(input.scheduledOrder) || input.scheduledOrder < 0)
  ) {
    return commandFailed([commandIssue("scheduledOrder", "Queue position must be a whole number of at least 0.")]);
  }
  const scheduledStartAt = input.scheduledStartAt === undefined ? match.scheduledStartAt : input.scheduledStartAt;
  const conflicts =
    scheduledStartAt === null
      ? []
      : tournamentRestConflicts({
          matches: db.matches,
          tournamentId: tournament.id,
          matchId: match.id,
          playerIds: [...match.sides.A.players, ...match.sides.B.players].map((player) => player.playerId),
          scheduledStartAt,
        });
  const overrideReason = input.restOverrideReason?.trim() ?? "";
  if (conflicts.length > 0 && !overrideReason) {
    return commandFailed(conflicts.map((conflict) => commandIssue("rest", conflict.message)));
  }
  const updated = updateScheduledMatch(
    db,
    { matchId: match.id, courtId: input.courtId, scheduledOrder: input.scheduledOrder, scheduledStartAt },
    ctx,
  );
  if (!updated.ok || conflicts.length === 0) return updated;
  return commit(updated.db, updated.value, [
    audit(
      ctx,
      "tournament.schedule.rest-override",
      "tournament-match",
      match.id,
      `Emergency rest override by ${input.restOverrideActor?.trim() || "host"}: ${overrideReason}. ${conflicts
        .map((conflict) => conflict.message)
        .join(" ")}`,
    ),
  ]);
}


