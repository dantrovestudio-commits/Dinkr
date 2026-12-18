import type {
  ClubDatabase,
  ID,
  SessionParticipant,
  SessionParticipantStatus,
} from "../types";
import {
  commandFailed,
  commandIssue,
  type CommandContext,
  type CommandResult,
} from "./result";
import { auditEntry as audit, commitDatabase as commit, unchangedDatabase as unchanged } from "./helpers";

/**
 * Attendance commands for an Open Play session (PRD Â§6.3, Â§6.5, Â§13.2).
 *
 * The six states are exactly the PRD's: rostered, present, late, sitting-out,
 * departed, removed. Commands never touch matches, live snapshots or ratings;
 * a departure of a player in an in-progress match leaves that match intact.
 * Availability for future assignment is a projection concern (M5.2.2), not
 * implemented here.
 */

export const ATTENDANCE_STATUSES: readonly SessionParticipantStatus[] = [
  "rostered",
  "present",
  "late",
  "sitting-out",
  "departed",
  "removed",
];

/**
 * Transitions derived from the PRD operations (mark present, late arrival,
 * sit out / return, depart, remove) plus the approved corrections. Anything
 * not listed is rejected rather than guessed.
 */
const ATTENDANCE_TRANSITIONS: Record<SessionParticipantStatus, SessionParticipantStatus[]> = {
  rostered: ["present", "late", "removed"],
  present: ["sitting-out", "departed", "removed"],
  late: ["present", "departed", "removed"],
  "sitting-out": ["present", "departed", "removed"],
  departed: ["present"],
  removed: ["rostered"],
};

/** Approved corrective transitions require an explicit host reason. */
const REASON_REQUIRED: ReadonlyArray<`${SessionParticipantStatus}->${SessionParticipantStatus}`> = [
  "departed->present",
  "removed->rostered",
];

export function allowedAttendanceTransitions(from: SessionParticipantStatus): SessionParticipantStatus[] {
  return [...ATTENDANCE_TRANSITIONS[from]];
}

export function attendanceTransitionRequiresReason(
  from: SessionParticipantStatus,
  to: SessionParticipantStatus,
): boolean {
  return REASON_REQUIRED.includes(`${from}->${to}`);
}

function sessionIsOpen(
  db: ClubDatabase,
  sessionId: ID,
): { ok: false; issues: ReturnType<typeof commandIssue>[] } | null {
  const session = db.openPlaySessions.find((candidate) => candidate.id === sessionId);
  if (!session) return { ok: false, issues: [commandIssue("sessionId", "Unknown Open Play session.")] };
  if (session.status === "completed" || session.status === "cancelled") {
    return {
      ok: false,
      issues: [commandIssue("sessionId", `A ${session.status} session cannot change its roster or attendance.`)],
    };
  }
  return null;
}

