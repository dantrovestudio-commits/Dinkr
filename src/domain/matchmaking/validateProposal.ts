import type { ClubDatabase, ID } from "../types";
import { playersPerMatch } from "./capacity";
import { deriveMatchmakingPool } from "./eligibility";
import { completedSessionMatchesForPlayer } from "./metrics";
import type {
  MatchmakingProposal,
  ProposalIssue,
  ProposalIssueCode,
  ProposalIssueSeverity,
  ProposalValidation,
} from "./types";

/**
 * Pure dry-run validation of a host-supplied proposal (PRD §7.3, §7.5).
 * It never creates matches, changes attendance, scoring snapshots, queues or
 * sessions, and never persists the proposal.
 */

function toResult(issues: ProposalIssue[]): ProposalValidation {
  const blocking = issues.filter((issue) => issue.severity === "blocking");
  const advisory = issues.filter((issue) => issue.severity === "advisory");
  return { ok: blocking.length === 0, issues, blocking, advisory };
}

export function validateMatchmakingProposal(
  db: ClubDatabase,
  proposal: MatchmakingProposal,
): ProposalValidation {
  const issues: ProposalIssue[] = [];
  const add = (
    code: ProposalIssueCode,
    severity: ProposalIssueSeverity,
    message: string,
    extra: Pick<ProposalIssue, "matchIndex" | "playerId" | "courtId"> = {},
  ) => {
    issues.push({ code, severity, message, ...extra });
  };

  const session = db.openPlaySessions.find((candidate) => candidate.id === proposal.sessionId);
  if (!session) {
    add("session-not-found", "blocking", "The session does not exist.");
    return toResult(issues);
  }
  const pool = deriveMatchmakingPool(db, session.id);
  if (!pool) {
    add("session-not-found", "blocking", "The session could not be read.");
    return toResult(issues);
  }
  if (session.status !== "active") {
    add("session-not-active", "blocking", "The session must be Active to propose matches.");
  }
  if (pool.paused) {
    add("session-paused", "blocking", "The session is paused; resume it before proposing matches.");
  }
  if (proposal.format !== session.format) {
    add("format-mismatch", "blocking", `This session uses ${session.format}; the proposal is ${proposal.format}.`);
  }

  const perSide = playersPerMatch(session.format) / 2;
  const seenPlayers = new Map<ID, number>();
  const seenCourts = new Map<ID, number>();

  proposal.matches.forEach((match, index) => {
    if (match.sideA.length !== perSide) {
      add("wrong-player-count", "blocking", `Match ${index + 1} needs ${perSide} player(s) on side A.`, { matchIndex: index });
    }
    if (match.sideB.length !== perSide) {
      add("wrong-player-count", "blocking", `Match ${index + 1} needs ${perSide} player(s) on side B.`, { matchIndex: index });
    }
    const playerIds = [...match.sideA, ...match.sideB];
    if (new Set(playerIds).size !== playerIds.length) {
      add("duplicate-player-in-match", "blocking", `Match ${index + 1} lists the same player more than once.`, { matchIndex: index });
    }

    for (const playerId of playerIds) {
      if (seenPlayers.has(playerId)) {
        add("player-repeated-in-round", "blocking", "A player can appear in only one match per proposed round.", { matchIndex: index, playerId });
      }
      seenPlayers.set(playerId, index);
      const state = pool.players.find((player) => player.playerId === playerId);
      if (!state) {
        if (db.players.some((player) => player.id === playerId)) {
          add("player-not-rostered", "blocking", "The player is not on this session roster.", { matchIndex: index, playerId });
        } else {
          add("unknown-player", "blocking", "The player does not exist.", { matchIndex: index, playerId });
        }
      } else if (state.activeMatchId !== null) {
        add(
          "player-in-progress-match",
          "blocking",
          `${state.playerName} is already in an in-progress match.`,
          { matchIndex: index, playerId },
        );
      } else if (!state.available) {
        add(
          "player-unavailable",
          "blocking",
          `${state.playerName} is not available${state.unavailableReason ? `: ${state.unavailableReason}` : "."}`,
          { matchIndex: index, playerId },
        );
      }
    }

    if (match.courtId === null) {
      add("court-unassigned", "advisory", `Match ${index + 1} has no court and cannot start until one is assigned.`, { matchIndex: index });
    } else {
      if (seenCourts.has(match.courtId)) {
        add("duplicate-court", "blocking", "A court can appear only once in a proposed round.", { matchIndex: index, courtId: match.courtId });
      }
      seenCourts.set(match.courtId, index);
      const court = pool.courts.find((candidate) => candidate.courtId === match.courtId);
      if (!court) {
        if (db.courts.some((candidate) => candidate.id === match.courtId)) {
          add("court-not-in-session", "blocking", "The court is not assigned to this session.", { matchIndex: index, courtId: match.courtId });
        } else {
          add("unknown-court", "blocking", "The court does not exist.", { matchIndex: index, courtId: match.courtId });
        }
      } else if (court.lockedByMatchId !== null) {
        add("court-unavailable", "blocking", `${court.name} already has a match in progress.`, { matchIndex: index, courtId: match.courtId });
      }
    }
  });

  if (proposal.matches.length * playersPerMatch(session.format) > pool.availablePlayers.length) {
    add("insufficient-players", "blocking", "There are not enough available players for this many matches.");
  }
  const assignedCourts = proposal.matches.filter((match) => match.courtId !== null).length;
  if (assignedCourts > pool.availableCourts.length) {
    add("insufficient-courts", "blocking", "There are not enough free courts for the courts assigned in this proposal.");
  }

  if (session.maxGamesPerPlayer !== null) {
    for (const playerId of new Set(seenPlayers.keys())) {
      const played = completedSessionMatchesForPlayer(db, session.id, playerId).length;
      if (played >= session.maxGamesPerPlayer) {
        const name = db.players.find((player) => player.id === playerId)?.fullName ?? playerId;
        add(
          "max-games-reached",
          "advisory",
          `${name} has reached the configured maximum games (${played}/${session.maxGamesPerPlayer}). Hard or soft behavior is unresolved in §18.2.`,
          { playerId },
        );
      }
    }
  }

  return toResult(issues);
}
