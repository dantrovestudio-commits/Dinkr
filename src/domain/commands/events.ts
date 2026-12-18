import type { ClubDatabase, Event, ID } from "../types";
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
