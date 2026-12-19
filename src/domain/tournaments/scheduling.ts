import type { ID, Match, TournamentEntry, TournamentMatchReference, TournamentStage } from "../types";

/**
 * Pure scheduling-rest checks (Addendum §18.10, SC-1–SC-2). The hard
 * simultaneous rules stay in database validation; this only reports the two
 * rest requirements that may be overridden by an audited host emergency.
 */

export const TOURNAMENT_REST_MINUTES = 15;

export interface RestConflict {
  playerId: ID;
  message: string;
}

function playerIdsOf(match: Match): ID[] {
  return [...match.sides.A.players, ...match.sides.B.players].map((player) => player.playerId);
}

/**
 * Both default rest rules must hold for every player:
 * (a) at least one other complete tournament match between appearances, and
 * (b) at least 15 minutes from the previous completion to the next start.
 * An in-progress appearance is also reported because the player is not free.
 */
export function tournamentRestConflicts(input: {
  matches: readonly Match[];
  tournamentId: ID;
  matchId: ID;
  playerIds: readonly ID[];
  scheduledStartAt: string;
}): RestConflict[] {
  const start = Date.parse(input.scheduledStartAt);
  if (!Number.isFinite(start)) return [];
  const conflicts: RestConflict[] = [];
  const tournamentMatches = input.matches.filter(
    (match) => match.tournamentId === input.tournamentId && match.id !== input.matchId,
  );
  for (const playerId of input.playerIds) {
    const appearances = tournamentMatches
      .filter((match) => playerIdsOf(match).includes(playerId))
      .sort((a, b) => (a.completedAt ?? "").localeCompare(b.completedAt ?? ""));
    const inProgress = appearances.find((match) => match.status === "in-progress");
    if (inProgress) {
      conflicts.push({ playerId, message: `Player ${playerId}: still in an in-progress match.` });
      continue;
    }
    const completed = appearances.filter(
      (match) =>
        match.status === "completed" &&
        match.completedAt !== null &&
        Date.parse(match.completedAt) <= start,
    );
    const previous = completed[completed.length - 1];
    if (!previous || previous.completedAt === null) continue;
    const previousAt = Date.parse(previous.completedAt);
    if (start - previousAt < TOURNAMENT_REST_MINUTES * 60 * 1000) {
      conflicts.push({
        playerId,
        message: `Player ${playerId}: less than ${TOURNAMENT_REST_MINUTES} minutes since the previous match completion.`,
      });
    }
    const intervening = tournamentMatches.some(
      (match) =>
        match.id !== previous.id &&
        match.status === "completed" &&
        match.completedAt !== null &&
        Date.parse(match.completedAt) > previousAt &&
        Date.parse(match.completedAt) <= start,
    );
    if (!intervening) {
      conflicts.push({
        playerId,
        message: `Player ${playerId}: no other tournament match completed between appearances.`,
      });
    }
  }
  return conflicts;
}

// ————— Scheduling priority suggestions (SC-3) —————

const STAGE_ORDER: Record<TournamentStage, number> = {
  pool: 0,
  "round-robin": 1,
  swiss: 2,
  championship: 3,
  winners: 4,
  losers: 5,
  consolation: 6,
  final: 7,
  "grand-final-reset": 8,
};

export interface SchedulingSuggestion {
  matchId: ID;
  stage: TournamentStage | null;
  round: number | null;
  label: string;
  /** Key 1: championship/progression-critical match. */
  critical: boolean;
  /** Key 2: the longest current wait among the match's entries, in ms. */
  waitMs: number;
  /** Key 3: completing this match can materialize a dependent bracket node. */
  unlocksStage: boolean;
  reasons: string[];
}

/**
 * Ordered scheduling suggestions following SC-3. The rule names four priority
 * tiers but gives no threshold that would make tiers 2–4 exclusive buckets, so
 * they are applied as strict sort keys in the documented order: criticality,
 * longest current wait, stage-unlock, then stage/round/position and stable match
 * ID only as deterministic presentation. No sporting merit is inferred.
 */
