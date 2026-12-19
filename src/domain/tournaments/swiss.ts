import type { ID, Match, TournamentEntry, TournamentMatchReference } from "../types";

/**
 * Pure Swiss standings derivation (Addendum §18.8, SW-1–SW-3). Uses only
 * stored references, matches and entries; never React, storage or a clock.
 */

export interface SwissStandingRow {
  entryId: ID;
  /** Original seed rank (1 = strongest). */
  seed: number;
  points: number;
  opponentsPoints: number;
  pointDifferential: number;
  pointsScored: number;
  played: number;
  byeCount: number;
  headToHeadWins: Set<ID>;
  opponents: Set<ID>;
}

export interface SwissStandings {
  rows: SwissStandingRow[];
  ordered: ID[];
}

function seedOf(entryId: ID, seedByEntry: ReadonlyMap<ID, number>): number {
  return seedByEntry.get(entryId) ?? Number.MAX_SAFE_INTEGER;
}

/**
 * Builds tournament points, opponents' points, differential and scored totals
 * from completed Swiss matches and explicit byes. Scheduled, in-progress and
 * void matches never count.
 */
export function deriveSwissStandings(
  entries: readonly TournamentEntry[],
  references: readonly TournamentMatchReference[],
  matches: readonly Match[],
  seedByEntry: ReadonlyMap<ID, number>,
): SwissStandings {
  const rowById = new Map<ID, SwissStandingRow>();
  for (const entry of entries) {
    rowById.set(entry.id, {
      entryId: entry.id,
      seed: seedOf(entry.id, seedByEntry),
      points: 0,
      opponentsPoints: 0,
      pointDifferential: 0,
      pointsScored: 0,
      played: 0,
      byeCount: 0,
      headToHeadWins: new Set(),
      opponents: new Set(),
    });
  }
  const matchById = new Map(matches.map((match) => [match.id, match]));
  for (const reference of references) {
    if (reference.stage !== "swiss") continue;
    if ((reference.byeEntryId ?? null) !== null) {
      const row = rowById.get(reference.byeEntryId!);
      if (row) {
        row.points += 1;
        row.byeCount += 1;
      }
      continue;
    }
    if (reference.matchId === null) continue;
    const match = matchById.get(reference.matchId);
    if (!match || match.status !== "completed" || match.winner === null) continue;
    const winnerSide = match.winner;
    const loserSide = winnerSide === "A" ? "B" : "A";
    const winnerEntry = reference.sideEntryIds?.[winnerSide] ?? null;
    const loserEntry = reference.sideEntryIds?.[loserSide] ?? null;
    if (winnerEntry === null || loserEntry === null) continue;
    const winnerRow = rowById.get(winnerEntry);
    const loserRow = rowById.get(loserEntry);
    if (!winnerRow || !loserRow) continue;
    winnerRow.points += 1;
    winnerRow.played += 1;
    loserRow.played += 1;
    winnerRow.headToHeadWins.add(loserEntry);
    winnerRow.opponents.add(loserEntry);
    loserRow.opponents.add(winnerEntry);
    for (const game of match.games) {
      const scoreA = game.scoreA;
      const scoreB = game.scoreB;
      const entryOnA = reference.sideEntryIds?.A ?? null;
      const entryOnB = reference.sideEntryIds?.B ?? null;
      const rowA = entryOnA === null ? undefined : rowById.get(entryOnA);
      const rowB = entryOnB === null ? undefined : rowById.get(entryOnB);
      if (rowA) {
        rowA.pointsScored += scoreA;
        rowA.pointDifferential += scoreA - scoreB;
      }
      if (rowB) {
        rowB.pointsScored += scoreB;
        rowB.pointDifferential += scoreB - scoreA;
      }
    }
  }
  for (const row of rowById.values()) {
    for (const opponentId of row.opponents) {
      row.opponentsPoints += rowById.get(opponentId)?.points ?? 0;
    }
  }
  const ordered = orderSwissStandings([...rowById.values()]);
  return { rows: [...rowById.values()], ordered };
}

/**
 * SW-2 order: tournament points, head-to-head only for an exactly-two tied
 * group that played, opponents' cumulative points, point differential, total
 * points scored, then original seed.
 */
export function orderSwissStandings(rows: readonly SwissStandingRow[]): ID[] {
  const tiedByPoints = new Map<number, number>();
  for (const row of rows) tiedByPoints.set(row.points, (tiedByPoints.get(row.points) ?? 0) + 1);
  return [...rows]
    .sort((a, b) => {
      const points = b.points - a.points;
      if (points !== 0) return points;
      if (tiedByPoints.get(a.points) === 2) {
        if (a.headToHeadWins.has(b.entryId)) return -1;
        if (b.headToHeadWins.has(a.entryId)) return 1;
      }
      const opponents = b.opponentsPoints - a.opponentsPoints;
      if (opponents !== 0) return opponents;
      const differential = b.pointDifferential - a.pointDifferential;
      if (differential !== 0) return differential;
      const scored = b.pointsScored - a.pointsScored;
      if (scored !== 0) return scored;
      return a.seed - b.seed;
    })
    .map((row) => row.entryId);
}
