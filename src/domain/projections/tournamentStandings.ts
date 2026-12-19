import type { ClubDatabase, ID, TournamentEntry } from "../types";
import { deriveRoundRobin } from "./tournamentBoard";

/**
 * Round-robin standings projection (PRD §10.7, §10.8).
 *
 * Only completed, valid round-robin matches count. BYEs are never wins or
 * played matches. Ordering follows the PRD exactly: match wins, head-to-head
 * only when exactly two entries are tied, point differential, points scored.
 * Entries still tied after that are marked unresolved rather than ordered by
 * an invented rule.
 */

export interface StandingRow {
  entryId: ID;
  entryName: string;
  playerNames: string[];
  status: TournamentEntry["status"];
  played: number;
  wins: number;
  losses: number;
  pointsFor: number;
  pointsAgainst: number;
  differential: number;
  remaining: number;
  byes: number;
  /** Shared position for unresolved ties, labelled `T#` by the UI. */
  position: number | null;
  tied: boolean;
}

export interface StandingsTie {
  entryIds: ID[];
  entryNames: string[];
  reason: string;
}

export interface StandingsView {
  rows: StandingRow[];
  ties: StandingsTie[];
  completedMatches: number;
  scheduledMatches: number;
  inProgressMatches: number;
  voidMatches: number;
  totalMatches: number;
  hasResults: boolean;
  inconsistencies: string[];
}

interface Totals {
  played: number;
  wins: number;
  losses: number;
  pointsFor: number;
  pointsAgainst: number;
  remaining: number;
  byes: number;
}

function pairKey(a: ID, b: ID): string {
  return [a, b].sort().join("|");
}

function headToHeadWins(headToHead: Map<string, Map<ID, number>>, forEntry: ID, againstEntry: ID): number {
  return headToHead.get(pairKey(forEntry, againstEntry))?.get(forEntry) ?? 0;
}

function rankRows(
  rows: StandingRow[],
  headToHead: Map<string, Map<ID, number>>,
): { rows: StandingRow[]; ties: StandingsTie[] } {
  const byWins = new Map<number, StandingRow[]>();
  for (const row of rows) byWins.set(row.wins, [...(byWins.get(row.wins) ?? []), row]);

  const ordered: StandingRow[] = [];
  const ties: StandingsTie[] = [];
  let position = 1;

  for (const wins of [...byWins.keys()].sort((a, b) => b - a)) {
    const group = byWins.get(wins)!;
    let orderedGroup = [...group];
    let headToHeadDecided = false;
    if (group.length === 2) {
      const [a, b] = group;
      const aWins = headToHeadWins(headToHead, a.entryId, b.entryId);
      const bWins = headToHeadWins(headToHead, b.entryId, a.entryId);
      if (aWins !== bWins) {
        orderedGroup = aWins > bWins ? [a, b] : [b, a];
        headToHeadDecided = true;
      }
    }
    if (!headToHeadDecided) {
      orderedGroup.sort(
        (a, b) =>
          b.differential - a.differential ||
          b.pointsFor - a.pointsFor ||
          a.entryName.localeCompare(b.entryName),
      );
    }

    const tieStart = new Map<ID, number>();
    if (!headToHeadDecided) {
      let index = 0;
      while (index < orderedGroup.length) {
        let end = index + 1;
        while (
          end < orderedGroup.length &&
          orderedGroup[end].differential === orderedGroup[index].differential &&
          orderedGroup[end].pointsFor === orderedGroup[index].pointsFor
        ) {
          end += 1;
        }
        if (end - index > 1) {
          const tied = orderedGroup.slice(index, end);
          const shared = position + index;
          for (const row of tied) tieStart.set(row.entryId, shared);
          ties.push({
            entryIds: tied.map((row) => row.entryId),
            entryNames: tied.map((row) => row.entryName),
            reason:
              "Equal on match wins, point differential and points scored; the PRD defines no further tie-break.",
          });
        }
        index = end;
      }
    }

    orderedGroup.forEach((row, index) => {
      const tiedPosition = tieStart.get(row.entryId);
      ordered.push({
        ...row,
        tied: tiedPosition !== undefined,
        position: tiedPosition ?? position + index,
      });
    });
    position += orderedGroup.length;
  }

  return { rows: ordered, ties };
}

