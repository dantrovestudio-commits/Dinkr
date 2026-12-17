import { classificationForEligibleMatchCount, deriveDashboardOverview, type DashboardOverview, type RatingClassification } from "../overview";
import { currentInitialAssessment } from "../playerLedger";
import type { ActivityLog, ClubDatabase, Division, ID, Player } from "../types";

/**
 * Dashboard projection (PRD §11). Everything is derived from the canonical club
 * database: no counters are persisted, no metric is estimated, and a module
 * with no records contributes an explicit zero/empty state rather than sample
 * data.
 */

export interface DivisionDashboardRow {
  id: ID;
  name: string;
  sortOrder: number;
  active: boolean;
  activePlayers: number;
  inactivePlayers: number;
}

export interface PlayerInsightRow {
  player: Player;
  divisionName: string | null;
  classification: RatingClassification;
  eligibleMatchCount: number;
}

export interface DashboardActivityTarget {
  route: "players" | "settings";
  playerId?: ID;
}

export interface DashboardActivityItem {
  entry: ActivityLog;
  target: DashboardActivityTarget | null;
}

export interface ClubDashboard {
  overview: DashboardOverview;
  clubName: string;
  clubDetails: string;
  /** Every configured division, in the host's order (inactive ones included). */
  orderedDivisions: DivisionDashboardRow[];
  activeDivisionCount: number;
  divisionsWithActivePlayers: number;
  recentPlayers: PlayerInsightRow[];
  unassessedPlayers: Player[];
  recentActivity: DashboardActivityItem[];
}

function activityTarget(db: ClubDatabase, entry: ActivityLog): DashboardActivityTarget | null {
  if (entry.entityType === "player" && entry.entityId && db.players.some((p) => p.id === entry.entityId)) {
    return { route: "players", playerId: entry.entityId };
  }
  if (entry.entityType === "rating-application" && entry.entityId) {
    const application = db.ratingApplications.find((candidate) => candidate.id === entry.entityId);
    if (application && db.players.some((p) => p.id === application.playerId)) {
      return { route: "players", playerId: application.playerId };
    }
  }
  if (entry.entityType === "settings" || entry.entityType === "venue" || entry.entityType === "court") {
    return { route: "settings" };
  }
  return null;
}

export function deriveClubDashboard(db: ClubDatabase, now: Date = new Date()): ClubDashboard {
  const overview = deriveDashboardOverview(db, now);
  const orderedDivisions = [...db.settings.divisions]
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
    .map((division: Division) => ({
      id: division.id,
      name: division.name,
      sortOrder: division.sortOrder,
      active: division.active,
      activePlayers: db.players.filter((p) => p.divisionId === division.id && p.status === "active").length,
      inactivePlayers: db.players.filter((p) => p.divisionId === division.id && p.status === "inactive").length,
    }));

  const recentPlayers = [...db.players]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.fullName.localeCompare(b.fullName))
    .slice(0, 5)
    .map((player) => {
      const eligibleMatchCount = overview.ratingOverview.eligibleMatchCounts[player.id] ?? 0;
      return {
        player,
        divisionName: orderedDivisions.find((division) => division.id === player.divisionId)?.name ?? null,
        classification: classificationForEligibleMatchCount(eligibleMatchCount),
        eligibleMatchCount,
      };
    });

  const unassessedPlayers = db.players.filter((player) => currentInitialAssessment(db, player.id) === null);

  const recentActivity = db.activityLog
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => b.entry.timestamp.localeCompare(a.entry.timestamp) || b.index - a.index)
    .slice(0, 6)
    .map(({ entry }) => ({ entry, target: activityTarget(db, entry) }));

  return {
    overview,
    clubName: db.settings.clubName,
    clubDetails: db.settings.clubDetails,
    orderedDivisions,
    activeDivisionCount: orderedDivisions.filter((division) => division.active).length,
    divisionsWithActivePlayers: orderedDivisions.filter((division) => division.activePlayers > 0).length,
    recentPlayers,
    unassessedPlayers,
    recentActivity,
  };
}
