import type {
  ActivityLog,
  ClubDatabase,
  Event,
  ID,
  Match,
  OpenPlaySession,
  Tournament,
} from "./types";

/** PRD §4.5 / §9.3 classification derived from rating-eligible match count. */
export type RatingClassification = "Provisional" | "Developing" | "Established";

export function classificationForEligibleMatchCount(count: number): RatingClassification {
  if (count >= 20) return "Established";
  if (count >= 9) return "Developing";
  return "Provisional";
}

export interface DivisionDistributionRow {
  id: ID;
  name: string;
  active: boolean;
  playerCount: number;
}

export interface RatingOverview {
  average: number | null;
  minimum: number | null;
  maximum: number | null;
  classifications: Record<RatingClassification, number>;
  eligibleMatchCounts: Record<ID, number>;
}

export interface DashboardOverview {
  registeredPlayers: number;
  activePlayers: number;
  inactivePlayers: number;
  venues: number;
  courts: number;
  plannedSessions: number;
  activeSessions: number;
  sessions: OpenPlaySession[];
  scheduledMatches: number;
  inProgressMatches: number;
  completedMatches: number;
  voidMatches: number;
  eligibleCompletedMatches: number;
  liveMatchSnapshots: number;
  upcomingEvents: number;
  upcomingEventList: Event[];
  eventsTotal: number;
  tournamentsTotal: number;
  tournamentsInProgress: number;
  tournamentsDraft: number;
  activeTournamentList: Tournament[];
  recentMatches: Match[];
  recentActivity: ActivityLog[];
  ratingOverview: RatingOverview;
  divisionDistribution: DivisionDistributionRow[];
}

function localDateString(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function timeValue(value: string | null): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function playerIdsInMatch(match: Match): ID[] {
  return [...match.sides.A.players, ...match.sides.B.players].map((p) => p.playerId);
}

/**
 * Derives every Dashboard metric from the canonical club database. Pure and
 * independent of storage/React. Returns zeros for a fresh empty database.
 */
export function deriveDashboardOverview(db: ClubDatabase, now: Date = new Date()): DashboardOverview {
  const today = localDateString(now);

  const activePlayers = db.players.filter((p) => p.status === "active").length;
  const inactivePlayers = db.players.length - activePlayers;

  const sessions = db.openPlaySessions
    .filter((s) => s.status === "planned" || s.status === "active")
    .slice()
    .sort((a, b) => `${a.date}T${a.startTime}`.localeCompare(`${b.date}T${b.startTime}`) || a.name.localeCompare(b.name));

  const completedMatches = db.matches.filter((m) => m.status === "completed");
  const eligibleCompletedMatches = completedMatches.filter((m) => m.ratingEligibility.eligible).length;
  const scheduledMatches = db.matches.filter((m) => m.status === "scheduled").length;
  const inProgressMatches = db.matches.filter((m) => m.status === "in-progress").length;
  const voidMatches = db.matches.filter((m) => m.status === "void").length;

  const recentMatches = completedMatches
    .slice()
    .sort((a, b) => timeValue(b.completedAt) - timeValue(a.completedAt))
    .slice(0, 5);

  const allUpcomingEvents = db.events
    .filter((e) => (e.status === "planned" || e.status === "active") && e.date >= today)
    .slice()
    .sort((a, b) => `${a.date}T${a.startTime}`.localeCompare(`${b.date}T${b.startTime}`) || a.name.localeCompare(b.name));
  const upcomingEventList = allUpcomingEvents.slice(0, 5);

  const activeTournamentList = db.tournaments
    .filter((t) => t.status === "in-progress" || t.status === "draft")
    .slice()
    .sort((a, b) => `${a.date}T${a.startTime}`.localeCompare(`${b.date}T${b.startTime}`) || a.name.localeCompare(b.name))
    .slice(0, 5);

  const recentActivity = db.activityLog
    .slice()
    .sort((a, b) => timeValue(b.timestamp) - timeValue(a.timestamp))
    .slice(0, 6);

  const eligibleMatchCounts: Record<ID, number> = {};
  for (const player of db.players) eligibleMatchCounts[player.id] = 0;
  for (const match of completedMatches) {
    if (!match.ratingEligibility.eligible) continue;
    for (const playerId of playerIdsInMatch(match)) {
      if (playerId in eligibleMatchCounts) eligibleMatchCounts[playerId] += 1;
    }
  }

  const classifications: Record<RatingClassification, number> = {
    Provisional: 0,
    Developing: 0,
    Established: 0,
  };
  for (const player of db.players) {
    classifications[classificationForEligibleMatchCount(eligibleMatchCounts[player.id] ?? 0)] += 1;
  }

  const ratings = db.players.map((p) => p.rating);
  const ratingOverview: RatingOverview = {
    average: ratings.length > 0 ? ratings.reduce((sum, r) => sum + r, 0) / ratings.length : null,
    minimum: ratings.length > 0 ? Math.min(...ratings) : null,
    maximum: ratings.length > 0 ? Math.max(...ratings) : null,
    classifications,
    eligibleMatchCounts,
  };

  const divisionDistribution: DivisionDistributionRow[] = db.settings.divisions
    .slice()
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((division) => ({
      id: division.id,
      name: division.name,
      active: division.active,
      playerCount: db.players.filter((p) => p.divisionId === division.id).length,
    }));

  return {
    registeredPlayers: db.players.length,
    activePlayers,
    inactivePlayers,
    venues: db.venues.length,
    courts: db.courts.length,
    plannedSessions: db.openPlaySessions.filter((s) => s.status === "planned").length,
    activeSessions: db.openPlaySessions.filter((s) => s.status === "active").length,
    sessions,
    scheduledMatches,
    inProgressMatches,
    completedMatches: completedMatches.length,
    voidMatches,
    eligibleCompletedMatches,
    liveMatchSnapshots: db.liveMatchSnapshots.length,
    upcomingEvents: allUpcomingEvents.length,
    upcomingEventList,
    eventsTotal: db.events.length,
    tournamentsTotal: db.tournaments.length,
    tournamentsInProgress: db.tournaments.filter((t) => t.status === "in-progress").length,
    tournamentsDraft: db.tournaments.filter((t) => t.status === "draft").length,
    activeTournamentList,
    recentMatches,
    recentActivity,
    ratingOverview,
    divisionDistribution,
  };
}
