import { SEEDING_ALGORITHM_VERSION, type TournamentSeedDraw } from "../types";

/**
 * Pure, deterministic tournament format generators (Addendum §18.5–§18.8,
 * P-1–P-6, SW-1–SW-3). No React, storage or clock access: callers supply the
 * drawn seed and the already-derived rating facts.
 */

// ————— Deterministic draw (P-2) —————

/**
 * Reference Mulberry32 generator, 32-bit wrapping semantics:
 * state += 0x6D2B79F5; t = state;
 * t = ((t XOR t>>>15) * (t OR 1)); t = t XOR ((t + (t>>>7)*(t OR 61)));
 * output = t XOR t>>>14.
 */
export function mulberry32Uint32(drawSeed: number): () => number {
  let state = drawSeed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1) >>> 0;
    t = (t ^ ((t + Math.imul(t >>> 7, t | 61)) >>> 0)) >>> 0;
    return (t ^ (t >>> 14)) >>> 0;
  };
}

/**
 * One raw draw per unseeded entrant in canonical entry-ID order, then sorted
 * by draw value ascending with entry ID only for exact ties.
 */
export function drawSeededOrder(
  entryIds: readonly string[],
  drawSeed: number,
): { rawDraws: TournamentSeedDraw[]; order: string[] } {
  const next = mulberry32Uint32(drawSeed);
  const rawDraws = [...entryIds]
    .sort((a, b) => a.localeCompare(b))
    .map((entryId) => ({ entryId, value: next() }));
  const order = [...rawDraws]
    .sort((a, b) => a.value - b.value || a.entryId.localeCompare(b.entryId))
    .map((draw) => draw.entryId);
  return { rawDraws, order };
}

// ————— Seeding order (P-1) —————

export interface SeedingFacts {
  entryId: string;
  /** Host-assigned manual seed; lower is stronger. */
  manualSeed: number | null;
  /** Current official rating (doubles: team average). */
  rating: number;
  /** Eligible completed matches (doubles: sum of partners). */
  eligibleCount: number;
}

/**
 * Manual seeds first (ascending), then rating descending, eligible count
 * descending, then the deterministic draw. Names never participate.
 */
export function orderEntriesForSeeding(
  facts: readonly SeedingFacts[],
  drawSeed: number,
): { order: string[]; rawDraws: TournamentSeedDraw[] } {
  const manual = facts
    .filter((entry) => entry.manualSeed !== null)
    .sort((a, b) => (a.manualSeed ?? 0) - (b.manualSeed ?? 0) || a.entryId.localeCompare(b.entryId));
  const manualIds = new Set(manual.map((entry) => entry.entryId));
  const unseeded = facts.filter((entry) => !manualIds.has(entry.entryId));
  const draw = drawSeededOrder(unseeded.map((entry) => entry.entryId), drawSeed);
  const drawRank = new Map(draw.order.map((entryId, index) => [entryId, index]));
  const orderedUnseeded = [...unseeded].sort(
    (a, b) =>
      b.rating - a.rating ||
      b.eligibleCount - a.eligibleCount ||
      (drawRank.get(a.entryId) ?? 0) - (drawRank.get(b.entryId) ?? 0),
  );
  return {
    order: [...manual.map((entry) => entry.entryId), ...orderedUnseeded.map((entry) => entry.entryId)],
    rawDraws: draw.rawDraws,
  };
}

// ————— Pool sizing and snake allocation (P-3) —————

export function poolSizesFor(entrantCount: number): number[] {
  if (!Number.isInteger(entrantCount) || entrantCount < 0) throw new Error("Entrant count must be a non-negative integer.");
  if (entrantCount === 0) return [];
  if (entrantCount <= 4) return [entrantCount];
  if (entrantCount === 5) return [3, 2];
  const poolCount = Math.floor(entrantCount / 3);
  const base = Math.floor(entrantCount / poolCount);
  const remainder = entrantCount % poolCount;
  return Array.from({ length: poolCount }, (_, index) => (index < remainder ? base + 1 : base));
}

