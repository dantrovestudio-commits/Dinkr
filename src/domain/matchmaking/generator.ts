import type { ClubDatabase, ID, Match, MatchFormat, SessionParticipant } from "../types";
import { deriveMatchmakingPool } from "./eligibility";
import { playersPerMatch } from "./capacity";

/**
 * Owner-weighted automatic matchmaking (Addendum §18.2, M-1–M-6).
 *
 * Every valid single-match candidate is scored with the exact owner weights,
 * each factor normalized to 0–100 across the candidate set. The highest score
 * wins; exact ties are returned for explicit host selection with no invented
 * sporting tiebreak.
 */

export const MATCHMAKING_WEIGHTS = {
  fewerCompletedMatches: 0.3,
  longerWaiting: 0.3,
  balancedRatings: 0.25,
  repeatedPartners: 0.1,
  repeatedOpponents: 0.05,
} as const;

export interface MatchmakingCandidateRaw {
  /** Mean completed session matches of the candidate players. */
  completedMatches: number;
  /** Mean current waiting duration in milliseconds. */
  waitingMs: number;
  /** Absolute difference of team average ratings. */
  ratingDifference: number;
  /** Sum of prior partner-pair counts in completed session matches. */
  partnerRepeat: number;
  /** Sum over cross-side pairs of prior matches where they opposed each other. */
  opponentRepeat: number;
}

export interface MatchmakingCandidateScores {
  completedMatches: number;
  waiting: number;
  balance: number;
  partners: number;
  opponents: number;
  total: number;
}

export interface MatchmakingCandidate {
  sideA: ID[];
  sideB: ID[];
  teamAverageA: number;
  teamAverageB: number;
  raw: MatchmakingCandidateRaw;
  scores: MatchmakingCandidateScores;
}

export interface MatchmakingDecision {
  sessionId: ID;
  format: MatchFormat;
  playersPerMatch: number;
  /** Deterministically chosen free court, or null when none is free. */
  courtId: ID | null;
  candidatesEvaluated: number;
  bestScore: number | null;
  /** Highest-scoring candidates, ordered by a stable presentation key only. */
  best: MatchmakingCandidate[];
  tied: boolean;
  excluded: Array<{ playerId: ID; playerName: string; reason: string }>;
  /** Waiting interval start per candidate player, derived from attendance. */
  waiting: Array<{ playerId: ID; playerName: string; waitingSince: string | null }>;
}

function sideOf(match: Match, playerId: ID): "A" | "B" | null {
  if (match.sides.A.players.some((player) => player.playerId === playerId)) return "A";
  if (match.sides.B.players.some((player) => player.playerId === playerId)) return "B";
  return null;
}

export function sessionCompletedMatches(db: ClubDatabase, sessionId: ID): Match[] {
  return db.matches
    .filter((match) => match.sessionId === sessionId && match.status === "completed")
    .slice()
    .sort((a, b) => (a.completedAt ?? "").localeCompare(b.completedAt ?? "") || a.id.localeCompare(b.id));
}

/** Partner/opponent repeat counts derived from completed session matches only. */
function historyCounts(db: ClubDatabase, sessionId: ID) {
  const partner = new Map<string, number>();
  const opponent = new Map<string, number>();
  const key = (a: ID, b: ID) => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);
  for (const match of sessionCompletedMatches(db, sessionId)) {
    for (const side of ["A", "B"] as const) {
      const players = match.sides[side].players.map((player) => player.playerId);
      for (let i = 0; i < players.length; i += 1) {
        for (let j = i + 1; j < players.length; j += 1) {
          const k = key(players[i], players[j]);
          partner.set(k, (partner.get(k) ?? 0) + 1);
        }
      }
      const opposite = side === "A" ? "B" : "A";
      for (const p of players) {
        for (const o of match.sides[opposite].players) {
          const k = key(p, o.playerId);
          opponent.set(k, (opponent.get(k) ?? 0) + 1);
        }
      }
    }
  }
  return {
    partnerCount: (a: ID, b: ID) => partner.get(key(a, b)) ?? 0,
    opponentCount: (a: ID, b: ID) => opponent.get(key(a, b)) ?? 0,
  };
}

function completedCount(db: ClubDatabase, sessionId: ID, playerId: ID): number {
  return db.matches.filter(
    (match) => match.sessionId === sessionId && match.status === "completed" && sideOf(match, playerId) !== null,
  ).length;
}

/**
 * Rest-required when the player appeared in the most recent completed match
 * or no other session match has completed since their last appearance.
 */
export function isRestRequired(db: ClubDatabase, sessionId: ID, playerId: ID): boolean {
  const completed = sessionCompletedMatches(db, sessionId);
  let lastIndex = -1;
  completed.forEach((match, index) => {
    if (sideOf(match, playerId) !== null) lastIndex = index;
  });
  if (lastIndex < 0) return false;
  return completed.length - 1 - lastIndex === 0;
}

