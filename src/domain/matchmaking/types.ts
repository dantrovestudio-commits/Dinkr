import type {
  ID,
  MatchFormat,
  OpenPlaySessionStatus,
  SessionParticipantStatus,
} from "../types";

/**
 * Matchmaking readiness types (PRD §7.1–7.6).
 *
 * This module deliberately contains no selection algorithm, weights or
 * coefficients: §18.2 blocks the production matchmaking policy. It defines
 * testable input/output structures for eligibility, raw priority data and
 * dry-run validation of host-supplied proposals.
 */

export type ProposalIssueSeverity = "blocking" | "advisory";

export type ProposalIssueCode =
  | "session-not-found"
  | "session-not-active"
  | "session-paused"
  | "format-mismatch"
  | "wrong-player-count"
  | "duplicate-player-in-match"
  | "player-repeated-in-round"
  | "unknown-player"
  | "player-not-rostered"
  | "player-unavailable"
  | "player-in-progress-match"
  | "unknown-court"
  | "court-not-in-session"
  | "court-unavailable"
  | "duplicate-court"
  | "court-unassigned"
  | "insufficient-players"
  | "insufficient-courts"
  | "max-games-reached";

export interface ProposalIssue {
  code: ProposalIssueCode;
  severity: ProposalIssueSeverity;
  message: string;
  matchIndex?: number;
  playerId?: ID;
  courtId?: ID;
}

export interface MatchmakingPlayerState {
  playerId: ID;
  playerName: string;
  divisionId: ID | null;
  rating: number;
  participantId: ID;
  attendance: SessionParticipantStatus;
  /** Player-level availability: attendance, active player, not already in a match. */
  available: boolean;
  /** Also requires an Active, unpaused session. */
  assignable: boolean;
  unavailableReason: string | null;
  activeMatchId: ID | null;
}

export interface MatchmakingCourtState {
  courtId: ID;
  name: string;
  lockedByMatchId: ID | null;
}

export interface MatchmakingPool {
  sessionId: ID;
  sessionName: string;
  sessionStatus: OpenPlaySessionStatus;
  paused: boolean;
  format: MatchFormat;
  playersPerMatch: number;
  players: MatchmakingPlayerState[];
  /** Players who can be assigned right now (session active and unpaused). */
  availablePlayers: MatchmakingPlayerState[];
  courts: MatchmakingCourtState[];
  availableCourts: MatchmakingCourtState[];
  /** min(free courts, floor(assignable players / players per match)), or 0. */
  roundCapacity: number;
}

export interface PlayerCount {
  playerId: ID;
  playerName: string;
  count: number;
}

export interface PlayerPriorityMetrics {
  playerId: ID;
  playerName: string;
  completedMatches: number;
  gamesPlayed: number;
  gamesWon: number;
  matchWins: number;
  matchLosses: number;
  lastCompletedAt: string | null;
  /** Both candidate PRD §7.6 definitions are exposed; neither is chosen. */
  waitingSinceArrivalMs: number | null;
  waitingSinceLastMatchMs: number | null;
  partnerCounts: PlayerCount[];
  opponentCounts: PlayerCount[];
  maxGamesReached: boolean;
  /** Null until a persisted round history exists. */
  consecutiveSitOuts: null;
}

export interface PriorityMetricsResult {
  players: PlayerPriorityMetrics[];
  maxGamesPerPlayer: number | null;
  notComputable: string[];
}

export interface ProposedMatch {
  courtId: ID | null;
  sideA: ID[];
  sideB: ID[];
}

/** Host-supplied only; no automatic generator exists. */
export interface MatchmakingProposal {
  sessionId: ID;
  format: MatchFormat;
  matches: ProposedMatch[];
}

export interface ProposalValidation {
  ok: boolean;
  issues: ProposalIssue[];
  blocking: ProposalIssue[];
  advisory: ProposalIssue[];
}

export interface MatchmakingReadiness {
  pool: MatchmakingPool;
  metrics: PlayerPriorityMetrics[];
  maxGamesPerPlayer: number | null;
  blockedReasons: string[];
  notComputable: string[];
}

export const MATCHMAKING_POLICY_NOTE =
  "Automatic matchmaking is not enabled: PRD §18.2 requires owner approval of maximum-games behavior, waiting-time definition, priority weighting, rest rules, tie-breaks, manual overrides and singles/mixed-format policy. No pairing is generated.";

export const MATCHMAKING_NOT_COMPUTABLE: string[] = [
  "Consecutive sit-outs: no persisted round history exists yet.",
  "Waiting-time ranking: the PRD has not chosen between arrival time and last completed match.",
  "Hard or soft maximum-games enforcement: unresolved in §18.2.",
  "Team-balance ranking: the official rating formula is unresolved in §18.1.",
  "Priority order, weights and tie-breaks: unresolved in §18.2.",
];