/** Seeds in rank order through pools P1..Pk, then Pk..P1, alternating passes. */
export function snakeAllocate(orderedEntryIds: readonly string[], sizes: readonly number[]): string[][] {
  const total = sizes.reduce((sum, size) => sum + size, 0);
  if (orderedEntryIds.length !== total) {
    throw new Error(`Expected ${total} entrants for the pool sizes, received ${orderedEntryIds.length}.`);
  }
  const pools: string[][] = sizes.map(() => []);
  let direction = 1;
  let index = 0;
  let cursor = 0;
  while (index < orderedEntryIds.length) {
    const poolIndex = direction === 1 ? cursor : sizes.length - 1 - cursor;
    if (pools[poolIndex].length < sizes[poolIndex]) {
      pools[poolIndex].push(orderedEntryIds[index]);
      index += 1;
    }
    cursor += 1;
    if (cursor === sizes.length) {
      cursor = 0;
      direction = -direction;
    }
  }
  return pools;
}

// ————— Single elimination (P-6) —————

export function bracketSizeFor(entrantCount: number): number {
  if (entrantCount <= 1) return 1;
  let size = 1;
  while (size < entrantCount) size *= 2;
  return size;
}

/** Canonical seed-to-slot order: order(1)=[1]; each s becomes [s, 2M+1-s]. */
export function canonicalSeedOrder(size: number): number[] {
  if (size < 1 || (size & (size - 1)) !== 0) throw new Error("Bracket size must be a power of two.");
  let order = [1];
  while (order.length < size) {
    const nextSize = order.length * 2;
    order = order.flatMap((seed) => [seed, nextSize + 1 - seed]);
  }
  return order;
}

export interface BracketSlot {
  seed: number;
  entryId: string | null;
  bye: boolean;
}

export interface FirstRoundPairing {
  slotA: BracketSlot;
  slotB: BracketSlot;
  /** Both slots empty: the pairing produces nothing. */
  empty: boolean;
  /** Exactly one entrant: an explicit bye, never a played match. */
  byeEntryId: string | null;
}

/**
 * First-round pairings in canonical order. Seeds above the entrant count are
 * empty bye slots; a bye advances the entrant without creating a match.
 */
export function firstRoundPairings(orderedEntryIds: readonly string[]): FirstRoundPairing[] {
  const size = bracketSizeFor(orderedEntryIds.length);
  const seeds = canonicalSeedOrder(size);
  const slotFor = (seed: number): BracketSlot => {
    const entryId = seed <= orderedEntryIds.length ? orderedEntryIds[seed - 1] : null;
    return { seed, entryId, bye: seed > orderedEntryIds.length };
  };
  const pairings: FirstRoundPairing[] = [];
  for (let index = 0; index < seeds.length; index += 2) {
    const slotA = slotFor(seeds[index]);
    const slotB = slotFor(seeds[index + 1]);
    const entrants = [slotA, slotB].filter((slot) => slot.entryId !== null);
    pairings.push({
      slotA,
      slotB,
      empty: entrants.length === 0,
      byeEntryId: entrants.length === 1 ? entrants[0].entryId : null,
    });
  }
  return pairings;
}

// ————— Swiss (SW-1–SW-3) —————

export function swissDefaultRounds(participantCount: number): number {
  if (participantCount <= 1) return 0;
  if (participantCount === 2) return 1;
  return Math.max(3, Math.ceil(Math.log2(participantCount)));
}

/**
 * Deterministic pairing: the bye goes to the lowest-ranked participant with
 * no prior bye (then fewest byes); remaining players are paired minimizing
 * repeat opponents first, then the sum of rank distances, with a bounded
 * exhaustive search over ranked order.
 */