function reservedPlayerIds(db: ClubDatabase, sessionId: ID): Set<ID> {
  const reserved = new Set<ID>();
  for (const match of db.matches) {
    if (match.sessionId !== sessionId) continue;
    if (match.status !== "scheduled" && match.status !== "in-progress") continue;
    for (const player of [...match.sides.A.players, ...match.sides.B.players]) reserved.add(player.playerId);
  }
  return reserved;
}

function waitingStart(participant: SessionParticipant): string | null {
  return participant.lastAvailableAt ?? participant.arrivedAt;
}

interface EligiblePlayer {
  playerId: ID;
  playerName: string;
  rating: number;
  waitingMs: number;
  waitingSince: string | null;
  completed: number;
}

function combinations<T>(items: T[], size: number): T[][] {
  const result: T[][] = [];
  const current: T[] = [];
  const walk = (start: number) => {
    if (current.length === size) {
      result.push([...current]);
      return;
    }
    for (let index = start; index < items.length; index += 1) {
      current.push(items[index]);
      walk(index + 1);
      current.pop();
    }
  };
  walk(0);
  return result;
}

function teamAverage(ids: ID[], ratingOf: Map<ID, number>): number {
  return ids.reduce((sum, id) => sum + (ratingOf.get(id) ?? 0), 0) / ids.length;
}

