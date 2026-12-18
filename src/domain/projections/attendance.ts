import {
  allowedAttendanceTransitions,
  attendanceTransitionRequiresReason,
} from "../commands/attendance";
import { isSessionPaused } from "../openPlayState";
import type {
  ClubDatabase,
  ID,
  Match,
  Player,
  SessionParticipant,
  SessionParticipantStatus,
} from "../types";

/**
 * Attendance availability projection (PRD §6.3, §6.4).
 *
 * Availability is derived, never stored:
 * - present and late are available (owner decision),
 * - sitting-out is temporarily unavailable,
 * - rostered, departed and removed are unavailable,
 * - inactive players are never available,
 * - a player already in an in-progress match is not assignable to another.
 *
 * Assignment additionally requires an Active, non-paused session.
 */

export type AttendanceAvailability = "available" | "unavailable";

export interface AttendanceRow {
  participant: SessionParticipant;
  player: Player | null;
  playerName: string;
  divisionName: string | null;
  availability: AttendanceAvailability;
  /** True only when a new match assignment is currently allowed. */
  assignable: boolean;
  activeMatch: Match | null;
  allowedTransitions: SessionParticipantStatus[];
  transitionsRequiringReason: SessionParticipantStatus[];
}

export interface AttendanceBoard {
  sessionId: ID;
  paused: boolean;
  sessionActive: boolean;
  readOnly: boolean;
  rows: AttendanceRow[];
  counts: Record<SessionParticipantStatus, number>;
  availableCount: number;
  assignableCount: number;
  playingCount: number;
}

export function attendanceAvailability(
  status: SessionParticipantStatus,
  player: Player | null,
): AttendanceAvailability {
  if (!player || player.status !== "active") return "unavailable";
  return status === "present" || status === "late" ? "available" : "unavailable";
}

function emptyCounts(): Record<SessionParticipantStatus, number> {
  return { rostered: 0, present: 0, late: 0, "sitting-out": 0, departed: 0, removed: 0 };
}

export function deriveAttendanceBoard(db: ClubDatabase, sessionId: ID): AttendanceBoard | null {
  const session = db.openPlaySessions.find((candidate) => candidate.id === sessionId);
  if (!session) return null;

  const paused = isSessionPaused(db, sessionId);
  const sessionActive = session.status === "active";
  const readOnly = session.status === "completed" || session.status === "cancelled";
  const sessionMatches = db.matches.filter((match) => match.sessionId === sessionId);

  const rows: AttendanceRow[] = db.sessionParticipants
    .filter((participant) => participant.sessionId === sessionId)
    .map((participant) => {
      const player = db.players.find((candidate) => candidate.id === participant.playerId) ?? null;
      const activeMatch =
        sessionMatches.find(
          (match) =>
            match.status === "in-progress" &&
            [...match.sides.A.players, ...match.sides.B.players].some(
              (entry) => entry.playerId === participant.playerId,
            ),
        ) ?? null;
      const availability = attendanceAvailability(participant.status, player);
      const transitions = readOnly ? [] : allowedAttendanceTransitions(participant.status);
      return {
        participant,
        player,
        playerName: player?.fullName ?? `Unknown player ${participant.playerId}`,
        divisionName: player
          ? (db.settings.divisions.find((division) => division.id === player.divisionId)?.name ?? null)
          : null,
        availability,
        assignable:
          availability === "available" && activeMatch === null && sessionActive && !paused,
        activeMatch,
        allowedTransitions: transitions,
        transitionsRequiringReason: transitions.filter((target) =>
          attendanceTransitionRequiresReason(participant.status, target),
        ),
      };
    })
    .sort((a, b) => a.playerName.localeCompare(b.playerName));

  const counts = emptyCounts();
  for (const row of rows) counts[row.participant.status] += 1;

  return {
    sessionId,
    paused,
    sessionActive,
    readOnly,
    rows,
    counts,
    availableCount: rows.filter((row) => row.availability === "available").length,
    assignableCount: rows.filter((row) => row.assignable).length,
    playingCount: rows.filter((row) => row.activeMatch !== null).length,
  };
}