export function tournamentSchedulingSuggestions(input: {
  tournamentId: ID;
  now: string;
  fallbackSince: string;
  matches: readonly Match[];
  references: readonly TournamentMatchReference[];
  entries: readonly TournamentEntry[];
}): SchedulingSuggestion[] {
  const now = Date.parse(input.now);
  if (!Number.isFinite(now)) return [];
  const entryByPlayerSet = new Map<string, TournamentEntry>();
  for (const entry of input.entries) {
    if (entry.tournamentId !== input.tournamentId) continue;
    entryByPlayerSet.set([...entry.playerIds].sort().join("|"), entry);
  }
  const lastCompletion = new Map<ID, number>();
  for (const match of input.matches) {
    if (match.tournamentId !== input.tournamentId || match.status !== "completed" || match.completedAt === null) continue;
    const at = Date.parse(match.completedAt);
    if (!Number.isFinite(at)) continue;
    for (const player of [...match.sides.A.players, ...match.sides.B.players]) {
      lastCompletion.set(player.playerId, Math.max(lastCompletion.get(player.playerId) ?? 0, at));
    }
  }
  const entryWait = (entry: TournamentEntry | null): number => {
    const base = entry?.checkedInAt ? Date.parse(entry.checkedInAt) : Date.parse(input.fallbackSince);
    let since = Number.isFinite(base) ? base : Date.parse(input.fallbackSince);
    if (!entry) return Math.max(0, now - since);
    for (const playerId of entry.playerIds) {
      since = Math.max(since, lastCompletion.get(playerId) ?? 0);
    }
    return Math.max(0, now - since);
  };

  const referencesByMatch = new Map<ID, TournamentMatchReference>();
  const maxRoundByStage = new Map<TournamentStage, number>();
  for (const reference of input.references) {
    if (reference.tournamentId !== input.tournamentId) continue;
    if (reference.matchId !== null) {
      referencesByMatch.set(reference.matchId, reference);
      maxRoundByStage.set(
        reference.stage,
        Math.max(maxRoundByStage.get(reference.stage) ?? 0, reference.round),
      );
    }
  }

  const suggestions: SchedulingSuggestion[] = [];
  for (const match of input.matches) {
    if (match.tournamentId !== input.tournamentId || match.status !== "scheduled") continue;
    const reference = referencesByMatch.get(match.id) ?? null;
    const stage = reference?.stage ?? null;
    const round = reference?.round ?? null;
    const critical =
      stage !== null &&
      ((stage === "final" || stage === "grand-final-reset") ||
        (["winners", "losers", "consolation", "championship"].includes(stage) &&
          round === maxRoundByStage.get(stage)));
    const entryA = entryByPlayerSet.get([...match.sides.A.players.map((player) => player.playerId)].sort().join("|")) ?? null;
    const entryB = entryByPlayerSet.get([...match.sides.B.players.map((player) => player.playerId)].sort().join("|")) ?? null;
    const waitMs = Math.max(entryWait(entryA), entryWait(entryB));
    const unlocksStage = input.references.some(
      (candidate) =>
        candidate.tournamentId === input.tournamentId &&
        candidate.matchId === null &&
        ((candidate.slotA.type === "winner-of" && candidate.slotA.matchId === match.id) ||
          (candidate.slotA.type === "loser-of" && candidate.slotA.matchId === match.id) ||
          (candidate.slotB.type === "winner-of" && candidate.slotB.matchId === match.id) ||
          (candidate.slotB.type === "loser-of" && candidate.slotB.matchId === match.id)),
    );
    const reasons: string[] = [];
    if (critical) reasons.push("Championship-critical");
    reasons.push(`Longest wait ${Math.floor(waitMs / 60_000)}m`);
    if (unlocksStage) reasons.push("Unlocks a bracket node");
    if (stage !== null) reasons.push(`${stage.replace(/-/g, " ")} round ${round ?? "-"}`);
    suggestions.push({
      matchId: match.id,
      stage,
      round,
      label: `${match.sides.A.label} vs ${match.sides.B.label}`,
      critical,
      waitMs,
      unlocksStage,
      reasons,
    });
  }

  return suggestions.sort((a, b) => {
    if (a.critical !== b.critical) return a.critical ? -1 : 1;
    if (a.waitMs !== b.waitMs) return b.waitMs - a.waitMs;
    if (a.unlocksStage !== b.unlocksStage) return a.unlocksStage ? -1 : 1;
    const stageA = a.stage === null ? Number.MAX_SAFE_INTEGER : STAGE_ORDER[a.stage];
    const stageB = b.stage === null ? Number.MAX_SAFE_INTEGER : STAGE_ORDER[b.stage];
    if (stageA !== stageB) return stageA - stageB;
    if ((a.round ?? 0) !== (b.round ?? 0)) return (a.round ?? 0) - (b.round ?? 0);
    return a.matchId.localeCompare(b.matchId);
  });
}