function candidateKey(candidate: Pick<MatchmakingCandidate, "sideA" | "sideB">): string {
  const a = [...candidate.sideA].sort().join(",");
  const b = [...candidate.sideB].sort().join(",");
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function normalize(values: number[], higherIsBetter: boolean): number[] {
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (min === max) return values.map(() => 100);
  return values.map((value) =>
    higherIsBetter ? (100 * (value - min)) / (max - min) : (100 * (max - value)) / (max - min),
  );
}

export interface MatchmakingOptions {
  /** Restricts generation to these courts (defaults to all session courts). */
  courtIds?: ID[];
  /**
   * Host override: include players at/above the soft maximum or in rest.
   * The override is recorded by the calling command.
   */
  overrideSoftMax?: boolean;
  overrideRest?: boolean;
}

export function generateMatchmakingDecision(
  db: ClubDatabase,
  sessionId: ID,
  nowIso: string,
  options: MatchmakingOptions = {},
): MatchmakingDecision | null {
  const pool = deriveMatchmakingPool(db, sessionId);
  if (!pool) return null;
  const session = db.openPlaySessions.find((candidate) => candidate.id === sessionId);
  if (!session) return null;
  const nowMs = Date.parse(nowIso);
  const reserved = reservedPlayerIds(db, sessionId);
  const excluded: MatchmakingDecision["excluded"] = [];

  const base: EligiblePlayer[] = [];
  for (const player of pool.players) {
    if (!player.assignable) {
      excluded.push({
        playerId: player.playerId,
        playerName: player.playerName,
        reason: player.unavailableReason ?? `Attendance: ${player.attendance}`,
      });
      continue;
    }
    if (reserved.has(player.playerId)) {
      excluded.push({ playerId: player.playerId, playerName: player.playerName, reason: "Reserved by a scheduled or in-progress match" });
      continue;
    }
    const participant = db.sessionParticipants.find((row) => row.id === player.participantId);
    const since = participant ? waitingStart(participant) : null;
    const sinceMs = since ? Date.parse(since) : Number.NaN;
    base.push({
      playerId: player.playerId,
      playerName: player.playerName,
      rating: player.rating,
      waitingMs: Number.isFinite(sinceMs) ? Math.max(0, nowMs - sinceMs) : 0,
      waitingSince: since,
      completed: completedCount(db, sessionId, player.playerId),
    });
  }

  const perMatch = playersPerMatch(session.format);

  // Soft maximum: exclude at/above it while enough below-limit players remain.
  let eligible = base;
  const softMax = session.maxGamesPerPlayer;
  if (softMax !== null && !options.overrideSoftMax) {
    const below = eligible.filter((player) => player.completed < softMax);
    if (below.length >= perMatch) {
      for (const player of eligible) {
        if (player.completed >= softMax) {
          excluded.push({
            playerId: player.playerId,
            playerName: player.playerName,
            reason: `At/above the soft maximum of ${softMax} completed matches`,
          });
        }
      }
      eligible = below;
    }
  }

  // Rest: exclude rest-required players while enough rested players remain.
  if (!options.overrideRest) {
    const rested = eligible.filter((player) => !isRestRequired(db, sessionId, player.playerId));
    if (rested.length >= perMatch) {
      for (const player of eligible) {
        if (isRestRequired(db, sessionId, player.playerId)) {
          excluded.push({ playerId: player.playerId, playerName: player.playerName, reason: "Rest required after consecutive appearance" });
        }
      }
      eligible = rested;
    }
  }

  const courtFilter = options.courtIds ? new Set(options.courtIds) : null;
  const freeCourts = pool.availableCourts.filter((court) => !courtFilter || courtFilter.has(court.courtId));
  const decisionBase = {
    sessionId,
    format: session.format,
    playersPerMatch: perMatch,
    courtId: freeCourts[0]?.courtId ?? null,
    excluded,
    waiting: eligible.map((player) => ({
      playerId: player.playerId,
      playerName: player.playerName,
      waitingSince: player.waitingSince,
    })),
  };
  if (eligible.length < perMatch || freeCourts.length === 0) {
    return { ...decisionBase, candidatesEvaluated: 0, bestScore: null, best: [], tied: false };
  }

  const history = historyCounts(db, sessionId);
  const ratingOf = new Map(eligible.map((player) => [player.playerId, player.rating]));
  const byId = new Map(eligible.map((player) => [player.playerId, player]));
  const drafts: Array<{ sideA: ID[]; sideB: ID[] }> = [];
  if (perMatch === 2) {
    for (const pair of combinations(eligible.map((player) => player.playerId), 2)) {
      drafts.push({ sideA: [pair[0]], sideB: [pair[1]] });
    }
  } else {
    for (const four of combinations(eligible.map((player) => player.playerId), 4)) {
      const [a, b, c, d] = four;
      // Three unique team splits; the [i,j] vs [k,l] labels are symmetric for every factor.
      drafts.push({ sideA: [a, b], sideB: [c, d] });
      drafts.push({ sideA: [a, c], sideB: [b, d] });
      drafts.push({ sideA: [a, d], sideB: [b, c] });
    }
  }

  const rawCandidates = drafts.map((draft) => {
    const players = [...draft.sideA, ...draft.sideB];
    const average = (ids: ID[]) => ids.reduce((sum, id) => sum + (ratingOf.get(id) ?? 0), 0) / ids.length;
    const teamAverageA = average(draft.sideA);
    const teamAverageB = average(draft.sideB);
    let partnerRepeat = 0;
    for (const side of [draft.sideA, draft.sideB]) {
      for (let i = 0; i < side.length; i += 1) {
        for (let j = i + 1; j < side.length; j += 1) partnerRepeat += history.partnerCount(side[i], side[j]);
      }
    }
    let opponentRepeat = 0;
    for (const a of draft.sideA) for (const b of draft.sideB) opponentRepeat += history.opponentCount(a, b);
    const completedMatches =
      players.reduce((sum, id) => sum + (byId.get(id)?.completed ?? 0), 0) / players.length;
    const waitingMs = players.reduce((sum, id) => sum + (byId.get(id)?.waitingMs ?? 0), 0) / players.length;
    return {
      ...draft,
      teamAverageA,
      teamAverageB,
      raw: {
        completedMatches,
        waitingMs,
        ratingDifference: Math.abs(teamAverageA - teamAverageB),
        partnerRepeat,
        opponentRepeat,
      } satisfies MatchmakingCandidateRaw,
    };
  });

  const gamesScores = normalize(rawCandidates.map((candidate) => candidate.raw.completedMatches), false);
  const waitingScores = normalize(rawCandidates.map((candidate) => candidate.raw.waitingMs), true);
  const balanceScores = normalize(rawCandidates.map((candidate) => candidate.raw.ratingDifference), false);
  const partnerScores = normalize(rawCandidates.map((candidate) => candidate.raw.partnerRepeat), false);
  const opponentScores = normalize(rawCandidates.map((candidate) => candidate.raw.opponentRepeat), false);

  const candidates: MatchmakingCandidate[] = rawCandidates.map((candidate, index) => {
    const scores = {
      completedMatches: gamesScores[index],
      waiting: waitingScores[index],
      balance: balanceScores[index],
      partners: partnerScores[index],
      opponents: opponentScores[index],
    };
    const total =
      MATCHMAKING_WEIGHTS.fewerCompletedMatches * scores.completedMatches +
      MATCHMAKING_WEIGHTS.longerWaiting * scores.waiting +
      MATCHMAKING_WEIGHTS.balancedRatings * scores.balance +
      MATCHMAKING_WEIGHTS.repeatedPartners * scores.partners +
      MATCHMAKING_WEIGHTS.repeatedOpponents * scores.opponents;
    return { ...candidate, scores: { ...scores, total } };
  });

  let bestScore = -Infinity;
  for (const candidate of candidates) bestScore = Math.max(bestScore, candidate.scores.total);
  const best = candidates
    .filter((candidate) => Math.abs(candidate.scores.total - bestScore) <= 1e-12)
    .sort((a, b) => candidateKey(a).localeCompare(candidateKey(b)));

  return {
    ...decisionBase,
    candidatesEvaluated: candidates.length,
    bestScore,
    best,
    tied: best.length > 1,
  };
}

/** Average rating of a side, exported for UI display. */
export function averageRating(ids: ID[], ratingOf: Map<ID, number>): number {
  return teamAverage(ids, ratingOf);
}
