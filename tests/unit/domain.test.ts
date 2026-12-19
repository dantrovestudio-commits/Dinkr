import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DIVISIONS,
  DEFAULT_MINIMUM_RATING,
  DEFAULT_STARTING_RATING,
  INITIAL_RATING_PARAMETERS,
  createEmptyClubDatabase,
} from '../../src/domain/defaults';
import {
  classificationForEligibleMatchCount,
  deriveDashboardOverview,
} from '../../src/domain/overview';
import type { ClubDatabase, Event, Match, MatchGame, Player } from '../../src/domain/types';
import { validateClubDatabase } from '../../src/domain/validation';
import { hashForRoute, parseHash } from '../../src/hooks/useHashRoute';

const NOW = '2026-12-16T10:00:00.000Z';
const NOW_DATE = new Date(2026, 11, 16, 10, 0, 0);

function makePlayer(id: string, fullName: string, overrides: Partial<Player> = {}): Player {
  return {
    id,
    fullName,
    avatarUrl: '',
    phone: '',
    email: '',
    status: 'active',
    divisionId: DEFAULT_DIVISIONS[0].id,
    rating: 2.5,
    createdAt: NOW,
    updatedAt: NOW,
    notes: '',
    ...overrides,
  };
}

function completedMatch(
  id: string,
  options: { eligible?: boolean; category?: Match['category']; completedAt?: string } = {},
): { match: Match; version: NonNullable<ClubDatabase['matchResultVersions'][number]> } {
  const games: MatchGame[] = [{ gameNumber: 1, scoreA: 11, scoreB: 7, winner: 'A' }];
  const category = options.category ?? (options.eligible ? 'open-play' : 'standalone');
  const match: Match = {
    id,
    category,
    sessionId: null,
    eventId: null,
    tournamentId: null,
    format: 'singles',
    sides: {
      A: { label: 'Side A', players: [{ playerId: 'p1', name: 'Alice' }] },
      B: { label: 'Side B', players: [{ playerId: 'p2', name: 'Bob' }] },
    },
    scoring: { mode: 'side-out', targetScore: 11, winByTwo: true, bestOf: 3 },
    ratingParameters: { ...INITIAL_RATING_PARAMETERS },
    games,
    winner: 'A',
    courtId: null,
    scheduledOrder: null,
    scheduledStartAt: null,
    status: 'completed',
    resultKind: 'played',
    administrativeReason: null,
    administrativeActor: null,
    ratingEligibility: {
      eligible: category === 'open-play' || category === 'internal-mini-tournament',
      reason: 'test fixture',
    },
    resultVersion: 1,
    locked: false,
    assignmentOrigin: 'manual',
    overrideReason: null,
    reviewRequired: false,
    reviewReason: null,
    createdAt: NOW,
    startedAt: NOW,
    completedAt: options.completedAt ?? NOW,
    updatedAt: NOW,
    notes: '',
    voidReason: null,
    voidedAt: null,
    hostLabel: null,
  };
  return {
    match,
    version: {
      id: `v-${id}`,
      matchId: id,
      version: 1,
      resultKind: 'played',
      games,
      winner: 'A',
      correctionReason: null,
      administrativeReason: null,
      administrativeActor: null,
      timestamp: options.completedAt ?? NOW,
      hostLabel: null,
    },
  };
}