export function addSessionParticipant(
  db: ClubDatabase,
  input: { sessionId: ID; playerId: ID },
  ctx: CommandContext,
): CommandResult<ID> {
  const sessionError = sessionIsOpen(db, input.sessionId);
  if (sessionError) return sessionError;
  const player = db.players.find((candidate) => candidate.id === input.playerId);
  if (!player) return commandFailed([commandIssue("playerId", "Unknown player.")]);
  if (player.status !== "active") {
    return commandFailed([
      commandIssue("playerId", `"${player.fullName}" is inactive and cannot be rostered for a new session.`),
    ]);
  }
  const existing = db.sessionParticipants.find(
    (participant) => participant.sessionId === input.sessionId && participant.playerId === input.playerId,
  );
  if (existing) {
    return commandFailed([
      commandIssue(
        "playerId",
        `"${player.fullName}" is already on this roster (${existing.status}). Use an attendance correction instead of adding a duplicate.`,
      ),
    ]);
  }

  const participant: SessionParticipant = {
    id: ctx.createId(),
    sessionId: input.sessionId,
    playerId: input.playerId,
    status: "rostered",
    arrivedAt: null,
    lastAvailableAt: null,
    departedAt: null,
    notes: "",
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
  const session = db.openPlaySessions.find((candidate) => candidate.id === input.sessionId)!;
  const next: ClubDatabase = { ...db, sessionParticipants: [...db.sessionParticipants, participant] };
  return commit(next, participant.id, [
    audit(
      ctx,
      "attendance.add",
      "session-participant",
      participant.id,
      `${player.fullName} added to "${session.name}" as rostered.`,
      null,
      "rostered",
    ),
  ]);
}

function timestampsFor(
  participant: SessionParticipant,
  nextStatus: SessionParticipantStatus,
  now: string,
): Pick<SessionParticipant, "arrivedAt" | "lastAvailableAt" | "departedAt"> {
  switch (nextStatus) {
    case "present":
    case "late":
      // Arrival is recorded once; availability refreshes on every on-site state.
      return {
        arrivedAt: participant.arrivedAt ?? now,
        lastAvailableAt: now,
        departedAt: null,
      };
    case "sitting-out":
      return {
        arrivedAt: participant.arrivedAt,
        lastAvailableAt: now,
        departedAt: participant.departedAt,
      };
    case "departed":
      return {
        arrivedAt: participant.arrivedAt,
        lastAvailableAt: participant.lastAvailableAt,
        departedAt: now,
      };
    case "removed":
      return {
        arrivedAt: participant.arrivedAt,
        lastAvailableAt: participant.lastAvailableAt,
        departedAt: participant.departedAt,
      };
    case "rostered":
      // Explicit correction back onto the roster; the departure remains in the audit log.
      return {
        arrivedAt: participant.arrivedAt,
        lastAvailableAt: participant.lastAvailableAt,
        departedAt: null,
      };
  }
}

export function setSessionParticipantStatus(
  db: ClubDatabase,
  input: { participantId: ID; status: SessionParticipantStatus; reason?: string },
  ctx: CommandContext,
): CommandResult {
  const participant = db.sessionParticipants.find((candidate) => candidate.id === input.participantId);
  if (!participant) return commandFailed([commandIssue("participantId", "Unknown session participant.")]);
  const sessionError = sessionIsOpen(db, participant.sessionId);
  if (sessionError) return sessionError;
  if (!ATTENDANCE_STATUSES.includes(input.status)) {
    return commandFailed([commandIssue("status", "Unknown attendance status.")]);
  }
  const previous = participant.status;
  if (previous === input.status) return unchanged(db, undefined);
  if (!ATTENDANCE_TRANSITIONS[previous].includes(input.status)) {
    return commandFailed([
      commandIssue("status", `Attendance cannot change from ${previous} to ${input.status}.`),
    ]);
  }
  const reason = input.reason?.trim() ?? "";
  if (attendanceTransitionRequiresReason(previous, input.status) && !reason) {
    return commandFailed([
      commandIssue("reason", `A reason is required to correct attendance from ${previous} to ${input.status}.`),
    ]);
  }

  const player = db.players.find((candidate) => candidate.id === participant.playerId);
  const session = db.openPlaySessions.find((candidate) => candidate.id === participant.sessionId)!;
  const updated: SessionParticipant = {
    ...participant,
    status: input.status,
    ...timestampsFor(participant, input.status, ctx.now),
    updatedAt: ctx.now,
  };
  const next: ClubDatabase = {
    ...db,
    sessionParticipants: db.sessionParticipants.map((candidate) =>
      candidate.id === participant.id ? updated : candidate,
    ),
  };
  const summary = `${player?.fullName ?? participant.playerId} attendance in "${session.name}": ${previous} â†’ ${input.status}${
    reason ? ` (${reason})` : ""
  }.`;
  return commit(next, undefined, [
    audit(ctx, "attendance.status-change", "session-participant", participant.id, summary, previous, input.status),
  ]);
}
