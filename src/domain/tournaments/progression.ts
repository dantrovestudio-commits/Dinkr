import type {
  ClubSettings,
  ID,
  ISODateTime,
  Match,
  Player,
  Tournament,
  TournamentEntry,
  TournamentMatchReference,
  TournamentSlotRef,
} from "../types";
import { ratingEligibilityForMatch } from "../rating/engine";
import type { BracketSlotPlan } from "./bracket";
import { planConsolation, planSingleElimination, planTournamentBracket } from "./bracket";

/**
 * Pure tournament bracket progression. Materializes blueprint nodes into real
 * matches only when both slots resolve; byes are recorded explicitly and
 * never create a played match. No storage, React or clock access.
 */

const ACTIVE_ENTRY_STATUSES = new Set<TournamentEntry["status"]>(["active", "checked-in", "late"]);

export interface BracketProgressionInput {
  tournament: Tournament;
  entries: readonly TournamentEntry[];
  matches: readonly Match[];
  references: readonly TournamentMatchReference[];
  players: readonly Player[];
  settings: ClubSettings;
  now: ISODateTime;
  createId: () => ID;
}

export interface BracketProgressionResult {
  matches: Match[];
  references: TournamentMatchReference[];
  createdMatchIds: ID[];
  createdByeCount: number;
}

function referenceKey(reference: TournamentMatchReference): string | null {
  if (reference.position === undefined) return null;
  return `${reference.stage}:${reference.round}:${reference.position}`;
}

function otherSide(side: "A" | "B"): "A" | "B" {
  return side === "A" ? "B" : "A";
}

function entryForMatchSide(
  match: Match,
  side: "A" | "B",
  entries: ReadonlyMap<ID, TournamentEntry>,
): ID | null {
  const playerIds = new Set(match.sides[side].players.map((player) => player.playerId));
  for (const entry of entries.values()) {
    if (entry.playerIds.length === playerIds.size && entry.playerIds.every((id) => playerIds.has(id))) {
      return entry.id;
    }
  }
  return null;
}

interface ResolutionContext {
  referencesByKey: ReadonlyMap<string, TournamentMatchReference>;
  referenceByMatchId: ReadonlyMap<ID, TournamentMatchReference>;
  matchById: ReadonlyMap<ID, Match>;
  entryById: ReadonlyMap<ID, TournamentEntry>;
}

interface SlotResolution {
  entryId: ID | null;
  pending: boolean;
}

function resolveSource(
  sourceMatchId: ID,
  outcome: "winner-of" | "loser-of",
  context: ResolutionContext,
): SlotResolution {
  const sourceReference = context.referenceByMatchId.get(sourceMatchId);
  if (!sourceReference) return { entryId: null, pending: true };
  const sourceMatch = context.matchById.get(sourceMatchId);
  if (!sourceMatch || sourceMatch.status !== "completed" || sourceMatch.winner === null) {
    return { entryId: null, pending: true };
  }
  const side = outcome === "winner-of" ? sourceMatch.winner : otherSide(sourceMatch.winner);
  const recorded = sourceReference.sideEntryIds?.[side] ?? null;
  if (recorded !== null && context.entryById.has(recorded)) return { entryId: recorded, pending: false };
  return { entryId: entryForMatchSide(sourceMatch, side, context.entryById), pending: false };
}

function resolvePlanSlot(slot: BracketSlotPlan, context: ResolutionContext): SlotResolution {
  if (slot.kind === "entrant") {
    return { entryId: context.entryById.has(slot.entryId) ? slot.entryId : null, pending: false };
  }
  if (slot.kind === "empty") return { entryId: null, pending: false };
  const sourceReference = context.referencesByKey.get(slot.nodeKey);
  if (!sourceReference || sourceReference.matchId === null) return { entryId: null, pending: true };
  return resolveSource(sourceReference.matchId, slot.kind, context);
}

function resolveStoredSlot(slot: TournamentSlotRef, context: ResolutionContext): SlotResolution {
  if (slot.type === "entrant") {
    return { entryId: context.entryById.has(slot.entryId) ? slot.entryId : null, pending: false };
  }
  if (slot.type === "seed" || slot.type === "empty") return { entryId: null, pending: false };
  return resolveSource(slot.matchId, slot.type, context);
}

