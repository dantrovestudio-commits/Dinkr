import { isSessionPaused } from "../openPlayState";
import type { ClubDatabase, Court, ID, Match, OpenPlaySession, SessionParticipant } from "../types";

/**
 * Pure Open Play projections for the session list and detail views. Nothing is
 * cached or persisted; pause state comes from the audit-derived projection.
 */

export interface SessionMatchCounts {
  scheduled: number;
  inProgress: number;
  completed: number;
  void: number;
}

export interface SessionListRow {
  session: OpenPlaySession;
  venueName: string | null;
  courtCount: number;
  participantCount: number;
  matches: SessionMatchCounts;
  paused: boolean;
}

export interface SessionParticipantRow {
  participant: SessionParticipant;
  playerName: string;
  divisionName: string | null;
}

export interface SessionCourtRow {
  court: Court;
  inProgress: Match | null;
  queue: Match[];
}

export interface SessionDetailView {
  session: OpenPlaySession;
  paused: boolean;
  venueName: string | null;
  courts: Court[];
  participants: SessionParticipantRow[];
  matches: SessionMatchCounts;
  matchList: Match[];
  courtBoard: SessionCourtRow[];
  unassignedQueue: Match[];
  liveMatches: Match[];
}

const STATUS_ORDER: Record<OpenPlaySession["status"], number> = {
  active: 0,
  planned: 1,
  completed: 2,
  cancelled: 3,
};

export function countSessionMatches(matches: Match[]): SessionMatchCounts {
  return {
    scheduled: matches.filter((match) => match.status === "scheduled").length,
    inProgress: matches.filter((match) => match.status === "in-progress").length,
    completed: matches.filter((match) => match.status === "completed").length,
    void: matches.filter((match) => match.status === "void").length,
  };
}

function matchesForSession(db: ClubDatabase, sessionId: ID): Match[] {
  return db.matches.filter((match) => match.sessionId === sessionId);
}

export function deriveSessionList(db: ClubDatabase): SessionListRow[] {
  return [...db.openPlaySessions]
    .sort(
      (a, b) =>
        STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
        `${a.date}T${a.startTime}`.localeCompare(`${b.date}T${b.startTime}`) ||
        a.name.localeCompare(b.name),
    )
    .map((session) => ({
      session,
      venueName: session.venueId
        ? (db.venues.find((venue) => venue.id === session.venueId)?.name ?? "Unknown venue")
        : null,
      courtCount: session.courtIds.length,
      participantCount: db.sessionParticipants.filter((p) => p.sessionId === session.id).length,
      matches: countSessionMatches(matchesForSession(db, session.id)),
      paused: isSessionPaused(db, session.id),
    }));
}

export function deriveSessionDetail(db: ClubDatabase, sessionId: ID): SessionDetailView | null {
  const session = db.openPlaySessions.find((candidate) => candidate.id === sessionId);
  if (!session) return null;

  const courts = session.courtIds
    .map((courtId) => db.courts.find((court) => court.id === courtId))
    .filter((court): court is Court => court !== undefined);
  const participants = db.sessionParticipants
    .filter((participant) => participant.sessionId === session.id)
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
  const matchList = matchesForSession(db, session.id)
    .slice()
    .sort(
      (a, b) =>
        (a.scheduledOrder ?? Number.MAX_SAFE_INTEGER) - (b.scheduledOrder ?? Number.MAX_SAFE_INTEGER) ||
        a.createdAt.localeCompare(b.createdAt),
    );

  const courtBoard: SessionCourtRow[] = courts.map((court) => ({
    court,
    inProgress:
      matchList.find((match) => match.status === "in-progress" && match.courtId === court.id) ?? null,
    queue: matchList.filter((match) => match.status === "scheduled" && match.courtId === court.id),
  }));
  const unassignedQueue = matchList.filter(
    (match) =>
      match.status === "scheduled" &&
      (match.courtId === null || !courts.some((court) => court.id === match.courtId)),
  );
  const liveMatches = matchList.filter((match) => match.status === "in-progress");

  return {
    session,
    paused: isSessionPaused(db, session.id),
    venueName: session.venueId
      ? (db.venues.find((venue) => venue.id === session.venueId)?.name ?? "Unknown venue")
      : null,
    courts,
    participants,
    matches: countSessionMatches(matchList),
    matchList,
    courtBoard,
    unassignedQueue,
    liveMatches,
  };
}
