import {
  CLUB_SCHEMA_VERSION,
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
  type TournamentSnapshot,
} from "../types";
import {
  commandFailed,
  commandIssue,
  type CommandContext,
  type CommandResult,
} from "./result";
import { auditEntry as audit, commitDatabase as commit, unchangedDatabase as unchanged } from "./helpers";
import { validateRules } from "../scoring/sideOut";
import { defaultRatingEligibility, updateScheduledMatch } from "./matches";
import { buildRoundRobinRounds } from "../tournaments/roundRobin";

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

export interface TournamentInput {
  name: string;
  date: string;
  startTime: string;
  venueId: ID | null;
  courtIds: ID[];
  format: MatchFormat;
  tournamentFormat: TournamentFormat;
  entryMode: TournamentEntryMode;
  scoring: ScoringConfig | null;
  notes: string;
  /** Optional event to link through Event.linkedTournamentId. */
  eventId: ID | null;
}

function validateTournamentScoring(scoring: ScoringConfig | null) {
  const issues: ReturnType<typeof commandIssue>[] = [];
  if (scoring === null) return issues;
  if (scoring.mode !== "side-out") {
    issues.push(commandIssue("scoring", "Traditional side-out scoring is the only supported mode."));
  }
  for (const message of validateRules(scoring)) issues.push(commandIssue("scoring", message));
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
  }
  if (input.eventId !== null && !db.events.some((event) => event.id === input.eventId)) {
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
    scoringSnapshot: input.scoring ? { ...input.scoring } : null,
    // No automated seeding or pool rules are approved (§18.5).
    seedingConfig: {},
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
          scoringSnapshot: input.scoring ? { ...input.scoring } : null,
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
      matches: db.matches.filter((match) => match.tournamentId === tournament.id),
      matchReferences: db.tournamentMatchReferences.filter((reference) => reference.tournamentId === tournament.id),
    },
    schemaVersion: CLUB_SCHEMA_VERSION,
  };
}

/**
 * Generates Round Robin fixtures for a draft tournament. Creates scheduled
 * matches plus round-robin match references; BYEs are derived from the rounds,
 * never stored as fake matches. No courts, times, standings or ratings are set.
 */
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
  const existingMatchIds = new Set(existingReferences.map((reference) => reference.matchId));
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
      const matchId = ctx.createId();
      newMatches.push({
        id: matchId,
        category: "tournament",
        sessionId: null,
        eventId: null,
        tournamentId: tournament.id,
        format: tournament.format,
        sides: { A: entrySide(db, sideA), B: entrySide(db, sideB) },
        scoring: { ...scoring },
        games: [],
        winner: null,
        courtId: null,
        scheduledOrder: null,
        status: "scheduled",
        ratingEligibility: defaultRatingEligibility("tournament"),
        resultVersion: 0,
        createdAt: ctx.now,
        startedAt: null,
        completedAt: null,
        updatedAt: ctx.now,
        notes: "",
        voidReason: null,
        voidedAt: null,
        hostLabel: null,
      });
      newReferences.push({
        id: ctx.createId(),
        tournamentId: tournament.id,
        matchId,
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

// ————— Manual tournament scheduling (PRD §10.12) —————

/**
 * Manually assigns a court and queue position to a scheduled tournament match.
 * No rest optimization or automatic scheduling policy is applied (§18.10);
 * conflicts are rejected by the shared scheduled-slot validation.
 */
export function scheduleTournamentMatch(
  db: ClubDatabase,
  input: { matchId: ID; courtId: ID | null; scheduledOrder: number | null },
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
  return updateScheduledMatch(
    db,
    { matchId: match.id, courtId: input.courtId, scheduledOrder: input.scheduledOrder },
    ctx,
  );
}
