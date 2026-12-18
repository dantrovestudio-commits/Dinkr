import type {
  ClubDatabase,
  Event,
  EventParticipant,
  EventParticipantStatus,
  ID,
  Match,
} from "../types";

/**
 * Read-only Events projections (PRD §8, §11). Everything is derived from
 * canonical event, participant, player, venue, tournament and match records;
 * nothing is cached, repaired or persisted.
 */

export type EventParticipantCounts = Record<EventParticipantStatus, number>;

export interface EventListRow {
  event: Event;
  venueName: string | null;
  linkedTournamentName: string | null;
  participantCount: number;
  participantCounts: EventParticipantCounts;
  upcoming: boolean;
}

export interface EventParticipantRow {
  participant: EventParticipant;
  playerName: string;
  divisionName: string | null;
}

export interface EventDetailView {
  event: Event;
  venueName: string | null;
  linkedTournamentName: string | null;
  participants: EventParticipantRow[];
  participantCounts: EventParticipantCounts;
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

export function emptyParticipantCounts(): EventParticipantCounts {
  return { registered: 0, "checked-in": 0, late: 0, withdrawn: 0, "no-show": 0, waitlisted: 0 };
}

export function countEventParticipants(participants: EventParticipant[]): EventParticipantCounts {
  const counts = emptyParticipantCounts();
  for (const participant of participants) counts[participant.status] += 1;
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
      return {
        event,
        venueName: venueNameOf(db, event),
        linkedTournamentName: tournamentNameOf(db, event),
        participantCount: participants.length,
        participantCounts: countEventParticipants(participants),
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
      const player = db.players.find((candidate) => candidate.id === participant.playerId);
      const division = player
        ? db.settings.divisions.find((candidate) => candidate.id === player.divisionId)
        : undefined;
      return {
        participant,
        playerName: player?.fullName ?? `Unknown player ${participant.playerId}`,
        divisionName: division?.name ?? null,
      };
    })
    .sort((a, b) => a.playerName.localeCompare(b.playerName));

  const matches = db.matches
    .filter((match) => match.eventId === event.id)
    .slice()
    .sort(
      (a, b) =>
        (a.scheduledOrder ?? Number.MAX_SAFE_INTEGER) - (b.scheduledOrder ?? Number.MAX_SAFE_INTEGER) ||
        a.createdAt.localeCompare(b.createdAt),
    );

  const capacityNote =
    event.capacity === null
      ? "No capacity is configured."
      : participants.length > event.capacity
        ? `${participants.length} of ${event.capacity} registered — over capacity by ${participants.length - event.capacity}. Capacity is informational only: the PRD §18.4 policy (hard stop vs waitlist) is unresolved.`
        : `${participants.length} of ${event.capacity} registered. Capacity is informational only: the PRD §18.4 policy (hard stop vs waitlist) is unresolved.`;

  return {
    event,
    venueName: venueNameOf(db, event),
    linkedTournamentName: tournamentNameOf(db, event),
    participants,
    participantCounts: countEventParticipants(participants.map((row) => row.participant)),
    matches,
    capacity: event.capacity,
    capacityNote,
  };
}
