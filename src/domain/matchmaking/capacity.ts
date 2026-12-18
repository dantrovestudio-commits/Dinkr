import type { MatchFormat } from "../types";

/** PRD §7.3: singles needs two players, doubles four. */
export function playersPerMatch(format: MatchFormat): number {
  return format === "singles" ? 2 : 4;
}

export interface RoundCapacityInput {
  format: MatchFormat;
  courtCount: number;
  playerCount: number;
  sessionActive: boolean;
  paused: boolean;
}

/**
 * Deterministic capacity of one round: min(free courts, whole matches the
 * available players can fill). A non-active or paused session has capacity 0.
 */
export function computeRoundCapacity(input: RoundCapacityInput): number {
  if (!input.sessionActive || input.paused) return 0;
  const courts = Math.max(0, Math.floor(input.courtCount));
  const matchSlots = Math.floor(Math.max(0, input.playerCount) / playersPerMatch(input.format));
  return Math.min(courts, matchSlots);
}