/** Convert a plan slot to its stored form using the already-materialized source. */
function storedSlot(slot: BracketSlotPlan, context: ResolutionContext): TournamentSlotRef {
  if (slot.kind === "entrant") return { type: "entrant", entryId: slot.entryId };
  if (slot.kind === "winner-of" || slot.kind === "loser-of") {
    const source = context.referencesByKey.get(slot.nodeKey);
    if (!source || source.matchId === null) throw new Error("Cannot store a slot whose source match is not materialized.");
    return { type: slot.kind, matchId: source.matchId };
  }
  return { type: "empty" };
}

function entrySide(entry: TournamentEntry, players: ReadonlyMap<ID, Player>): Match["sides"]["A"] {
  return {
    label: entry.name,
    players: entry.playerIds.map((playerId) => ({
      playerId,
      name: players.get(playerId)?.fullName ?? playerId,
    })),
  };
}

function buildMatch(
  input: BracketProgressionInput,
  matchId: ID,
  entryA: TournamentEntry,
  entryB: TournamentEntry,
): Match {
  const players = new Map(input.players.map((player) => [player.id, player]));
  return {
    id: matchId,
    category: "tournament",
    sessionId: null,
    eventId: null,
    tournamentId: input.tournament.id,
    format: input.tournament.format,
    sides: { A: entrySide(entryA, players), B: entrySide(entryB, players) },
    scoring: { ...input.tournament.scoringSnapshot },
    ratingParameters: { ...input.settings.ratingParameters },
    games: [],
    winner: null,
    courtId: null,
    scheduledOrder: null,
    scheduledStartAt: null,
    status: "scheduled",
    resultKind: "played",
    administrativeReason: null,
    administrativeActor: null,
    ratingEligibility: ratingEligibilityForMatch({ category: "tournament", status: "scheduled", resultKind: "played" }),
    resultVersion: 0,
    locked: false,
    assignmentOrigin: "generated",
    overrideReason: null,
    reviewRequired: false,
    reviewReason: null,
    createdAt: input.now,
    startedAt: null,
    completedAt: null,
    updatedAt: input.now,
    notes: "",
    voidReason: null,
    voidedAt: null,
    hostLabel: null,
  };
}

/**
 * Advances the stored bracket one deterministic pass. Existing matches are
 * never rewritten; only missing nodes whose slots have both resolved are
 * created. A node fed by a still-running or void source stays pending.
 */