export function deriveTournamentStandings(db: ClubDatabase, tournamentId: ID): StandingsView | null {
  const tournament = db.tournaments.find((candidate) => candidate.id === tournamentId);
  if (!tournament) return null;
  const roundRobin = deriveRoundRobin(db, tournamentId);
  if (!roundRobin) return null;

  const entries = db.tournamentEntries.filter((entry) => entry.tournamentId === tournamentId);
  const entryById = new Map(entries.map((entry) => [entry.id, entry]));
  const totals = new Map<ID, Totals>(
    entries.map((entry) => [
      entry.id,
      { played: 0, wins: 0, losses: 0, pointsFor: 0, pointsAgainst: 0, remaining: 0, byes: 0 },
    ]),
  );
  const headToHead = new Map<string, Map<ID, number>>();
  const inconsistencies: string[] = [];
  const countedMatches = new Set<ID>();
  let completedMatches = 0;
  let scheduledMatches = 0;
  let inProgressMatches = 0;
  let voidMatches = 0;

  const playerNames = (entry: TournamentEntry) =>
    entry.playerIds.map(
      (playerId) => db.players.find((player) => player.id === playerId)?.fullName ?? playerId,
    );

  for (const round of roundRobin.rounds) {
    if (round.byeEntryId) totals.get(round.byeEntryId)!.byes += 1;
    for (const view of round.matches) {
      const a = view.reference.slotA.type === "entrant" ? view.reference.slotA.entryId : null;
      const b = view.reference.slotB.type === "entrant" ? view.reference.slotB.entryId : null;
      if (!a || !b || !entryById.has(a) || !entryById.has(b)) {
        inconsistencies.push(`Round ${round.round} references an unknown entry.`);
        continue;
      }
      const referenceMatchId = view.reference.matchId;
      if (referenceMatchId === null) {
        inconsistencies.push(`Round ${round.round} references a bracket node without a match.`);
        continue;
      }
      if (countedMatches.has(referenceMatchId)) {
        inconsistencies.push(`Match ${referenceMatchId} is referenced more than once.`);
        continue;
      }
      countedMatches.add(referenceMatchId);
      const match = view.match;
      if (!match) {
        inconsistencies.push(`Round ${round.round} references a missing match.`);
        continue;
      }

      if (match.status === "scheduled") {
        scheduledMatches += 1;
        totals.get(a)!.remaining += 1;
        totals.get(b)!.remaining += 1;
      } else if (match.status === "in-progress") {
        inProgressMatches += 1;
      } else if (match.status === "void") {
        voidMatches += 1;
      } else {
        if (match.winner === null) {
          inconsistencies.push(`Match ${match.id} is completed without a winner.`);
          continue;
        }
        completedMatches += 1;
        const sideA = totals.get(a)!;
        const sideB = totals.get(b)!;
        sideA.played += 1;
        sideB.played += 1;
        const winner = match.winner === "A" ? a : b;
        const loser = match.winner === "A" ? b : a;
        totals.get(winner)!.wins += 1;
        totals.get(loser)!.losses += 1;
        let pointsA = 0;
        let pointsB = 0;
        for (const game of match.games) {
          pointsA += game.scoreA;
          pointsB += game.scoreB;
        }
        sideA.pointsFor += pointsA;
        sideA.pointsAgainst += pointsB;
        sideB.pointsFor += pointsB;
        sideB.pointsAgainst += pointsA;
        const key = pairKey(a, b);
        const record = headToHead.get(key) ?? new Map<ID, number>();
        record.set(winner, (record.get(winner) ?? 0) + 1);
        headToHead.set(key, record);
      }
    }
  }

  const rawRows: StandingRow[] = entries.map((entry) => {
    const total = totals.get(entry.id)!;
    return {
      entryId: entry.id,
      entryName: entry.name,
      playerNames: playerNames(entry),
      status: entry.status,
      played: total.played,
      wins: total.wins,
      losses: total.losses,
      pointsFor: total.pointsFor,
      pointsAgainst: total.pointsAgainst,
      differential: total.pointsFor - total.pointsAgainst,
      remaining: total.remaining,
      byes: total.byes,
      position: null,
      tied: false,
    };
  });

  const ranked =
    completedMatches > 0
      ? rankRows(rawRows, headToHead)
      : {
          rows: rawRows
            .sort((a, b) => a.entryName.localeCompare(b.entryName))
            .map((row) => ({ ...row, position: null, tied: false })),
          ties: [],
        };

  return {
    rows: ranked.rows,
    ties: ranked.ties,
    completedMatches,
    scheduledMatches,
    inProgressMatches,
    voidMatches,
    totalMatches: completedMatches + scheduledMatches + inProgressMatches + voidMatches,
    hasResults: completedMatches > 0,
    inconsistencies,
  };
}

// ————— Pool standings (P-3, P-5) —————

export interface PoolStandingsGroup {
  poolId: ID;
  poolName: string;
  rows: StandingRow[];
  ties: StandingsTie[];
  completedMatches: number;
  scheduledMatches: number;
  inProgressMatches: number;
  totalMatches: number;
  /** True when every pool fixture is resolved (completed or void). */
  resolved: boolean;
}

