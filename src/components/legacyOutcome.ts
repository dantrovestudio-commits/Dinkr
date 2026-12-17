import type { GameResult, TeamId } from "../data";
import type { LiveCore as Core } from "../storage";

export interface EarlyEndOutcome {
  winner: TeamId;
  games: GameResult[];
}

/**
 * Pure derivation of the early-end outcome for the transitional legacy match.
 * Extracted so the first finish attempt and every retry use the exact same
 * winner and partial-game data (L-4). This intentionally preserves the
 * existing legacy early-end semantics; scoring rules are a Phase 3 concern.
 */
export function computeEarlyEndOutcome(
  core: Pick<Core, "a" | "b" | "gamesWonA" | "gamesWonB" | "gameResults">,
  pendingWinner: TeamId | null,
  matchWinner: TeamId | null,
): EarlyEndOutcome {
  const winner: TeamId =
    core.gamesWonA !== core.gamesWonB
      ? core.gamesWonA > core.gamesWonB
        ? "A"
        : "B"
      : core.a >= core.b
        ? "A"
        : "B";
  const games: GameResult[] =
    pendingWinner || matchWinner || core.a + core.b === 0
      ? [...core.gameResults]
      : [...core.gameResults, { a: core.a, b: core.b, winner }];
  return { winner, games };
}

/** A legacy match is finished when it was decided or ended early. */
export function isLegacyMatchFinished(state: {
  matchWinner: TeamId | null;
  endedEarly: boolean;
}): boolean {
  return state.matchWinner !== null || state.endedEarly;
}
