import { deriveAttendanceBoard, type AttendanceRow } from "../projections/attendance";
import type { ClubDatabase, ID } from "../types";
import { computeRoundCapacity, playersPerMatch } from "./capacity";
import type { MatchmakingCourtState, MatchmakingPlayerState, MatchmakingPool } from "./types";

/**
 * Eligibility pool for a session, reusing the M5 attendance projection so the
 * six attendance states, inactive players and live-match exclusion are not
 * reimplemented here.
 */

function attendanceReason(row: AttendanceRow): string | null {
  if (!row.player) return "Unknown player record";
  if (row.player.status !== "active") return "Inactive player";
  switch (row.participant.status) {
    case "present":
    case "late":
      return null;
    case "sitting-out":
      return "Sitting out";
    case "departed":
      return "Departed";
    case "removed":
      return "Removed from future scheduling";
    case "rostered":
      return "Not checked in (rostered)";
  }
}

export function deriveMatchmakingPool(db: ClubDatabase, sessionId: ID): MatchmakingPool | null {
  const session = db.openPlaySessions.find((candidate) => candidate.id === sessionId);
  if (!session) return null;
  const board = deriveAttendanceBoard(db, sessionId);
  if (!board) return null;

  const courts: MatchmakingCourtState[] = session.courtIds
    .map((courtId) => {
      const court = db.courts.find((candidate) => candidate.id === courtId);
      if (!court) return null;
      const locked = db.matches.find(
        (match) => match.status === "in-progress" && match.courtId === courtId,
      );
      return { courtId, name: court.name, lockedByMatchId: locked?.id ?? null };
    })
    .filter((court): court is MatchmakingCourtState => court !== null);

  const players: MatchmakingPlayerState[] = board.rows
    .map((row) => {
      // Mirror the club-wide invariant: a player in ANY in-progress match
      // (this session, another session, or standalone) is not eligible.
      const activeMatch =
        db.matches.find(
          (match) =>
            match.status === "in-progress" &&
            [...match.sides.A.players, ...match.sides.B.players].some(
              (entry) => entry.playerId === row.participant.playerId,
            ),
        ) ?? null;
      const reason = activeMatch ? "Already in an in-progress match" : attendanceReason(row);
      return {
        playerId: row.participant.playerId,
        playerName: row.playerName,
        divisionId: row.player?.divisionId ?? null,
        rating: row.player?.rating ?? 0,
        participantId: row.participant.id,
        attendance: row.participant.status,
        available: reason === null,
        assignable: row.assignable && activeMatch === null,
        unavailableReason: reason,
        activeMatchId: activeMatch?.id ?? null,
      };
    })
    .sort((a, b) => a.playerName.localeCompare(b.playerName) || a.playerId.localeCompare(b.playerId));

  const availableCourts = courts.filter((court) => court.lockedByMatchId === null);
  const availablePlayers = players.filter((player) => player.assignable);

  return {
    sessionId: session.id,
    sessionName: session.name,
    sessionStatus: session.status,
    paused: board.paused,
    format: session.format,
    playersPerMatch: playersPerMatch(session.format),
    players,
    availablePlayers,
    courts,
    availableCourts,
    roundCapacity: computeRoundCapacity({
      format: session.format,
      courtCount: availableCourts.length,
      playerCount: availablePlayers.length,
      sessionActive: session.status === "active",
      paused: board.paused,
    }),
  };
}