/**
 * Per-pool standings over completed pool matches only. Administrative
 * forfeits count through their owner-defined administrative scores (their
 * stored games); scheduled, in-progress and void matches never count.
 * Unresolved sporting ties are flagged, never ordered by an invented rule.
 */
export function derivePoolStandings(db: ClubDatabase, tournamentId: ID): PoolStandingsGroup[] | null {
  const tournament = db.tournaments.find((candidate) => candidate.id === tournamentId);
  if (!tournament) return null;
  const entries = db.tournamentEntries.filter((entry) => entry.tournamentId === tournamentId);
  const entryById = new Map(entries.map((entry) => [entry.id, entry]));
  const matchById = new Map(db.matches.map((match) => [match.id, match]));
  const pools = db.tournamentPools
    .filter((pool) => pool.tournamentId === tournamentId)
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));

  return pools.map((pool) => {
    const poolEntries = pool.entryIds
      .map((entryId) => entryById.get(entryId))
      .filter((entry): entry is TournamentEntry => entry !== undefined);
    const totals = new Map<ID, Totals>(
      poolEntries.map((entry) => [
        entry.id,
        { played: 0, wins: 0, losses: 0, pointsFor: 0, pointsAgainst: 0, remaining: 0, byes: 0 },
      ]),
    );
    const headToHead = new Map<string, Map<ID, number>>();
    let completedMatches = 0;
    let scheduledMatches = 0;
    let inProgressMatches = 0;

    const references = db.tournamentMatchReferences.filter(
      (reference) => reference.tournamentId === tournamentId && reference.stage === "pool" && reference.poolId === pool.id,
    );
    for (const reference of references) {
      const a = reference.sideEntryIds?.A ?? (reference.slotA.type === "entrant" ? reference.slotA.entryId : null);
      const b = reference.sideEntryIds?.B ?? (reference.slotB.type === "entrant" ? reference.slotB.entryId : null);
      if (!a || !b || !totals.has(a) || !totals.has(b)) continue;
      const match = reference.matchId === null ? null : matchById.get(reference.matchId);
      if (!match || match.status === "scheduled") {
        scheduledMatches += 1;
        totals.get(a)!.remaining += 1;
        totals.get(b)!.remaining += 1;
        continue;
      }
      if (match.status === "in-progress") {
        inProgressMatches += 1;
        continue;
      }
      if (match.status !== "completed" || match.winner === null) continue;
      completedMatches += 1;
      const sideA = totals.get(a)!;
      const sideB = totals.get(b)!;
      sideA.played += 1;
      sideB.played += 1;
      const winner = match.winner === "A" ? a : b;
      const loser = match.winner === "A" ? b : a;
      totals.get(winner)!.wins += 1;
      totals.get(loser)!.losses += 1;
      let pointsA = 0;
      let pointsB = 0;
      for (const game of match.games) {
        pointsA += game.scoreA;
        pointsB += game.scoreB;
      }
      sideA.pointsFor += pointsA;
      sideA.pointsAgainst += pointsB;
      sideB.pointsFor += pointsB;
      sideB.pointsAgainst += pointsA;
      const key = pairKey(a, b);
      const record = headToHead.get(key) ?? new Map<ID, number>();
      record.set(winner, (record.get(winner) ?? 0) + 1);
      headToHead.set(key, record);
    }

    const rawRows: StandingRow[] = poolEntries.map((entry) => {
      const total = totals.get(entry.id)!;
      return {
        entryId: entry.id,
        entryName: entry.name,
        playerNames: entry.playerIds.map(
          (playerId) => db.players.find((player) => player.id === playerId)?.fullName ?? playerId,
        ),
        status: entry.status,
        played: total.played,
        wins: total.wins,
        losses: total.losses,
        pointsFor: total.pointsFor,
        pointsAgainst: total.pointsAgainst,
        differential: total.pointsFor - total.pointsAgainst,
        remaining: total.remaining,
        byes: total.byes,
        position: null,
        tied: false,
      };
    });
    const ranked =
      completedMatches > 0
        ? rankRows(rawRows, headToHead)
        : {
            rows: rawRows
              .sort((a, b) => a.entryName.localeCompare(b.entryName))
              .map((row) => ({ ...row, position: null, tied: false })),
            ties: [],
          };
    return {
      poolId: pool.id,
      poolName: pool.name,
      rows: ranked.rows,
      ties: ranked.ties,
      completedMatches,
      scheduledMatches,
      inProgressMatches,
      totalMatches: references.length,
      resolved: scheduledMatches === 0 && inProgressMatches === 0,
    };
  });
}
