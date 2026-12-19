import type {
  ClubDatabase,
  Event,
  EventAttendanceStatus,
  EventParticipant,
  EventRegistrationStatus,
  ID,
  Match,
} from "../types";

/**
 * Read-only Events projections (PRD §8, Addendum §18.4). Everything derives
 * from canonical event, participant, player, guest, venue, tournament and
 * match records; nothing is cached, repaired or persisted.
 */

export type EventRegistrationCounts = Record<EventRegistrationStatus, number>;
export type EventAttendanceCounts = Record<EventAttendanceStatus, number>;

export interface EventListRow {
  event: Event;
  venueName: string | null;
  linkedTournamentName: string | null;
  participantCount: number;
  registrationCounts: EventRegistrationCounts;
  confirmedCount: number;
  waitlistedCount: number;
  offeredCount: number;
  upcoming: boolean;
}

export interface EventParticipantRow {
  participant: EventParticipant;
  displayName: string;
  divisionName: string | null;
  isGuest: boolean;
}

export interface EventDetailView {
  event: Event;
  venueName: string | null;
  linkedTournamentName: string | null;
  participants: EventParticipantRow[];
  registrationCounts: EventRegistrationCounts;
  attendanceCounts: EventAttendanceCounts;
  confirmedCount: number;
  waitlistedCount: number;
  offeredCount: number;
  matches: Match[];
  capacity: number | null;
  capacityNote: string;
}

const STATUS_ORDER: Record<Event["status"], number> = {
  active: 0,
  planned: 1,
  completed: 2,
  cancelled: 3,
};

export function emptyRegistrationCounts(): EventRegistrationCounts {
  return { confirmed: 0, waitlisted: 0, offered: 0, cancelled: 0, withdrawn: 0 };
}

export function emptyAttendanceCounts(): EventAttendanceCounts {
  return { "not-recorded": 0, "checked-in": 0, late: 0, "no-show": 0, withdrawn: 0 };
}

export function countRegistrations(participants: EventParticipant[]): EventRegistrationCounts {
  const counts = emptyRegistrationCounts();
  for (const participant of participants) counts[participant.registrationStatus] += 1;
  return counts;
}

export function countAttendance(participants: EventParticipant[]): EventAttendanceCounts {
  const counts = emptyAttendanceCounts();
  for (const participant of participants) counts[participant.attendanceStatus] += 1;
  return counts;
}

function todayLocal(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function venueNameOf(db: ClubDatabase, event: Event): string | null {
  if (!event.venueId) return null;
  return db.venues.find((venue) => venue.id === event.venueId)?.name ?? "Unknown venue";
}

function tournamentNameOf(db: ClubDatabase, event: Event): string | null {
  if (!event.linkedTournamentId) return null;
  return (
    db.tournaments.find((tournament) => tournament.id === event.linkedTournamentId)?.name ??
    "Unknown tournament"
  );
}

function participantName(db: ClubDatabase, participant: EventParticipant): string {
  if (participant.playerId !== null) {
    return db.players.find((player) => player.id === participant.playerId)?.fullName ?? `Unknown player ${participant.playerId}`;
  }
  if (participant.guestId !== null) {
    return db.guests.find((guest) => guest.id === participant.guestId)?.displayName ?? `Unknown guest ${participant.guestId}`;
  }
  return participant.id;
}

/** Active waitlist queue ordered by the monotonic position (offers included). */
export function waitlistOrder(participants: EventParticipant[]): EventParticipant[] {
  return participants
    .filter(
      (participant) =>
        (participant.registrationStatus === "waitlisted" || participant.registrationStatus === "offered") &&
        participant.waitlistPosition !== null,
    )
    .sort((a, b) => (a.waitlistPosition ?? 0) - (b.waitlistPosition ?? 0));
}

export function deriveEventList(db: ClubDatabase): EventListRow[] {
  const today = todayLocal();
  return [...db.events]
    .sort(
      (a, b) =>
        STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
        `${a.date}T${a.startTime}`.localeCompare(`${b.date}T${b.startTime}`) ||
        a.name.localeCompare(b.name),
    )
    .map((event) => {
      const participants = db.eventParticipants.filter((participant) => participant.eventId === event.id);
      const registrationCounts = countRegistrations(participants);
      return {
        event,
        venueName: venueNameOf(db, event),
        linkedTournamentName: tournamentNameOf(db, event),
        participantCount: participants.length,
        registrationCounts,
        confirmedCount: registrationCounts.confirmed,
        waitlistedCount: registrationCounts.waitlisted,
        offeredCount: registrationCounts.offered,
        upcoming: event.date >= today && (event.status === "planned" || event.status === "active"),
      };
    });
}

export function deriveEventDetail(db: ClubDatabase, eventId: ID): EventDetailView | null {
  const event = db.events.find((candidate) => candidate.id === eventId);
  if (!event) return null;

  const participants: EventParticipantRow[] = db.eventParticipants
    .filter((participant) => participant.eventId === event.id)
    .map((participant) => {
      const player = participant.playerId !== null
        ? db.players.find((candidate) => candidate.id === participant.playerId)
        : undefined;
      const division = player
        ? db.settings.divisions.find((candidate) => candidate.id === player.divisionId)
        : undefined;
      return {
        participant,
        displayName: participantName(db, participant),
        divisionName: division?.name ?? null,
        isGuest: participant.guestId !== null,
      };
    })
    .sort((a, b) => a.displayName.localeCompare(b.displayName));

  const matches = db.matches
    .filter((match) => match.eventId === event.id)
    .slice()
    .sort(
      (a, b) =>
        (a.scheduledOrder ?? Number.MAX_SAFE_INTEGER) - (b.scheduledOrder ?? Number.MAX_SAFE_INTEGER) ||
        a.createdAt.localeCompare(b.createdAt),
    );

  const registrationCounts = countRegistrations(participants.map((row) => row.participant));
  const attendanceCounts = countAttendance(participants.map((row) => row.participant));
  const capacityNote =
    event.capacity === null
      ? `Unlimited capacity. ${registrationCounts.confirmed} confirmed registration(s).`
      : `${registrationCounts.confirmed} of ${event.capacity} place(s) confirmed; ${registrationCounts.offered} offer(s) reserve place(s); ${registrationCounts.waitlisted} waitlisted. Only confirmed registrations consume capacity.`;

  return {
    event,
    venueName: venueNameOf(db, event),
    linkedTournamentName: tournamentNameOf(db, event),
    participants,
    registrationCounts,
    attendanceCounts,
    confirmedCount: registrationCounts.confirmed,
    waitlistedCount: registrationCounts.waitlisted,
    offeredCount: registrationCounts.offered,
    matches,
    capacity: event.capacity,
    capacityNote,
  };
}
