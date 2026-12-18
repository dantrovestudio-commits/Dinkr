import type {
  ClubDatabase,
  Event,
  EventParticipant,
  EventParticipantStatus,
  ID,
} from "../types";
import {
  commandFailed,
  commandIssue,
  type CommandContext,
  type CommandResult,
} from "./result";
import { auditEntry as audit, commitDatabase as commit, unchangedDatabase as unchanged } from "./helpers";

/**
 * Event foundation commands (PRD §8.2, §15.2).
 *
 * M8.1 covers creating and editing an event's own fields only. Participant
 * commands, completion/cancellation, capacity enforcement and guest policy
 * belong to later subphases or are blocked by §18.4.
 */

export interface EventInput {
  name: string;
  type: string;
  date: string;
  startTime: string;
  endTime: string | null;
  venueId: ID | null;
  description: string;
  capacity: number | null;
  notes: string;
  linkedTournamentId: ID | null;
}

const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;
const LOCAL_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

// Mirrors the session form validators; kept local so M5 behavior is untouched.
function isRealDate(value: string): boolean {
  if (!LOCAL_DATE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(year, month - 1, day);
  return parsed.getFullYear() === year && parsed.getMonth() === month - 1 && parsed.getDate() === day;
}

function validateEventInput(db: ClubDatabase, input: EventInput) {
  const issues = [];
  if (!input.name.trim()) issues.push(commandIssue("name", "Event name is required."));
  if (!isRealDate(input.date)) issues.push(commandIssue("date", "Enter a valid event date."));
  if (!LOCAL_TIME.test(input.startTime)) issues.push(commandIssue("startTime", "Enter a valid start time (HH:mm)."));
  if (input.endTime !== null && !LOCAL_TIME.test(input.endTime)) {
    issues.push(commandIssue("endTime", "Enter a valid end time (HH:mm) or leave it empty."));
  }
  if (
    input.endTime !== null &&
    LOCAL_TIME.test(input.startTime) &&
    LOCAL_TIME.test(input.endTime) &&
    input.endTime <= input.startTime
  ) {
    issues.push(commandIssue("endTime", "End time must be later than the start time."));
  }
  if (
    input.capacity !== null &&
    (!Number.isInteger(input.capacity) || input.capacity < 1)
  ) {
    issues.push(commandIssue("capacity", "Capacity must be a whole number of at least 1, or empty."));
  }
  if (input.venueId !== null && !db.venues.some((venue) => venue.id === input.venueId)) {
    issues.push(commandIssue("venueId", "Choose an existing venue."));
  }
  if (
    input.linkedTournamentId !== null &&
    !db.tournaments.some((tournament) => tournament.id === input.linkedTournamentId)
  ) {
    issues.push(commandIssue("linkedTournamentId", "Choose an existing tournament."));
  }
  return issues;
}

export function createEvent(
  db: ClubDatabase,
  input: EventInput,
  ctx: CommandContext,
): CommandResult<ID> {
  const issues = validateEventInput(db, input);
  if (issues.length > 0) return commandFailed(issues);

  const event: Event = {
    id: ctx.createId(),
    name: input.name.trim(),
    type: input.type.trim(),
    date: input.date,
    startTime: input.startTime,
    endTime: input.endTime,
    venueId: input.venueId,
    description: input.description.trim(),
    capacity: input.capacity,
    status: "planned",
    notes: input.notes.trim(),
    linkedTournamentId: input.linkedTournamentId,
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
  const next: ClubDatabase = { ...db, events: [...db.events, event] };
  return commit(next, event.id, [
    audit(ctx, "event.create", "event", event.id, `Event "${event.name}" created.`),
  ]);
}

export function updateEvent(
  db: ClubDatabase,
  input: EventInput & { eventId: ID },
  ctx: CommandContext,
): CommandResult {
  const existing = db.events.find((candidate) => candidate.id === input.eventId);
  if (!existing) return commandFailed([commandIssue("eventId", "Unknown event.")]);
  if (existing.status === "completed" || existing.status === "cancelled") {
    return commandFailed([commandIssue("eventId", "Only a planned or active event can be edited.")]);
  }
  const issues = validateEventInput(db, input);
  if (issues.length > 0) return commandFailed(issues);

  const name = input.name.trim();
  const type = input.type.trim();
  const description = input.description.trim();
  const notes = input.notes.trim();
  const unchangedFields =
    name === existing.name &&
    type === existing.type &&
    input.date === existing.date &&
    input.startTime === existing.startTime &&
    input.endTime === existing.endTime &&
    input.venueId === existing.venueId &&
    description === existing.description &&
    input.capacity === existing.capacity &&
    notes === existing.notes &&
    input.linkedTournamentId === existing.linkedTournamentId;
  if (unchangedFields) return unchanged(db, undefined);

  const events = db.events.map((event) =>
    event.id === existing.id
      ? {
          ...event,
          name,
          type,
          date: input.date,
          startTime: input.startTime,
          endTime: input.endTime,
          venueId: input.venueId,
          description,
          capacity: input.capacity,
          notes,
          linkedTournamentId: input.linkedTournamentId,
          updatedAt: ctx.now,
        }
      : event,
  );
  return commit({ ...db, events }, undefined, [
    audit(ctx, "event.update", "event", existing.id, `Event "${name}" updated.`),
  ]);
}

// ————— Event participants (M8.2) —————

/**
 * Reversible attendance transitions. The PRD names the states but no matrix,
 * so this is the least surprising reversible set: any on-site/result state can
 * be corrected, and withdrawn/no-show return via Registered. Waitlisted is
 * preserved but has no operations because §18.4 blocks waitlist policy.
 */
const EVENT_PARTICIPANT_TRANSITIONS: Record<EventParticipantStatus, EventParticipantStatus[]> = {
  registered: ["checked-in", "late", "withdrawn", "no-show"],
  "checked-in": ["registered", "late", "withdrawn", "no-show"],
  late: ["registered", "checked-in", "withdrawn", "no-show"],
  withdrawn: ["registered"],
  "no-show": ["registered"],
  waitlisted: [],
};

export function allowedEventParticipantTransitions(
  from: EventParticipantStatus,
): EventParticipantStatus[] {
  return [...EVENT_PARTICIPANT_TRANSITIONS[from]];
}

function eventIsOpen(event: Event): boolean {
  return event.status !== "completed" && event.status !== "cancelled";
}

export function addEventParticipant(
  db: ClubDatabase,
  input: { eventId: ID; playerId: ID },
  ctx: CommandContext,
): CommandResult<ID> {
  const event = db.events.find((candidate) => candidate.id === input.eventId);
  if (!event) return commandFailed([commandIssue("eventId", "Unknown event.")]);
  if (!eventIsOpen(event)) {
    return commandFailed([commandIssue("eventId", "Only a planned or active event can change its participant list.")]);
  }
  const player = db.players.find((candidate) => candidate.id === input.playerId);
  if (!player) return commandFailed([commandIssue("playerId", "Unknown player.")]);
  if (player.status !== "active") {
    return commandFailed([
      commandIssue("playerId", `"${player.fullName}" is inactive and cannot be registered for a new event.`),
    ]);
  }
  const existing = db.eventParticipants.find(
    (participant) => participant.eventId === event.id && participant.playerId === player.id,
  );
  if (existing) {
    return commandFailed([
      commandIssue("playerId", `"${player.fullName}" is already on this event (${existing.status}).`),
    ]);
  }

  const participant: EventParticipant = {
    id: ctx.createId(),
    eventId: event.id,
    playerId: player.id,
    status: "registered",
    registeredAt: ctx.now,
    checkedInAt: null,
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
  const next: ClubDatabase = { ...db, eventParticipants: [...db.eventParticipants, participant] };
  return commit(next, participant.id, [
    audit(
      ctx,
      "event.participant.add",
      "event-participant",
      participant.id,
      `${player.fullName} registered for "${event.name}".`,
      null,
      "registered",
    ),
  ]);
}

export function setEventParticipantStatus(
  db: ClubDatabase,
  input: { participantId: ID; status: EventParticipantStatus; reason?: string },
  ctx: CommandContext,
): CommandResult {
  const participant = db.eventParticipants.find((candidate) => candidate.id === input.participantId);
  if (!participant) return commandFailed([commandIssue("participantId", "Unknown event participant.")]);
  const event = db.events.find((candidate) => candidate.id === participant.eventId);
  if (!event) return commandFailed([commandIssue("participantId", "The participant's event is missing.")]);
  if (!eventIsOpen(event)) {
    return commandFailed([commandIssue("participantId", "A closed event's attendance cannot be changed.")]);
  }
  if (!EVENT_PARTICIPANT_TRANSITIONS[input.status]) {
    return commandFailed([commandIssue("status", "Unknown attendance status.")]);
  }
  const previous = participant.status;
  if (previous === input.status) return unchanged(db, undefined);
  if (!EVENT_PARTICIPANT_TRANSITIONS[previous].includes(input.status)) {
    return commandFailed([
      commandIssue("status", `Attendance cannot change from ${previous} to ${input.status}.`),
    ]);
  }

  const checkedInAt =
    input.status === "checked-in" || input.status === "late"
      ? (participant.checkedInAt ?? ctx.now)
      : input.status === "registered"
        ? null
        : participant.checkedInAt;
  const updated: EventParticipant = {
    ...participant,
    status: input.status,
    checkedInAt,
    updatedAt: ctx.now,
  };
  const player = db.players.find((candidate) => candidate.id === participant.playerId);
  const reason = input.reason?.trim() ?? "";
  const next: ClubDatabase = {
    ...db,
    eventParticipants: db.eventParticipants.map((candidate) =>
      candidate.id === participant.id ? updated : candidate,
    ),
  };
  return commit(next, undefined, [
    audit(
      ctx,
      "event.participant.status-change",
      "event-participant",
      participant.id,
      `${player?.fullName ?? participant.playerId} attendance for "${event.name}": ${previous} → ${input.status}${
        reason ? ` (${reason})` : ""
      }.`,
      previous,
      input.status,
    ),
  ]);
}

/** Removes the participant record; the club player and the audit entry remain. */
export function removeEventParticipant(
  db: ClubDatabase,
  input: { participantId: ID },
  ctx: CommandContext,
): CommandResult {
  const participant = db.eventParticipants.find((candidate) => candidate.id === input.participantId);
  if (!participant) return commandFailed([commandIssue("participantId", "Unknown event participant.")]);
  const event = db.events.find((candidate) => candidate.id === participant.eventId);
  if (!event) return commandFailed([commandIssue("participantId", "The participant's event is missing.")]);
  if (!eventIsOpen(event)) {
    return commandFailed([commandIssue("participantId", "A closed event's participant list cannot be changed.")]);
  }
  const player = db.players.find((candidate) => candidate.id === participant.playerId);
  const next: ClubDatabase = {
    ...db,
    eventParticipants: db.eventParticipants.filter((candidate) => candidate.id !== participant.id),
  };
  return commit(next, undefined, [
    audit(
      ctx,
      "event.participant.remove",
      "event-participant",
      participant.id,
      `${player?.fullName ?? participant.playerId} removed from "${event.name}" (was ${participant.status}).`,
      participant.status,
      null,
    ),
  ]);
}

// ————— Event lifecycle (M8.3) —————

const EVENT_STATUS_TRANSITIONS: Record<Event["status"], Event["status"][]> = {
  planned: ["active", "cancelled"],
  active: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
};

export function allowedEventStatusTransitions(from: Event["status"]): Event["status"][] {
  return [...EVENT_STATUS_TRANSITIONS[from]];
}

/**
 * Moves an event through its documented lifecycle. Completed and cancelled
 * events are terminal and read-only; their participants and attendance are
 * preserved. No attendance threshold is required to complete.
 */
export function setEventStatus(
  db: ClubDatabase,
  input: { eventId: ID; status: Event["status"] },
  ctx: CommandContext,
): CommandResult {
  const existing = db.events.find((candidate) => candidate.id === input.eventId);
  if (!existing) return commandFailed([commandIssue("eventId", "Unknown event.")]);
  if (existing.status === input.status) return unchanged(db, undefined);
  if (!EVENT_STATUS_TRANSITIONS[existing.status].includes(input.status)) {
    return commandFailed([
      commandIssue("status", `A ${existing.status} event cannot become ${input.status}.`),
    ]);
  }

  const events = db.events.map((event) =>
    event.id === existing.id ? { ...event, status: input.status, updatedAt: ctx.now } : event,
  );
  const action =
    input.status === "active"
      ? "event.start"
      : input.status === "completed"
        ? "event.complete"
        : input.status === "cancelled"
          ? "event.cancel"
          : "event.status-change";
  const label =
    input.status === "active" ? "started" : input.status === "completed" ? "completed" : input.status === "cancelled" ? "cancelled" : "updated";
  return commit({ ...db, events }, undefined, [
    audit(ctx, action, "event", existing.id, `Event "${existing.name}" ${label}.`),
  ]);
}
