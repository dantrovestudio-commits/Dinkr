import type { ClubDatabase, ID, Match, SideId } from "../types";
import {
  MATCHMAKING_NOT_COMPUTABLE,
  type PlayerCount,
  type PlayerPriorityMetrics,
  type PriorityMetricsResult,
} from "./types";

/**
 * Raw priority data for PRD §7.2. Every value is a fact, never a score:
 * no weights, coefficients, composite ranking or chosen waiting-time rule.
 * The current time is injected so results are deterministic in tests.
 */

function sideOf(match: Match, playerId: ID): SideId | null {
  if (match.sides.A.players.some((player) => player.playerId === playerId)) return "A";
  if (match.sides.B.players.some((player) => player.playerId === playerId)) return "B";
  return null;
}

export function completedSessionMatchesForPlayer(
  db: ClubDatabase,
  sessionId: ID,
  playerId: ID,
): Match[] {
  return db.matches.filter(
    (match) => match.sessionId === sessionId && match.status === "completed" && sideOf(match, playerId) !== null,
  );
}

function millisecondsSince(now: Date, iso: string | null): number | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return null;
  return Math.max(0, now.getTime() - parsed);
}

export function derivePriorityMetrics(
  db: ClubDatabase,
  sessionId: ID,
  now: Date,
): PriorityMetricsResult | null {
  const session = db.openPlaySessions.find((candidate) => candidate.id === sessionId);
  if (!session) return null;

  const completed = db.matches.filter(
    (match) => match.sessionId === session.id && match.status === "completed",
  );
  const nameOf = (playerId: ID) => db.players.find((player) => player.id === playerId)?.fullName ?? playerId;
  const toCounts = (counts: Map<ID, number>): PlayerCount[] =>
    [...counts.entries()]
      .map(([playerId, count]) => ({ playerId, playerName: nameOf(playerId), count }))
      .sort((a, b) => a.playerName.localeCompare(b.playerName) || a.playerId.localeCompare(b.playerId));

  const players: PlayerPriorityMetrics[] = db.sessionParticipants
    .filter((participant) => participant.sessionId === session.id)
    .map((participant) => {
      const involved = completed.filter((match) => sideOf(match, participant.playerId) !== null);
      let gamesPlayed = 0;
      let gamesWon = 0;
      let matchWins = 0;
      let matchLosses = 0;
      let lastCompletedAt: string | null = null;
      const partners = new Map<ID, number>();
      const opponents = new Map<ID, number>();

      for (const match of involved) {
        const side = sideOf(match, participant.playerId)!;
        if (match.winner === side) matchWins += 1;
        else if (match.winner !== null) matchLosses += 1;
        if (match.completedAt && (lastCompletedAt === null || match.completedAt > lastCompletedAt)) {
          lastCompletedAt = match.completedAt;
        }
        for (const game of match.games) {
          gamesPlayed += 1;
          if (game.winner === side) gamesWon += 1;
        }
        for (const partner of match.sides[side].players) {
          if (partner.playerId === participant.playerId) continue;
          partners.set(partner.playerId, (partners.get(partner.playerId) ?? 0) + 1);
        }
        const opposite = side === "A" ? "B" : "A";
        for (const opponent of match.sides[opposite].players) {
          opponents.set(opponent.playerId, (opponents.get(opponent.playerId) ?? 0) + 1);
        }
      }

      const waitingSinceArrivalMs = millisecondsSince(now, participant.arrivedAt);
      const waitingSinceLastMatchMs =
        millisecondsSince(now, lastCompletedAt) ?? waitingSinceArrivalMs;

      return {
        playerId: participant.playerId,
        playerName: nameOf(participant.playerId),
        completedMatches: involved.length,
        gamesPlayed,
        gamesWon,
        matchWins,
        matchLosses,
        lastCompletedAt,
        waitingSinceArrivalMs,
        waitingSinceLastMatchMs,
        partnerCounts: toCounts(partners),
        opponentCounts: toCounts(opponents),
        maxGamesReached:
          session.maxGamesPerPlayer !== null && involved.length >= session.maxGamesPerPlayer,
        consecutiveSitOuts: null,
      };
    })
    .sort((a, b) => a.playerName.localeCompare(b.playerName) || a.playerId.localeCompare(b.playerId));

  return {
    players,
    maxGamesPerPlayer: session.maxGamesPerPlayer,
    notComputable: [...MATCHMAKING_NOT_COMPUTABLE],
  };
}
