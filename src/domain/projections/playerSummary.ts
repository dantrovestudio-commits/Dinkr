import {
  activeInitialAssessments,
  chronologicalApplications,
  currentInitialAssessment,
  hasMatchBasedApplications,
  isReversed,
} from "../playerLedger";
import { classificationForEligibleMatchCount, type RatingClassification } from "../overview";
import type { ClubDatabase, Division, ID, Match, Player, RatingApplication } from "../types";

/**
 * Pure player projections. Everything here is derived from canonical records;
 * nothing is persisted as a trusted counter.
 */

export interface PlayerMatchEntry {
  match: Match;
  side: "A" | "B" | null;
  partnerNames: string[];
  opponentNames: string[];
  /** Only for completed matches; never inferred for scheduled/in-progress/void. */
  result: "win" | "loss" | null;
}

export interface PlayerRatingHistoryEntry {
  application: RatingApplication;
  reversed: boolean;
  isCurrentBaseline: boolean;
}

export interface PlayerSummary {
  player: Player;
  division: Division | null;
  classification: RatingClassification;
  eligibleMatchCount: number;
  wins: number;
  losses: number;
  matchHistory: PlayerMatchEntry[];
  ratingHistory: PlayerRatingHistoryEntry[];
  currentBaseline: RatingApplication | null;
  canReassess: boolean;
  reassessBlockedReason: string | null;
  canReverseCurrentAssessment: boolean;
  reverseBlockedReason: string | null;
}

function sidesOf(match: Match, playerId: ID): "A" | "B" | null {
  if (match.sides.A.players.some((p) => p.playerId === playerId)) return "A";
  if (match.sides.B.players.some((p) => p.playerId === playerId)) return "B";
  return null;
}

function namesOf(match: Match, side: "A" | "B" | null): string[] {
  if (!side) return [];
  return match.sides[side].players.map((p) => p.name);
}

function matchTime(match: Match): string {
  return match.completedAt ?? match.startedAt ?? match.createdAt;
}

/** Active players only: inactive players are excluded from new selection workflows. */
export function isPlayerAvailableForSelection(player: Player): boolean {
  return player.status === "active";
}

export function availablePlayers(db: ClubDatabase): Player[] {
  return db.players
    .filter(isPlayerAvailableForSelection)
    .slice()
    .sort((a, b) => a.fullName.localeCompare(b.fullName));
}

export function derivePlayerSummary(db: ClubDatabase, playerId: ID): PlayerSummary | null {
  const player = db.players.find((candidate) => candidate.id === playerId);
  if (!player) return null;

  const division = db.settings.divisions.find((d) => d.id === player.divisionId) ?? null;

  const involving = db.matches
    .filter((match) => sidesOf(match, playerId) !== null)
    .slice()
    .sort((a, b) => matchTime(b).localeCompare(matchTime(a)));

  let eligibleMatchCount = 0;
  let wins = 0;
  let losses = 0;
  const matchHistory: PlayerMatchEntry[] = involving.map((match) => {
    const side = sidesOf(match, playerId);
    const completed = match.status === "completed";
    if (completed) {
      if (match.ratingEligibility.eligible) eligibleMatchCount += 1;
      if (match.winner !== null && side !== null) {
        if (match.winner === side) wins += 1;
        else losses += 1;
      }
    }
    return {
      match,
      side,
      partnerNames: side
        ? match.sides[side].players.filter((p) => p.playerId !== playerId).map((p) => p.name)
        : [],
      opponentNames: namesOf(match, side === "A" ? "B" : side === "B" ? "A" : null),
      result: completed && match.winner !== null && side !== null ? (match.winner === side ? "win" : "loss") : null,
    };
  });

  const currentBaseline = currentInitialAssessment(db, playerId);
  const ratingHistory: PlayerRatingHistoryEntry[] = chronologicalApplications(db, playerId)
    .slice()
    .reverse()
    .map((application) => ({
      application,
      reversed: isReversed(db, application.id),
      isCurrentBaseline: application.id === currentBaseline?.id,
    }));

  const matchBased = hasMatchBasedApplications(db, playerId);
  const baselines = activeInitialAssessments(db, playerId);
  const reassessBlockedReason = matchBased
    ? "This player has match-based rating history. Reassessment is blocked until rating replay is available."
    : null;
  const reverseBlockedReason = matchBased
    ? "Match-based rating history depends on this baseline. Reversal is blocked until rating replay is available."
    : baselines.length < 2
      ? "The only assessment baseline cannot be reversed."
      : null;

  return {
    player,
    division,
    classification: classificationForEligibleMatchCount(eligibleMatchCount),
    eligibleMatchCount,
    wins,
    losses,
    matchHistory,
    ratingHistory,
    currentBaseline,
    canReassess: reassessBlockedReason === null,
    reassessBlockedReason,
    canReverseCurrentAssessment: reverseBlockedReason === null && currentBaseline !== null,
    reverseBlockedReason,
  };
}
