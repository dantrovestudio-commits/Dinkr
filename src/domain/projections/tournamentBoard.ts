import type { ClubDatabase, Court, Event, ID, Match, Tournament, TournamentEntry, TournamentMatchReference } from "../types";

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

// ————— Round Robin fixture view (M9.2) —————

const ACTIVE_ENTRY_STATUSES = ["active", "checked-in", "late"];

export interface RoundRobinMatchView {
  reference: TournamentMatchReference;
  match: Match | null;
  sideAName: string;
  sideBName: string;
}

export interface RoundRobinRoundView {
  round: number;
  matches: RoundRobinMatchView[];
  byeEntryId: ID | null;
  byeEntryName: string | null;
}

export interface RoundRobinView {
  generated: boolean;
  rounds: RoundRobinRoundView[];
  totalRounds: number;
  totalMatches: number;
  expectedMatches: number;
  stale: boolean;
  staleReason: string | null;
  hasResults: boolean;
}

function entrantId(reference: TournamentMatchReference, slot: "slotA" | "slotB"): ID | null {
  const value = reference[slot];
  return value.type === "entrant" ? value.entryId : null;
}

/**
 * Groups stored round-robin references by round, derives BYEs (never stored as
 * matches), and reports whether the fixtures still match the active roster.
 */
export function deriveRoundRobin(db: ClubDatabase, tournamentId: ID): RoundRobinView | null {
  const tournament = db.tournaments.find((candidate) => candidate.id === tournamentId);
  if (!tournament) return null;

  const entries = db.tournamentEntries.filter(
    (entry) => entry.tournamentId === tournamentId && ACTIVE_ENTRY_STATUSES.includes(entry.status),
  );
  const entryById = new Map(entries.map((entry) => [entry.id, entry]));
  const matchById = new Map(db.matches.map((match) => [match.id, match]));
  const references = db.tournamentMatchReferences
    .map((reference, index) => ({ reference, index }))
    .filter(({ reference }) => reference.tournamentId === tournamentId && reference.stage === "round-robin")
    .sort((a, b) => a.reference.round - b.reference.round || a.index - b.index)
    .map(({ reference }) => reference);

  const roundsMap = new Map<number, RoundRobinMatchView[]>();
  for (const reference of references) {
    const a = entrantId(reference, "slotA");
    const b = entrantId(reference, "slotB");
    const view: RoundRobinMatchView = {
      reference,
      match: reference.matchId === null ? null : (matchById.get(reference.matchId) ?? null),
      sideAName: a ? (entryById.get(a)?.name ?? "Unknown entry") : "Unknown slot",
      sideBName: b ? (entryById.get(b)?.name ?? "Unknown entry") : "Unknown slot",
    };
    roundsMap.set(reference.round, [...(roundsMap.get(reference.round) ?? []), view]);
  }
  const rounds: RoundRobinRoundView[] = [...roundsMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([round, matches]) => {
      const used = new Set(
        matches.flatMap(({ reference }) => [entrantId(reference, "slotA"), entrantId(reference, "slotB")]),
      );
      const unused = entries.filter((entry) => !used.has(entry.id));
      const byeEntry = entries.length % 2 === 1 && unused.length === 1 ? unused[0] : null;
      return {
        round,
        matches,
        byeEntryId: byeEntry?.id ?? null,
        byeEntryName: byeEntry?.name ?? null,
      };
    });

  const expectedMatches = entries.length >= 2 ? (entries.length * (entries.length - 1)) / 2 : 0;
  const expectedPairs = new Set<string>();
  for (let i = 0; i < entries.length; i += 1) {
    for (let j = i + 1; j < entries.length; j += 1) {
      expectedPairs.add([entries[i].id, entries[j].id].sort().join("|"));
    }
  }
  const storedPairs = new Set(
    references.map((reference) => {
      const a = entrantId(reference, "slotA");
      const b = entrantId(reference, "slotB");
      return a && b ? [a, b].sort().join("|") : `invalid-${reference.id}`;
    }),
  );
  const stale =
    references.length !== expectedMatches ||
    storedPairs.size !== expectedPairs.size ||
    [...expectedPairs].some((pair) => !storedPairs.has(pair));
  const hasResults = references.some((reference) => {
    const match = reference.matchId === null ? null : matchById.get(reference.matchId);
    return !match || match.status !== "scheduled";
  });

  return {
    generated: references.length > 0,
    rounds,
    totalRounds: rounds.length,
    totalMatches: references.length,
    expectedMatches,
    stale,
    staleReason:
      references.length === 0
        ? null
        : stale
          ? "The active roster changed after generation, or stored fixtures do not match it. Regenerate the fixtures."
          : null,
    hasResults,
  };
}