function makeEvent(id: string, date: string, status: Event['status'] = 'planned'): Event {
  return {
    id,
    name: `Event ${id}`,
    type: 'open-play',
    date,
    startTime: '09:00',
    endTime: null,
    venueId: null,
    description: '',
    capacity: null,
    registrationOpensAt: null,
    registrationClosesAt: null,
    status,
    notes: '',
    linkedTournamentId: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

describe('club domain defaults', () => {
  it('starts with zero club records and only default configuration', () => {
    const db = createEmptyClubDatabase(NOW);
    expect(db.schemaVersion).toBe(3);
    expect(validateClubDatabase(db)).toEqual([]);

    const recordArrays = [
      db.players, db.venues, db.courts, db.openPlaySessions, db.sessionParticipants,
      db.matches, db.matchResultVersions, db.liveMatchSnapshots, db.ratingApplications,
      db.events, db.eventParticipants, db.tournaments, db.tournamentEntries,
      db.tournamentPools, db.tournamentMatchReferences, db.tournamentSnapshots, db.activityLog,
    ];
    for (const records of recordArrays) expect(records).toEqual([]);

    expect(db.settings.divisions.map((d) => d.name)).toEqual([
      'Beginner', 'Advanced Beginner', 'Low Novice', 'High Novice', 'Low Intermediate', 'High Intermediate',
    ]);
    expect(db.settings.divisions.map((d) => d.sortOrder)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(db.settings.divisions.every((d) => d.active)).toBe(true);
    expect(db.settings.clubName).toBe('');
    expect(db.settings.venueIds).toEqual([]);
    expect(db.settings.courtIds).toEqual([]);
  });

  it('stores PRD initial parameter values as inert configuration without unapproved defaults', () => {
    const db = createEmptyClubDatabase(NOW);
    expect(db.settings.defaultStartingRating).toBe(DEFAULT_STARTING_RATING);
    expect(db.settings.minimumRating).toBe(DEFAULT_MINIMUM_RATING);
    expect(db.settings.ratingParameters).toEqual(INITIAL_RATING_PARAMETERS);
    expect(db.settings.ratingParameters.formulaVersion).toBe('dinkr-rating-v1');
    expect(db.settings.ratingParameters.maximumRating).toBeNull();
    expect(db.settings.scoringDefaults).toEqual({
      mode: 'side-out',
      targetScore: 11,
      winByTwo: true,
      bestOf: 3,
    });
    expect(db.settings.openPlayDefaults).toEqual({
      format: 'doubles',
      targetCompletedMatches: 3,
      maxGamesPerPlayer: 4,
    });
  });
});

describe('club database validation', () => {
  it('reports shape and cross-record relationship problems', () => {
    const unknownDivision = createEmptyClubDatabase(NOW);
    unknownDivision.players = [makePlayer('p1', 'Alice', { divisionId: 'missing' })];
    expect(validateClubDatabase(unknownDivision).some((i) => /unknown division/.test(i.message))).toBe(true);

    const unknownPlayer = createEmptyClubDatabase(NOW);
    unknownPlayer.players = [makePlayer('p1', 'Alice'), makePlayer('p2', 'Bob')];
    const { match, version } = completedMatch('m1');
    unknownPlayer.matches = [{ ...match, sides: { ...match.sides, B: { label: 'B', players: [{ playerId: 'ghost', name: 'Ghost' }] } } }];
    unknownPlayer.matchResultVersions = [version];
    expect(validateClubDatabase(unknownPlayer).some((i) => /unknown player/.test(i.message))).toBe(true);

    const duplicateIds = createEmptyClubDatabase(NOW);
    duplicateIds.players = [makePlayer('p1', 'Alice'), makePlayer('p1', 'Bob')];
    expect(validateClubDatabase(duplicateIds).some((i) => /duplicate id/.test(i.message))).toBe(true);

    const wrongSchema = { ...createEmptyClubDatabase(NOW), schemaVersion: 1 };
    expect(validateClubDatabase(wrongSchema)).toEqual([
      { path: 'schemaVersion', message: 'expected schema version 3.' },
    ]);
  });

  it('accepts a well-formed completed match with its result version', () => {
    const db = createEmptyClubDatabase(NOW);
    db.players = [makePlayer('p1', 'Alice'), makePlayer('p2', 'Bob')];
    const { match, version } = completedMatch('m1');
    db.matches = [match];
    db.matchResultVersions = [version];
    expect(validateClubDatabase(db)).toEqual([]);
  });

  it('rejects a completed match missing its current result version', () => {
    const db = createEmptyClubDatabase(NOW);
    db.players = [makePlayer('p1', 'Alice'), makePlayer('p2', 'Bob')];
    db.matches = [completedMatch('m1').match];
    expect(validateClubDatabase(db).some((i) => /missing its current result version/.test(i.message))).toBe(true);
  });
});

describe('derived dashboard overview', () => {
  it('returns zeros for a fresh empty club database', () => {
    const overview = deriveDashboardOverview(createEmptyClubDatabase(NOW), NOW_DATE);
    expect(overview.registeredPlayers).toBe(0);
    expect(overview.activePlayers).toBe(0);
    expect(overview.inactivePlayers).toBe(0);
    expect(overview.completedMatches).toBe(0);
    expect(overview.eligibleCompletedMatches).toBe(0);
    expect(overview.scheduledMatches).toBe(0);
    expect(overview.inProgressMatches).toBe(0);
    expect(overview.eventsTotal).toBe(0);
    expect(overview.upcomingEvents).toBe(0);
    expect(overview.tournamentsTotal).toBe(0);
    expect(overview.sessions).toEqual([]);
    expect(overview.recentMatches).toEqual([]);
    expect(overview.recentActivity).toEqual([]);
    expect(overview.liveMatchSnapshots).toBe(0);
    expect(overview.ratingOverview).toMatchObject({
      average: null,
      minimum: null,
      maximum: null,
      classifications: { Provisional: 0, Developing: 0, Established: 0 },
      eligibleMatchCounts: {},
    });
    expect(overview.divisionDistribution).toHaveLength(6);
    expect(overview.divisionDistribution.every((row) => row.playerCount === 0)).toBe(true);
  });

  it('classifies players at the exact eligible-match thresholds', () => {
    expect(classificationForEligibleMatchCount(0)).toBe('Provisional');
    expect(classificationForEligibleMatchCount(8)).toBe('Provisional');
    expect(classificationForEligibleMatchCount(9)).toBe('Developing');
    expect(classificationForEligibleMatchCount(19)).toBe('Developing');
    expect(classificationForEligibleMatchCount(20)).toBe('Established');
    expect(classificationForEligibleMatchCount(120)).toBe('Established');
  });

  it('counts only completed, rating-eligible matches for eligibility and ignores scheduled or ineligible records', () => {
    const db = createEmptyClubDatabase(NOW);
    db.players = [
      makePlayer('p1', 'Alice', { rating: 2.5, divisionId: DEFAULT_DIVISIONS[1].id }),
      makePlayer('p2', 'Bob', { rating: 4.0, status: 'inactive' }),
    ];
    const eligible = completedMatch('m1', { eligible: true, completedAt: '2026-12-15T10:00:00.000Z' });
    const friendly = completedMatch('m2', { eligible: false, category: 'friendly', completedAt: '2026-12-14T10:00:00.000Z' });
    db.matches = [eligible.match, friendly.match, { ...completedMatch('m3').match, id: 'm3', status: 'scheduled', ratingEligibility: { eligible: false, reason: 'scheduled' }, startedAt: null, completedAt: null, games: [], winner: null, resultVersion: 0 }];
    db.matchResultVersions = [eligible.version, friendly.version];

    const overview = deriveDashboardOverview(db, NOW_DATE);
    expect(overview.registeredPlayers).toBe(2);
    expect(overview.activePlayers).toBe(1);
    expect(overview.inactivePlayers).toBe(1);
    expect(overview.completedMatches).toBe(2);
    expect(overview.eligibleCompletedMatches).toBe(1);
    expect(overview.scheduledMatches).toBe(1);
    expect(overview.recentMatches.map((m) => m.id)).toEqual(['m1', 'm2']);
    expect(overview.ratingOverview.eligibleMatchCounts).toEqual({ p1: 1, p2: 1 });
    expect(overview.ratingOverview.average).toBeCloseTo(3.25, 5);
    expect(overview.ratingOverview.minimum).toBe(2.5);
    expect(overview.ratingOverview.maximum).toBe(4.0);
    expect(overview.ratingOverview.classifications).toEqual({ Provisional: 2, Developing: 0, Established: 0 });
    expect(overview.divisionDistribution.find((d) => d.name === 'Advanced Beginner')?.playerCount).toBe(1);
  });

  it('derives upcoming event count from all matching events while the list is capped for display', () => {
    const db = createEmptyClubDatabase(NOW);
    db.events = [
      makeEvent('e1', '2026-12-16'),
      makeEvent('e2', '2026-12-17'),
      makeEvent('e3', '2026-12-18'),
      makeEvent('e4', '2026-12-19'),
      makeEvent('e5', '2026-12-20'),
      makeEvent('e6', '2026-12-21'),
      makeEvent('past', '2026-12-01'),
      makeEvent('cancelled', '2026-12-22', 'cancelled'),
    ];
    const overview = deriveDashboardOverview(db, NOW_DATE);
    expect(overview.eventsTotal).toBe(8);
    expect(overview.upcomingEvents).toBe(6);
    expect(overview.upcomingEventList).toHaveLength(5);
    expect(overview.upcomingEventList.map((e) => e.id)).toEqual(['e1', 'e2', 'e3', 'e4', 'e5']);
  });
});

describe('hash route paths', () => {
  it('parses known module routes and the transitional live route', () => {
    expect(parseHash('#/dashboard')).toBe('dashboard');
    expect(parseHash('#/players')).toBe('players');
    expect(parseHash('#/open-play/')).toBe('open-play');
    expect(parseHash('#/ratings')).toBe('ratings');
    expect(parseHash('#/events')).toBe('events');
    expect(parseHash('#/tournaments')).toBe('tournaments');
    expect(parseHash('#/settings')).toBe('settings');
    expect(parseHash('#/live')).toBe('live');
    expect(parseHash('#LIVE')).toBe('live');
    expect(parseHash('#/players?tab=all')).toBe('players');
    expect(parseHash('#/unknown')).toBeNull();
    expect(parseHash('')).toBeNull();
  });

  it('builds hash URLs for each route', () => {
    expect(hashForRoute('dashboard')).toBe('#/dashboard');
    expect(hashForRoute('open-play')).toBe('#/open-play');
    expect(hashForRoute('live')).toBe('#/live');
  });
});