export function swissPairings(
  rankedIds: readonly string[],
  priorOpponents: ReadonlyMap<string, ReadonlySet<string>>,
  byeCounts: ReadonlyMap<string, number> = new Map(),
): { pairs: Array<[string, string]>; bye: string | null } {
  const players = [...rankedIds];
  let bye: string | null = null;
  if (players.length % 2 === 1) {
    const withoutBye = players.filter((id) => (byeCounts.get(id) ?? 0) === 0);
    const pool = withoutBye.length > 0 ? withoutBye : players;
    bye = pool[pool.length - 1];
    players.splice(players.indexOf(bye), 1);
  }

  const rankIndex = new Map(rankedIds.map((id, index) => [id, index]));
  const repeatCount = (a: string, b: string) => (priorOpponents.get(a)?.has(b) ? 1 : 0);
  let best: { pairs: Array<[string, string]>; repeats: number; distance: number } | null = null;
  let nodes = 0;

  const search = (remaining: string[], pairs: Array<[string, string]>, repeats: number, distance: number) => {
    nodes += 1;
    if (best !== null && (repeats > best.repeats || (repeats === best.repeats && distance >= best.distance))) return;
    if (nodes > 200_000) return;
    if (remaining.length === 0) {
      best = { pairs: [...pairs], repeats, distance };
      return;
    }
    const first = remaining[0];
    for (let index = 1; index < remaining.length; index += 1) {
      const opponent = remaining[index];
      const rest = remaining.filter((_, i) => i !== 0 && i !== index);
      pairs.push([first, opponent]);
      search(
        rest,
        pairs,
        repeats + repeatCount(first, opponent),
        distance + Math.abs((rankIndex.get(first) ?? 0) - (rankIndex.get(opponent) ?? 0)),
      );
      pairs.pop();
      if (nodes > 200_000) return;
    }
  };
  search(players, [], 0, 0);
  const chosen = best as { pairs: Array<[string, string]>; repeats: number; distance: number } | null;
  // Higher-ranked participant is Side A for deterministic display.
  const pairs: Array<[string, string]> = (chosen?.pairs ?? []).map(([a, b]) =>
    (rankIndex.get(a) ?? 0) <= (rankIndex.get(b) ?? 0) ? [a, b] : [b, a],
  );
  return { pairs, bye };
}

// ————— Standings (P-5 / §18.8 D) —————

export interface StandingsRow {
  entryId: string;
  wins: number;
  pointDifferential: number;
  pointsScored: number;
  /** Opponents' cumulative tournament points (Swiss). */
  opponentsPoints?: number;
  seed?: number | null;
  /** Head-to-head winner map: headToHead.get(a)?.has(b) means a beat b. */
  headToHeadWins?: Set<string>;
}

export interface StandingsResult {
  ordered: string[];
  /** Groups that remain exactly tied; never auto-ordered by name/ID/seed. */
  unresolvedTies: string[][];
}

function compareRows(a: StandingsRow, b: StandingsRow, tiedCount: number): number {
  const wins = b.wins - a.wins;
  if (wins !== 0) return wins;
  if (tiedCount === 2) {
    if (a.headToHeadWins?.has(b.entryId)) return -1;
    if (b.headToHeadWins?.has(a.entryId)) return 1;
  }
  const differential = b.pointDifferential - a.pointDifferential;
  if (differential !== 0) return differential;
  const points = b.pointsScored - a.pointsScored;
  if (points !== 0) return points;
  const opponents = (b.opponentsPoints ?? 0) - (a.opponentsPoints ?? 0);
  if (opponents !== 0) return opponents;
  return 0;
}

/**
 * Orders by wins, head-to-head only for exactly two tied rows, point
 * differential, points scored, then (Swiss) opponents' points. A remaining
 * tie is reported for host resolution, never broken by seed/name/ID.
 */
export function orderStandings(rows: readonly StandingsRow[]): StandingsResult {
  const sorted = [...rows].sort((a, b) => {
    // Determine the tied group size by primary key before applying H2H.
    const tiedCount = rows.filter((row) => row.wins === a.wins && row.wins === b.wins).length;
    return compareRows(a, b, tiedCount) || a.entryId.localeCompare(b.entryId); // ID only for deterministic presentation
  });
  const unresolvedTies: string[][] = [];
  let index = 0;
  while (index < sorted.length) {
    const row = sorted[index];
    let end = index + 1;
    while (end < sorted.length && compareRows(row, sorted[end], Number.MAX_SAFE_INTEGER) === 0) end += 1;
    if (end - index > 1) unresolvedTies.push(sorted.slice(index, end).map((candidate) => candidate.entryId));
    index = end;
  }
  return { ordered: sorted.map((row) => row.entryId), unresolvedTies };
}

export const SEEDING_ALGORITHM = SEEDING_ALGORITHM_VERSION;
