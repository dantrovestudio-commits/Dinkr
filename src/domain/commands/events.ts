import type {
  ClubDatabase,
  Event,
  EventAttendanceStatus,
  EventParticipant,
  Guest,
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
 * Event commands (PRD §8.2, Addendum §18.4, E-1–E-4).
 *
 * Only confirmed registrations consume capacity. Waitlisted registrations are
 * promoted one place at a time through two-hour offers that reserve the place,
 * so two registrations can never be promoted into the same final place.
 * Registration and attendance are separate facts.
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
  registrationOpensAt: string | null;
  registrationClosesAt: string | null;
  notes: string;
  linkedTournamentId: ID | null;
}

const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;
const LOCAL_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const OFFER_DURATION_MS = 2 * 60 * 60 * 1000;

function isRealDate(value: string): boolean {
  if (!LOCAL_DATE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(year, month - 1, day);
  return parsed.getFullYear() === year && parsed.getMonth() === month - 1 && parsed.getDate() === day;
}

function isIsoDateTime(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function validateEventInput(db: ClubDatabase, input: EventInput) {
  const issues = [];
  const registrationOpensAt = input.registrationOpensAt ?? null;
  const registrationClosesAt = input.registrationClosesAt ?? null;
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
  if (input.capacity !== null && (!Number.isInteger(input.capacity) || input.capacity < 1)) {
    issues.push(commandIssue("capacity", "Capacity must be a whole number of at least 1, or empty for unlimited."));
  }
  if (registrationOpensAt !== null && !isIsoDateTime(registrationOpensAt)) {
    issues.push(commandIssue("registrationOpensAt", "Registration opening must be a valid ISO-8601 timestamp."));
  }
  if (registrationClosesAt !== null && !isIsoDateTime(registrationClosesAt)) {
    issues.push(commandIssue("registrationClosesAt", "Registration closing must be a valid ISO-8601 timestamp."));
  }
  if (
    registrationOpensAt !== null &&
    registrationClosesAt !== null &&
    registrationClosesAt <= registrationOpensAt
  ) {
    issues.push(commandIssue("registrationClosesAt", "Registration must close after it opens."));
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

function confirmedCount(db: ClubDatabase, eventId: ID): number {
  return db.eventParticipants.filter(
    (participant) => participant.eventId === eventId && participant.registrationStatus === "confirmed",
  ).length;
}

function offerCount(db: ClubDatabase, eventId: ID): number {
  return db.eventParticipants.filter(
    (participant) => participant.eventId === eventId && participant.registrationStatus === "offered",
  ).length;
}

/** Monotonic per-event position: never reused because retired rows keep theirs. */
function nextWaitlistPosition(db: ClubDatabase, eventId: ID): number {
  let maximum = 0;
  for (const participant of db.eventParticipants) {
    if (participant.eventId !== eventId) continue;
    if (participant.waitlistPosition !== null) maximum = Math.max(maximum, participant.waitlistPosition);
  }
  return maximum + 1;
}

function availablePlaces(db: ClubDatabase, event: Event): number {
  if (event.capacity === null) return Number.MAX_SAFE_INTEGER;
  return Math.max(0, event.capacity - confirmedCount(db, event.id) - offerCount(db, event.id));
}

interface PromotionOutcome {
  participants: EventParticipant[];
  activity: ReturnType<typeof audit>[];
}

/**
 * Expires stale offers, then reserves every free place with one offer to the
 * earliest eligible waitlisted participant. Deterministic for a given state
 * and injected `now`.
 */
function processPromotions(
  db: ClubDatabase,
  event: Event,
  now: string,
  ctx: CommandContext,
  skipExtra: ReadonlySet<ID> = new Set(),
): PromotionOutcome {
  let participants = db.eventParticipants.map((participant) => participant);
  const activity: ReturnType<typeof audit>[] = [];

  // Expire stale offers first; the just-expired rows are skipped this pass so
  // the released place is offered to the next eligible participant (E-2.4).
  const skipped = new Set<ID>();
  participants = participants.map((participant) => {
    if (
      participant.eventId === event.id &&
      participant.registrationStatus === "offered" &&
      participant.offerExpiresAt !== null &&
      Date.parse(participant.offerExpiresAt) <= Date.parse(now)
    ) {
      skipped.add(participant.id);
      activity.push(
        audit(
          ctx,
          "event.offer.expire",
          "event-offer",
          participant.id,
          `Promotion offer for ${participantName(db, participant)} expired; the place is released to the next eligible waitlisted participant.`,
          "offered",
          "waitlisted",
        ),
      );
      return {
        ...participant,
        registrationStatus: "waitlisted" as const,
        offeredAt: null,
        offerExpiresAt: null,
        updatedAt: now,
      };
    }
    return participant;
  });

  if (event.status !== "planned" && event.status !== "active") {
    return { participants, activity };
  }

  const working = (): ClubDatabase => ({ ...db, eventParticipants: participants });
  let places = availablePlaces(working(), event);
  while (places > 0) {
    const candidate = participants
      .filter(
        (participant) =>
          participant.eventId === event.id &&
          participant.registrationStatus === "waitlisted" &&
          participant.waitlistPosition !== null &&
          !skipped.has(participant.id) &&
          !skipExtra.has(participant.id),
      )
      .sort(
        (a, b) =>
          (a.waitlistPosition ?? 0) - (b.waitlistPosition ?? 0) || a.id.localeCompare(b.id),
      )[0];
    if (!candidate) break;
    const expiresAt = new Date(Date.parse(now) + OFFER_DURATION_MS).toISOString();
    participants = participants.map((participant) =>
      participant.id === candidate.id
        ? {
            ...participant,
            registrationStatus: "offered" as const,
            offeredAt: now,
            offerExpiresAt: expiresAt,
            updatedAt: now,
          }
        : participant,
    );
    activity.push(
      audit(
        ctx,
        "event.offer.create",
        "event-offer",
        candidate.id,
        `Promotion offer sent to ${participantName(db, candidate)} (expires ${expiresAt}).`,
        "waitlisted",
        "offered",
      ),
    );
    places -= 1;
  }
  return { participants, activity };
}

function eventRegistrationWindowIssue(event: Event, now: string) {
  if (event.status !== "planned" && event.status !== "active") {
    return commandIssue("eventId", "Registration requires a planned or active event.");
  }
  if (event.registrationOpensAt !== null && Date.parse(now) < Date.parse(event.registrationOpensAt)) {
    return commandIssue("eventId", "Registration has not opened yet.");
  }
  if (event.registrationClosesAt !== null && Date.parse(now) > Date.parse(event.registrationClosesAt)) {
    return commandIssue("eventId", "Registration has closed.");
  }
  return null;
}

function participantName(db: ClubDatabase, participant: EventParticipant): string {
  if (participant.playerId !== null) {
    return db.players.find((player) => player.id === participant.playerId)?.fullName ?? participant.playerId;
  }
  if (participant.guestId !== null) {
    return db.guests.find((guest) => guest.id === participant.guestId)?.displayName ?? participant.guestId;
  }
  return participant.id;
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
    registrationOpensAt: input.registrationOpensAt ?? null,
    registrationClosesAt: input.registrationClosesAt ?? null,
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
  const confirmed = confirmedCount(db, existing.id);
  if (input.capacity !== null && input.capacity < confirmed) {
    return commandFailed([
      commandIssue("capacity", `Capacity cannot be reduced below the ${confirmed} confirmed registration(s).`),
    ]);
  }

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
    input.registrationOpensAt === existing.registrationOpensAt &&    input.registrationClosesAt === existing.registrationClosesAt &&
    notes === existing.notes &&
    input.linkedTournamentId === existing.linkedTournamentId;
  if (unchangedFields) return unchanged(db, undefined);

  const updated: Event = {
    ...existing,
    name,
    type,
    date: input.date,
    startTime: input.startTime,
    endTime: input.endTime,
    venueId: input.venueId,
    description,
    capacity: input.capacity,
    registrationOpensAt: input.registrationOpensAt ?? null,
    registrationClosesAt: input.registrationClosesAt ?? null,
    notes,
    linkedTournamentId: input.linkedTournamentId,
    updatedAt: ctx.now,
  };
  const events = db.events.map((event) => (event.id === existing.id ? updated : event));
  const capacityIncreased =
    input.capacity !== null && (existing.capacity === null || input.capacity > existing.capacity);
  if (!capacityIncreased) {
    return commit({ ...db, events }, undefined, [
      audit(ctx, "event.update", "event", existing.id, `Event "${name}" updated.`),
    ]);
  }
  const promoted = processPromotions({ ...db, events }, updated, ctx.now, ctx);
  return commit({ ...db, events, eventParticipants: promoted.participants }, undefined, [
    audit(ctx, "event.update", "event", existing.id, `Event "${name}" updated; capacity increase processed through promotion.`),
    ...promoted.activity,
  ]);
}

// ————— Guests (E-3) —————

export interface GuestInput {
  displayName: string;
  phone?: string;
  email?: string;
  notes?: string;
}

export function createGuest(
  db: ClubDatabase,
  input: GuestInput,
  ctx: CommandContext,
): CommandResult<ID> {
  const displayName = input.displayName.trim();
  if (!displayName) return commandFailed([commandIssue("displayName", "Guest display name is required.")]);
  const guest: Guest = {
    id: ctx.createId(),
    displayName,
    phone: input.phone?.trim() ?? "",
    email: input.email?.trim() ?? "",
    isGuest: true,
    notes: input.notes?.trim() ?? "",
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
  return commit({ ...db, guests: [...db.guests, guest] }, guest.id, [
    audit(ctx, "guest.create", "guest", guest.id, `Guest "${guest.displayName}" recorded. No player account or rating was created.`),
  ]);
}

// ————— Registration, waitlist and promotion offers (E-1/E-2) —————

export interface RegisterEventParticipantInput {
  eventId: ID;
  playerId?: ID | null;
  guestId?: ID | null;
  /** Creates a new guest record when no guestId is supplied. */
  guest?: GuestInput;
  notes?: string;
}

/**
 * Registers a Player or Guest atomically: confirmed while a place is free,
 * otherwise waitlisted with the next monotonic position.
 */
export function registerEventParticipant(
  db: ClubDatabase,
  input: RegisterEventParticipantInput,
  ctx: CommandContext,
): CommandResult<ID> {
  const event = db.events.find((candidate) => candidate.id === input.eventId);
  if (!event) return commandFailed([commandIssue("eventId", "Unknown event.")]);
  const windowIssue = eventRegistrationWindowIssue(event, ctx.now);
  if (windowIssue) return commandFailed([windowIssue]);

  let workingDb = db;
  let guestId = input.guestId ?? null;
  let playerId = input.playerId ?? null;
  const activity: ReturnType<typeof audit>[] = [];
  if (guestId === null && input.guest) {
    const created = createGuest(db, input.guest, ctx);
    if (!created.ok) return created;
    // `created.db` already carries the guest's audit entry; do not append it twice.
    workingDb = created.db;
    guestId = created.value;
  }
  if ((playerId === null) === (guestId === null)) {
    return commandFailed([
      commandIssue("participant", "Choose exactly one participant: a club player or a guest."),
    ]);
  }
  if (playerId !== null) {
    const player = workingDb.players.find((candidate) => candidate.id === playerId);
    if (!player) return commandFailed([commandIssue("playerId", "Unknown player.")]);
    if (player.status !== "active") {
      return commandFailed([
        commandIssue("playerId", `"${player.fullName}" is inactive and cannot be registered for a new event.`),
      ]);
    }
  }
  if (guestId !== null && !workingDb.guests.some((guest) => guest.id === guestId)) {
    return commandFailed([commandIssue("guestId", "Unknown guest.")]);
  }
  const duplicate = workingDb.eventParticipants.find(
    (participant) =>
      participant.eventId === event.id &&
      ((playerId !== null && participant.playerId === playerId) ||
        (guestId !== null && participant.guestId === guestId)) &&
      (participant.registrationStatus === "confirmed" ||
        participant.registrationStatus === "waitlisted" ||
        participant.registrationStatus === "offered"),
  );
  if (duplicate) {
    return commandFailed([
      commandIssue("participant", "This participant already has an active registration for the event."),
    ]);
  }

  const confirmed = confirmedCount(workingDb, event.id);
  const offered = offerCount(workingDb, event.id);
  const hasPlace = event.capacity === null || confirmed + offered < event.capacity;
  const participant: EventParticipant = {
    id: ctx.createId(),
    eventId: event.id,
    playerId,
    guestId,
    registrationStatus: hasPlace ? "confirmed" : "waitlisted",
    attendanceStatus: "not-recorded",
    waitlistPosition: hasPlace ? null : nextWaitlistPosition(workingDb, event.id),
    offeredAt: null,
    offerExpiresAt: null,
    registeredAt: ctx.now,
    confirmedAt: hasPlace ? ctx.now : null,
    cancelledAt: null,
    checkedInAt: null,
    notes: input.notes?.trim() ?? "",
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
  const next: ClubDatabase = {
    ...workingDb,
    eventParticipants: [...workingDb.eventParticipants, participant],
  };
  const label = participantName(next, participant);
  return commit(next, participant.id, [
    ...activity,
    audit(
      ctx,
      "event.participant.register",
      "event-participant",
      participant.id,
      `${label} registered for "${event.name}" as ${participant.registrationStatus}${
        participant.waitlistPosition !== null ? ` (waitlist #${participant.waitlistPosition})` : ""
      }.`,
      null,
      participant.registrationStatus,
    ),
  ]);
}

/**
 * Cancels/withdraws a registration and immediately processes the freed place
 * through the promotion workflow. History rows are preserved.
 */
export function cancelEventRegistration(
  db: ClubDatabase,
  input: { participantId: ID; reason?: string; withdraw?: boolean },
  ctx: CommandContext,
): CommandResult {
  const participant = db.eventParticipants.find((candidate) => candidate.id === input.participantId);
  if (!participant) return commandFailed([commandIssue("participantId", "Unknown event participant.")]);
  const event = db.events.find((candidate) => candidate.id === participant.eventId);
  if (!event) return commandFailed([commandIssue("participantId", "The participant's event is missing.")]);
  if (participant.registrationStatus === "cancelled" || participant.registrationStatus === "withdrawn") {
    return commandFailed([commandIssue("participantId", "This registration is already closed.")]);
  }
  const reason = input.reason?.trim() ?? "";
  const now = ctx.now;
  const participants = db.eventParticipants.map((candidate) =>
    candidate.id === participant.id
      ? {
          ...candidate,
          registrationStatus: (input.withdraw ? "withdrawn" : "cancelled") as EventParticipant["registrationStatus"],
          attendanceStatus:
            candidate.attendanceStatus === "no-show"
              ? ("no-show" as EventAttendanceStatus)
              : ("withdrawn" as EventAttendanceStatus),
          offeredAt: null,
          offerExpiresAt: null,
          cancelledAt: now,
          updatedAt: now,
        }
      : candidate,
  );
  const promoted = processPromotions({ ...db, eventParticipants: participants }, event, now, ctx);
  return commit({ ...db, eventParticipants: promoted.participants }, undefined, [
    audit(
      ctx,
      input.withdraw ? "event.participant.withdraw" : "event.participant.cancel",
      "event-participant",
      participant.id,
      `${participantName(db, participant)} ${input.withdraw ? "withdrawn from" : "cancelled for"} "${event.name}"${
        reason ? ` (${reason})` : ""
      }. The place is processed through promotion; history is preserved.`,
      participant.registrationStatus,
      input.withdraw ? "withdrawn" : "cancelled",
    ),
    ...promoted.activity,
  ]);
}

function findOffer(
  db: ClubDatabase,
  participantId: ID,
): { error: ReturnType<typeof commandIssue> } | { participant: EventParticipant; event: Event } {
  const participant = db.eventParticipants.find((candidate) => candidate.id === participantId);
  if (!participant) return { error: commandIssue("participantId", "Unknown event participant.") };
  if (participant.registrationStatus !== "offered") {
    return { error: commandIssue("participantId", "This participant has no active promotion offer.") };
  }
  const event = db.events.find((candidate) => candidate.id === participant.eventId);
  if (!event) return { error: commandIssue("participantId", "The participant's event is missing.") };
  return { participant, event };
}

export function acceptEventOffer(
  db: ClubDatabase,
  input: { participantId: ID },
  ctx: CommandContext,
): CommandResult {
  const found = findOffer(db, input.participantId);
  if ("error" in found) return commandFailed([found.error]);
  const { participant, event } = found;
  if (participant.offerExpiresAt !== null && Date.parse(participant.offerExpiresAt) <= Date.parse(ctx.now)) {
    return commandFailed([commandIssue("participantId", "This offer has expired. Process the waitlist to offer the place again.")]);
  }
  const participants = db.eventParticipants.map((candidate) =>
    candidate.id === participant.id
      ? {
          ...candidate,
          registrationStatus: "confirmed" as const,
          waitlistPosition: null,
          offeredAt: null,
          offerExpiresAt: null,
          confirmedAt: ctx.now,
          updatedAt: ctx.now,
        }
      : candidate,
  );
  return commit({ ...db, eventParticipants: participants }, undefined, [
    audit(
      ctx,
      "event.offer.accept",
      "event-offer",
      participant.id,
      `${participantName(db, participant)} accepted the promotion offer for "${event.name}" and is confirmed.`,
      "offered",
      "confirmed",
    ),
  ]);
}

export function declineEventOffer(
  db: ClubDatabase,
  input: { participantId: ID; reason?: string },
  ctx: CommandContext,
): CommandResult {
  const found = findOffer(db, input.participantId);
  if ("error" in found) return commandFailed([found.error]);
  const { participant, event } = found;
  const participants = db.eventParticipants.map((candidate) =>
    candidate.id === participant.id
      ? {
          ...candidate,
          registrationStatus: "waitlisted" as const,
          offeredAt: null,
          offerExpiresAt: null,
          updatedAt: ctx.now,
        }
      : candidate,
  );
  // Skip the declining participant for this promotion pass so the place moves on.
  const promoted = processPromotions(
    { ...db, eventParticipants: participants },
    event,
    ctx.now,
    ctx,
    new Set([participant.id]),
  );
  const reason = input.reason?.trim();
  return commit({ ...db, eventParticipants: promoted.participants }, undefined, [
    audit(
      ctx,
      "event.offer.decline",
      "event-offer",
      participant.id,
      `${participantName(db, participant)} declined the promotion offer for "${event.name}"${
        reason ? ` (${reason})` : ""
      }; the place is offered onward.`,
      "offered",
      "waitlisted",
    ),
    ...promoted.activity,
  ]);
}

/** Expires stale offers and creates the next deterministic offers on demand. */
export function processEventWaitlist(
  db: ClubDatabase,
  input: { eventId: ID },
  ctx: CommandContext,
): CommandResult<{ offersCreated: number }> {
  const event = db.events.find((candidate) => candidate.id === input.eventId);
  if (!event) return commandFailed([commandIssue("eventId", "Unknown event.")]);
  const promoted = processPromotions(db, event, ctx.now, ctx);
  if (promoted.activity.length === 0) return unchanged(db, { offersCreated: 0 });
  return commit({ ...db, eventParticipants: promoted.participants }, { offersCreated: promoted.activity.length }, [
    ...promoted.activity,
  ]);
}

/** Direct confirmation within two hours of the event start (E-2.5). */
export function confirmWaitlistedParticipant(
  db: ClubDatabase,
  input: { participantId: ID; reason?: string },
  ctx: CommandContext,
): CommandResult {
  const participant = db.eventParticipants.find((candidate) => candidate.id === input.participantId);
  if (!participant) return commandFailed([commandIssue("participantId", "Unknown event participant.")]);
  const event = db.events.find((candidate) => candidate.id === participant.eventId);
  if (!event) return commandFailed([commandIssue("participantId", "The participant's event is missing.")]);
  if (participant.registrationStatus !== "waitlisted" && participant.registrationStatus !== "offered") {
    return commandFailed([commandIssue("participantId", "Only a waitlisted or offered registration can be confirmed directly.")]);
  }
  const eventStart = new Date(`${event.date}T${event.startTime}`).getTime();
  const now = Date.parse(ctx.now);
  if (!Number.isFinite(eventStart) || eventStart - now >= OFFER_DURATION_MS) {
    return commandFailed([
      commandIssue("participantId", "Direct confirmation is only available within two hours of the event start."),
    ]);
  }
  if (participant.registrationStatus === "waitlisted" && availablePlaces(db, event) <= 0) {
    return commandFailed([commandIssue("participantId", "No place is available to confirm directly.")]);
  }
  const participants = db.eventParticipants.map((candidate) =>
    candidate.id === participant.id
      ? {
          ...candidate,
          registrationStatus: "confirmed" as const,
          waitlistPosition: null,
          offeredAt: null,
          offerExpiresAt: null,
          confirmedAt: ctx.now,
          updatedAt: ctx.now,
        }
      : candidate,
  );
  return commit({ ...db, eventParticipants: participants }, undefined, [
    audit(
      ctx,
      "event.offer.direct-confirm",
      "event-offer",
      participant.id,
      `${participantName(db, participant)} confirmed directly for "${event.name}" within two hours of start${
        input.reason?.trim() ? ` (${input.reason.trim()})` : ""
      }.`,
      "waitlisted",
      "confirmed",
    ),
  ]);
}

// ————— Attendance (E-4) —————

const ATTENDANCE_TRANSITIONS: Record<EventAttendanceStatus, EventAttendanceStatus[]> = {
  "not-recorded": ["checked-in", "late", "no-show", "withdrawn"],
  "checked-in": ["not-recorded", "late", "no-show", "withdrawn"],
  late: ["not-recorded", "checked-in", "no-show", "withdrawn"],
  "no-show": ["not-recorded"],
  withdrawn: ["not-recorded"],
};

export function allowedEventAttendanceTransitions(from: EventAttendanceStatus): EventAttendanceStatus[] {
  return [...ATTENDANCE_TRANSITIONS[from]];
}

export function setEventAttendance(
  db: ClubDatabase,
  input: { participantId: ID; attendanceStatus: EventAttendanceStatus; reason?: string },
  ctx: CommandContext,
): CommandResult {
  const participant = db.eventParticipants.find((candidate) => candidate.id === input.participantId);
  if (!participant) return commandFailed([commandIssue("participantId", "Unknown event participant.")]);
  const event = db.events.find((candidate) => candidate.id === participant.eventId);
  if (!event) return commandFailed([commandIssue("participantId", "The participant's event is missing.")]);
  if (!ATTENDANCE_TRANSITIONS[input.attendanceStatus]) {
    return commandFailed([commandIssue("attendanceStatus", "Unknown attendance status.")]);
  }
  const previous = participant.attendanceStatus;
  if (previous === input.attendanceStatus) return unchanged(db, undefined);
  if (!ATTENDANCE_TRANSITIONS[previous].includes(input.attendanceStatus)) {
    return commandFailed([
      commandIssue("attendanceStatus", `Attendance cannot change from ${previous} to ${input.attendanceStatus}.`),
    ]);
  }
  if (
    (input.attendanceStatus === "checked-in" || input.attendanceStatus === "late") &&
    participant.registrationStatus !== "confirmed"
  ) {
    return commandFailed([
      commandIssue("attendanceStatus", "Only a confirmed registration can check in."),
    ]);
  }
  const checkedInAt =
    input.attendanceStatus === "checked-in" || input.attendanceStatus === "late"
      ? (participant.checkedInAt ?? ctx.now)
      : input.attendanceStatus === "not-recorded"
        ? null
        : participant.checkedInAt;
  const updated: EventParticipant = {
    ...participant,
    attendanceStatus: input.attendanceStatus,
    checkedInAt,
    updatedAt: ctx.now,
  };
  const reason = input.reason?.trim() ?? "";
  return commit(
    {
      ...db,
      eventParticipants: db.eventParticipants.map((candidate) =>
        candidate.id === participant.id ? updated : candidate,
      ),
    },
    undefined,
    [
      audit(
        ctx,
        "event.participant.attendance",
        "event-participant",
        participant.id,
        `${participantName(db, participant)} attendance for "${event.name}": ${previous} → ${input.attendanceStatus}${
          reason ? ` (${reason})` : ""
        }. Registration is unchanged.`,
        previous,
        input.attendanceStatus,
      ),
    ],
  );
}

// ————— Event lifecycle —————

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
