import { describe, expect, it } from 'vitest';
import { deriveClubDashboard } from '../../src/domain/projections/dashboard';
import type { ActivityLog, ClubDatabase } from '../../src/domain/types';
import {
  FIXTURE_NOW,
  addBaseline,
  addMatch,
  addPlayer,
  freshDb,
} from './helpers/playerFixtures';

function activity(overrides: Partial<ActivityLog>): ActivityLog {
  return {
    id: `activity-${Math.random().toString(36).slice(2, 9)}`,
    timestamp: FIXTURE_NOW,
    action: 'player.create',
    entityType: 'player',
    entityId: null,
    summary: 'Test activity',
    beforeRef: null,
    afterRef: null,
    ...overrides,
  };
}

function withEligibleMatches(db: ClubDatabase, playerId: string, opponentId: string, count: number, prefix: string) {
  addPlayer(db, opponentId);
  for (let i = 0; i < count; i += 1) {
    addMatch(db, { id: `${prefix}-${i}`, sideA: [playerId], sideB: [opponentId], eligible: true, winner: 'A' });
  }
}

describe('dashboard projection (M3)', () => {
  it('returns truthful zero and empty states for a fresh club database', () => {
    const dashboard = deriveClubDashboard(freshDb());
    expect(dashboard.overview.registeredPlayers).toBe(0);
    expect(dashboard.overview.activePlayers).toBe(0);
    expect(dashboard.overview.inactivePlayers).toBe(0);
    expect(dashboard.overview.ratingOverview.classifications).toEqual({
      Provisional: 0,
      Developing: 0,
      Established: 0,
    });
    expect(dashboard.orderedDivisions.map((d) => d.name)).toEqual([
      'Beginner',
      'Advanced Beginner',
      'Low Novice',
      'High Novice',
      'Low Intermediate',
      'High Intermediate',
    ]);
    expect(dashboard.orderedDivisions.every((d) => d.activePlayers === 0 && d.inactivePlayers === 0)).toBe(true);
    expect(dashboard.divisionsWithActivePlayers).toBe(0);
    expect(dashboard.activeDivisionCount).toBe(6);
    expect(dashboard.recentPlayers).toEqual([]);
    expect(dashboard.unassessedPlayers).toEqual([]);
    expect(dashboard.recentActivity).toEqual([]);
  });

  it('counts registered, active and inactive players separately', () => {
    const db = freshDb();
    addPlayer(db, 'p1');
    addPlayer(db, 'p2', { status: 'inactive' });
    addPlayer(db, 'p3');
    const dashboard = deriveClubDashboard(db);
    expect(dashboard.overview.registeredPlayers).toBe(3);
    expect(dashboard.overview.activePlayers).toBe(2);
    expect(dashboard.overview.inactivePlayers).toBe(1);
  });

  it('derives the classification distribution from eligible completed matches only', () => {
    const db = freshDb();
    addPlayer(db, 'p1');
    addPlayer(db, 'p2');
    addPlayer(db, 'p3');
    withEligibleMatches(db, 'p1', 'o1', 8, 'a');
    withEligibleMatches(db, 'p2', 'o2', 9, 'b');
    withEligibleMatches(db, 'p3', 'o3', 20, 'c');
    // These never count: ineligible completed, scheduled, in-progress, void.
    addMatch(db, { id: 'ineligible', sideA: ['p1'], sideB: ['p2'], eligible: false });
    addMatch(db, { id: 'scheduled', sideA: ['p1'], sideB: ['p2'], status: 'scheduled' });
    addMatch(db, { id: 'in-progress', sideA: ['p1'], sideB: ['p2'], status: 'in-progress' });
    addMatch(db, { id: 'void', sideA: ['p1'], sideB: ['p2'], status: 'void' });

    const dashboard = deriveClubDashboard(db);
    // Each opponent played the same number of matches as its paired player,
    // so the distribution is 2 Provisional, 2 Developing, 2 Established.
    expect(dashboard.overview.ratingOverview.classifications).toEqual({
      Provisional: 2,
      Developing: 2,
      Established: 2,
    });
    expect(dashboard.overview.ratingOverview.eligibleMatchCounts.p1).toBe(8);
    expect(dashboard.overview.ratingOverview.eligibleMatchCounts.p2).toBe(9);
    expect(dashboard.overview.ratingOverview.eligibleMatchCounts.p3).toBe(20);
  });

  it('preserves division order and counts active and inactive players per division', () => {
    const db = freshDb();
    db.settings.divisions.forEach((division, index) => {
      addPlayer(db, `active-${index}`, { divisionId: division.id });
      if (index === 0) addPlayer(db, 'inactive-0', { divisionId: division.id, status: 'inactive' });
    });
    db.settings.divisions[5].active = false;

    const dashboard = deriveClubDashboard(db);
    expect(dashboard.orderedDivisions.map((d) => d.name)).toEqual([
      'Beginner',
      'Advanced Beginner',
      'Low Novice',
      'High Novice',
      'Low Intermediate',
      'High Intermediate',
    ]);
    expect(dashboard.orderedDivisions[0]).toMatchObject({ activePlayers: 1, inactivePlayers: 1 });
    expect(dashboard.orderedDivisions[5]).toMatchObject({ active: false, activePlayers: 1, inactivePlayers: 0 });
    expect(dashboard.divisionsWithActivePlayers).toBe(6);
    expect(dashboard.activeDivisionCount).toBe(5);
  });

  it('handles every division having no active players', () => {
    const db = freshDb();
    db.settings.divisions.forEach((division, index) => {
      addPlayer(db, `inactive-${index}`, { divisionId: division.id, status: 'inactive' });
    });
    const dashboard = deriveClubDashboard(db);
    expect(dashboard.overview.activePlayers).toBe(0);
    expect(dashboard.divisionsWithActivePlayers).toBe(0);
    expect(dashboard.orderedDivisions.every((d) => d.activePlayers === 0 && d.inactivePlayers === 1)).toBe(true);
  });

  it('lists the five most recently registered players newest-first', () => {
    const db = freshDb();
    for (let i = 1; i <= 6; i += 1) {
      addPlayer(db, `p${i}`, {
        fullName: `Player ${i}`,
        createdAt: `2026-12-1${i}T10:00:00.000Z`,
      });
    }
    const dashboard = deriveClubDashboard(db);
    expect(dashboard.recentPlayers.map((row) => row.player.id)).toEqual(['p6', 'p5', 'p4', 'p3', 'p2']);
  });

  it('reports players without a baseline assessment and includes classification per recent player', () => {
    const db = freshDb();
    addPlayer(db, 'assessed');
    addPlayer(db, 'unassessed');
    addBaseline(db, 'assessed', 2.5);
    withEligibleMatches(db, 'assessed', 'opponent', 9, 'm');
    addBaseline(db, 'opponent', 2.5);

    const dashboard = deriveClubDashboard(db);
    expect(dashboard.unassessedPlayers.map((p) => p.id)).toEqual(['unassessed']);
    const assessed = dashboard.recentPlayers.find((row) => row.player.id === 'assessed')!;
    expect(assessed.classification).toBe('Developing');
    expect(assessed.eligibleMatchCount).toBe(9);
  });

  it('orders real audit activity newest-first, limits it, and only links resolvable targets', () => {
    const db = freshDb();
    addPlayer(db, 'p1');
    addBaseline(db, 'p1', 2.5);
    const baselineId = db.ratingApplications[0].id;
    db.activityLog = [
      activity({ id: 'a1', timestamp: '2026-12-16T09:00:00.000Z', entityType: 'player', entityId: 'p1', summary: 'Player created' }),
      activity({ id: 'a2', timestamp: '2026-12-16T10:00:00.000Z', entityType: 'settings', entityId: null, summary: 'Settings changed' }),
      activity({ id: 'a3', timestamp: '2026-12-16T11:00:00.000Z', entityType: 'rating-application', entityId: baselineId, summary: 'Assessment recorded' }),
      activity({ id: 'a4', timestamp: '2026-12-16T12:00:00.000Z', entityType: 'club-database', entityId: null, summary: 'No target' }),
    ];
    const dashboard = deriveClubDashboard(db);
    expect(dashboard.recentActivity.map((item) => item.entry.id)).toEqual(['a4', 'a3', 'a2', 'a1']);
    expect(dashboard.recentActivity[0].target).toBeNull();
    expect(dashboard.recentActivity[1].target).toEqual({ route: 'players', playerId: 'p1' });
    expect(dashboard.recentActivity[2].target).toEqual({ route: 'settings' });
    expect(dashboard.recentActivity[3].target).toEqual({ route: 'players', playerId: 'p1' });
  });

  it('copies club details from stored settings', () => {
    const db = freshDb();
    db.settings.clubName = 'Riverside Pickle Club';
    db.settings.clubDetails = 'Wednesdays at Court 3';
    const dashboard = deriveClubDashboard(db);
    expect(dashboard.clubName).toBe('Riverside Pickle Club');
    expect(dashboard.clubDetails).toBe('Wednesdays at Court 3');
  });
});
