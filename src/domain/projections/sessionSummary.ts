import type { ClubDatabase, ID, Match, OpenPlaySession, SessionParticipant } from "../types";

/**
 * Derived session metrics (PRD §6.4). Completed matches and individual games
 * are counted separately; waiting information is raw timestamps because the
 * PRD has not defined a ranking rule (§7.6).
 */

export interface SessionPlayerMetric {
  participant: SessionParticipant;
  playerName: string;
  completedMatches: number;
  matchWins: number;
  matchLosses: number;
  gamesPlayed: number;
  gamesWon: number;
}

export interface SessionSummary {
  session: OpenPlaySession;
  scheduled: number;
  inProgress: number;
  completed: number;
  void: number;
  completedGames: number;
  participants: number;
  onSite: number;
  players: SessionPlayerMetric[];
  waiting: Array<{ playerName: string; arrivedAt: string | null; lastAvailableAt: string | null }>;
}

function sideOf(match: Match, playerId: ID): "A" | "B" | null {
  if (match.sides.A.players.some((player) => player.playerId === playerId)) return "A";
  if (match.sides.B.players.some((player) => player.playerId === playerId)) return "B";
  return null;
}

export function deriveSessionSummary(db: ClubDatabase, sessionId: ID): SessionSummary | null {
  const session = db.openPlaySessions.find((candidate) => candidate.id === sessionId);
  if (!session) return null;

  const sessionMatches = db.matches.filter((match) => match.sessionId === sessionId);
  const completedMatches = sessionMatches.filter((match) => match.status === "completed");
  const participants = db.sessionParticipants.filter((participant) => participant.sessionId === sessionId);

  const players: SessionPlayerMetric[] = participants
    .map((participant) => {
      const player = db.players.find((candidate) => candidate.id === participant.playerId);
      let completed = 0;
      let wins = 0;
      let losses = 0;
      let gamesPlayed = 0;
      let gamesWon = 0;
      for (const match of completedMatches) {
        const side = sideOf(match, participant.playerId);
        if (!side) continue;
        completed += 1;
        if (match.winner === side) wins += 1;
        else if (match.winner !== null) losses += 1;
        gamesPlayed += match.games.length;
        gamesWon += match.games.filter((game) => game.winner === side).length;
      }
      return {
        participant,
        playerName: player?.fullName ?? `Unknown player ${participant.playerId}`,
        completedMatches: completed,
        matchWins: wins,
        matchLosses: losses,
        gamesPlayed,
        gamesWon,
      };
    })
    .sort((a, b) => a.playerName.localeCompare(b.playerName));

  return {
    session,
    scheduled: sessionMatches.filter((match) => match.status === "scheduled").length,
    inProgress: sessionMatches.filter((match) => match.status === "in-progress").length,
    completed: completedMatches.length,
    void: sessionMatches.filter((match) => match.status === "void").length,
    completedGames: completedMatches.reduce((total, match) => total + match.games.length, 0),
    participants: participants.length,
    onSite: participants.filter((p) => p.status === "present" || p.status === "late").length,
    players,
    waiting: players.map(({ playerName, participant }) => ({
      playerName,
      arrivedAt: participant.arrivedAt,
      lastAvailableAt: participant.lastAvailableAt,
    })),
  };
}
