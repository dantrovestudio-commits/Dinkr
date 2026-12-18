import type { ClubDatabase, ID } from "../types";
import { deriveMatchmakingPool } from "./eligibility";
import { derivePriorityMetrics } from "./metrics";
import type { MatchmakingReadiness } from "./types";

/**
 * Read-only readiness data for the session UI. It reports facts and blockers;
 * it never selects players or produces a pairing.
 */
export function deriveMatchmakingReadiness(
  db: ClubDatabase,
  sessionId: ID,
  now: Date,
): MatchmakingReadiness | null {
  const pool = deriveMatchmakingPool(db, sessionId);
  if (!pool) return null;
  const metrics = derivePriorityMetrics(db, sessionId, now);
  if (!metrics) return null;

  const blockedReasons: string[] = [];
  if (pool.sessionStatus !== "active") blockedReasons.push("The session is not Active.");
  if (pool.paused) blockedReasons.push("The session is paused.");
  if (pool.availableCourts.length === 0) blockedReasons.push("No court is currently free.");
  if (pool.availablePlayers.length < pool.playersPerMatch) {
    blockedReasons.push(`At least ${pool.playersPerMatch} available players are needed.`);
  }

  return {
    pool,
    metrics: metrics.players,
    maxGamesPerPlayer: metrics.maxGamesPerPlayer,
    blockedReasons,
    notComputable: metrics.notComputable,
  };
}