export function advanceTournamentBracket(input: BracketProgressionInput): BracketProgressionResult {
  const orderedEntryIds = input.tournament.seedingConfig.order ?? [];
  if (orderedEntryIds.length < 2) {
    return { matches: [...input.matches], references: [...input.references], createdMatchIds: [], createdByeCount: 0 };
  }
  const plan = [...planTournamentBracket(input.tournament.tournamentFormat, orderedEntryIds)];
  // Pool play feeds a separate championship stage once qualification is persisted (P-4).
  const qualifiedEntryIds = input.tournament.qualificationRules.qualifiedEntryIds ?? [];
  if (
    input.tournament.tournamentFormat === "pool-play" &&
    input.tournament.qualificationRules.championshipFormat === "single-elimination" &&
    qualifiedEntryIds.length >= 2
  ) {
    plan.push(...planSingleElimination(qualifiedEntryIds, "championship", "Championship"));
  }
  const consolationEntryIds = input.tournament.qualificationRules.consolationEntryIds ?? [];
  if (
    input.tournament.tournamentFormat !== "consolation" &&
    input.tournament.qualificationRules.consolationEnabled &&
    consolationEntryIds.length >= 2
  ) {
    plan.push(...planConsolation(consolationEntryIds));
  }
  const entryById = new Map(input.entries.map((entry) => [entry.id, entry]));
  const matchById = new Map(input.matches.map((match) => [match.id, match]));
  const referencesByKey = new Map<string, TournamentMatchReference>();
  const referenceByMatchId = new Map<ID, TournamentMatchReference>();
  for (const reference of input.references) {
    if (reference.tournamentId !== input.tournament.id) continue;
    const key = referenceKey(reference);
    if (key !== null) referencesByKey.set(key, reference);
    if (reference.matchId !== null) referenceByMatchId.set(reference.matchId, reference);
  }
  const context: ResolutionContext = { referencesByKey, referenceByMatchId, matchById, entryById };

  const matches = [...input.matches];
  const references = [...input.references];
  const createdMatchIds: ID[] = [];
  let createdByeCount = 0;

  const upsertReference = (reference: TournamentMatchReference, existing: TournamentMatchReference | undefined) => {
    if (existing) {
      const index = references.findIndex((candidate) => candidate.id === existing.id);
      references[index] = reference;
    } else {
      references.push(reference);
      const key = referenceKey(reference);
      if (key !== null) referencesByKey.set(key, reference);
    }
    if (reference.matchId !== null) referenceByMatchId.set(reference.matchId, reference);
  };

  for (const node of plan) {
    const existing = referencesByKey.get(node.key);
    if (existing && (existing.matchId !== null || (existing.byeEntryId ?? null) !== null)) continue;
    if (node.condition === "grand-final-reset") {
      // Mandatory only when the losers-bracket finalist wins the first final.
      const grandFinalReference = referencesByKey.get("final:1:0");
      const grandFinalMatch =
        grandFinalReference && grandFinalReference.matchId !== null
          ? matchById.get(grandFinalReference.matchId)
          : undefined;
      if (!grandFinalMatch || grandFinalMatch.status !== "completed" || grandFinalMatch.winner !== "B") continue;
    }

    const a = existing ? resolveStoredSlot(existing.slotA, context) : resolvePlanSlot(node.slotA, context);
    const b = existing ? resolveStoredSlot(existing.slotB, context) : resolvePlanSlot(node.slotB, context);
    const entryA = a.entryId !== null ? entryById.get(a.entryId) : undefined;
    const entryB = b.entryId !== null ? entryById.get(b.entryId) : undefined;
    const playableA = entryA !== undefined && ACTIVE_ENTRY_STATUSES.has(entryA.status);
    const playableB = entryB !== undefined && ACTIVE_ENTRY_STATUSES.has(entryB.status);

    if (playableA && playableB) {
      const matchId = input.createId();
      const match = buildMatch(input, matchId, entryA, entryB);
      matches.push(match);
      matchById.set(match.id, match);
      createdMatchIds.push(match.id);
      upsertReference(
        {
          id: existing?.id ?? input.createId(),
          tournamentId: input.tournament.id,
          matchId,
          stage: node.stage,
          round: node.round,
          poolId: null,
          position: node.position,
          slotA: existing?.slotA ?? storedSlot(node.slotA, context),
          slotB: existing?.slotB ?? storedSlot(node.slotB, context),
          bracketLabel: node.label,
          byeEntryId: null,
          sideEntryIds: { A: entryA.id, B: entryB.id },
        },
        existing,
      );
      continue;
    }

    // Explicit bye: exactly one side is resolvable and the other is empty.
    const emptyA = existing ? existing.slotA.type === "empty" : node.slotA.kind === "empty";
    const emptyB = existing ? existing.slotB.type === "empty" : node.slotB.kind === "empty";
    const oneEmpty = (emptyA && b.entryId !== null) || (emptyB && a.entryId !== null);
    if (oneEmpty && !a.pending && !b.pending) {
      const entry = (entryA ?? entryB)!;
      upsertReference(
        {
          id: existing?.id ?? input.createId(),
          tournamentId: input.tournament.id,
          matchId: null,
          stage: node.stage,
          round: node.round,
          poolId: null,
          position: node.position,
          slotA: existing?.slotA ?? storedSlot(node.slotA, context),
          slotB: existing?.slotB ?? storedSlot(node.slotB, context),
          bracketLabel: node.label,
          byeEntryId: entry.id,
        },
        existing,
      );
      if (!existing) createdByeCount += 1;
    }
  }

  return { matches, references, createdMatchIds, createdByeCount };
}

/** Downstream linked match IDs fed by a source match (for review flags). */
export function dependentTournamentMatchIds(
  references: readonly TournamentMatchReference[],
  sourceMatchId: ID,
): ID[] {
  const dependent: ID[] = [];
  for (const reference of references) {
    if (reference.matchId === null) continue;
    const fed =
      ((reference.slotA.type === "winner-of" || reference.slotA.type === "loser-of") &&
        reference.slotA.matchId === sourceMatchId) ||
      ((reference.slotB.type === "winner-of" || reference.slotB.type === "loser-of") &&
        reference.slotB.matchId === sourceMatchId);
    if (fed) dependent.push(reference.matchId);
  }
  return dependent;
}
