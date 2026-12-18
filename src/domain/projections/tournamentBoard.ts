import type { ClubDatabase, Court, Event, ID, Match, Tournament, TournamentEntry } from "../types";

/**
 * Read-only tournament projections (PRD §10.2–10.4, §10.13). Fixtures,
 * standings and bracket state are not generated in M9.1; existing pools and
 * references are only counted.
 */

export interface TournamentEntryRow {
  entry: TournamentEntry;
  playerNames: string[];
  seeded: boolean;
}

export interface TournamentListRow {
  tournament: Tournament;
  venueName: string | null;
  courtCount: number;
  entryCount: number;
  seededCount: number;
  unseededCount: number;
  linkedEventNames: string[];
}

export interface TournamentDetailView {
  tournament: Tournament;
  venueName: string | null;
  courts: Court[];
  entries: TournamentEntryRow[];
  entryCount: number;
  seededCount: number;
  unseededCount: number;
  linkedEvents: Event[];
  matches: Match[];
  poolCount: number;
}

const STATUS_ORDER: Record<Tournament["status"], number> = {
  "in-progress": 0,
  draft: 1,
  completed: 2,
  cancelled: 3,
};

function playerNames(db: ClubDatabase, entry: TournamentEntry): string[] {
  return entry.playerIds.map(
    (playerId) => db.players.find((player) => player.id === playerId)?.fullName ?? `Unknown player ${playerId}`,
  );
}

function linkedEvents(db: ClubDatabase, tournamentId: ID): Event[] {
  return db.events.filter((event) => event.linkedTournamentId === tournamentId);
}

export function deriveTournamentList(db: ClubDatabase): TournamentListRow[] {
  return [...db.tournaments]
    .sort(
      (a, b) =>
        STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
        `${a.date}T${a.startTime}`.localeCompare(`${b.date}T${b.startTime}`) ||
        a.name.localeCompare(b.name),
    )
    .map((tournament) => {
      const entries = db.tournamentEntries.filter((entry) => entry.tournamentId === tournament.id);
      const seeded = entries.filter((entry) => entry.seed !== null).length;
      return {
        tournament,
        venueName: tournament.venueId
          ? (db.venues.find((venue) => venue.id === tournament.venueId)?.name ?? "Unknown venue")
          : null,
        courtCount: tournament.courtIds.length,
        entryCount: entries.length,
        seededCount: seeded,
        unseededCount: entries.length - seeded,
        linkedEventNames: linkedEvents(db, tournament.id).map((event) => event.name),
      };
    });
}

export function deriveTournamentDetail(db: ClubDatabase, tournamentId: ID): TournamentDetailView | null {
  const tournament = db.tournaments.find((candidate) => candidate.id === tournamentId);
  if (!tournament) return null;

  const entries: TournamentEntryRow[] = db.tournamentEntries
    .filter((entry) => entry.tournamentId === tournament.id)
    .map((entry) => ({
      entry,
      playerNames: playerNames(db, entry),
      seeded: entry.seed !== null,
    }))
    .sort(
      (a, b) =>
        (a.entry.seed ?? Number.MAX_SAFE_INTEGER) - (b.entry.seed ?? Number.MAX_SAFE_INTEGER) ||
        a.entry.name.localeCompare(b.entry.name),
    );

  const seededCount = entries.filter((row) => row.seeded).length;
  const courts = tournament.courtIds
    .map((courtId) => db.courts.find((court) => court.id === courtId))
    .filter((court): court is Court => court !== undefined);

  return {
    tournament,
    venueName: tournament.venueId
      ? (db.venues.find((venue) => venue.id === tournament.venueId)?.name ?? "Unknown venue")
      : null,
    courts,
    entries,
    entryCount: entries.length,
    seededCount,
    unseededCount: entries.length - seededCount,
    linkedEvents: linkedEvents(db, tournament.id),
    matches: db.matches
      .filter((match) => match.tournamentId === tournament.id)
      .slice()
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    poolCount: db.tournamentPools.filter((pool) => pool.tournamentId === tournament.id).length,
  };
}
