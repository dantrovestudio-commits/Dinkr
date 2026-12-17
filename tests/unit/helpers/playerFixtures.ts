import { createEmptyClubDatabase } from '../../../src/domain/defaults';
import type {
  ClubDatabase,
  Match,
  MatchStatus,
  Player,
  RatingApplication,
  SideId,
} from '../../../src/domain/types';

export const FIXTURE_NOW = '2026-12-16T10:00:00.000Z';
export const DEFAULT_DIVISION_ID = '3f1d6a7e-6a4b-4d2e-9f0a-1d1a00000001';

export function freshDb(): ClubDatabase {
  return createEmptyClubDatabase(FIXTURE_NOW);
}

export function makePlayer(id: string, overrides: Partial<Player> = {}): Player {
  return {
    id,
    fullName: `Player ${id}`,
    avatarUrl: '',
    phone: '',
    email: '',
    status: 'active',
    divisionId: DEFAULT_DIVISION_ID,
    rating: 2.5,
    createdAt: FIXTURE_NOW,
    updatedAt: FIXTURE_NOW,
    notes: '',
    ...overrides,
  };
}

export function addPlayer(db: ClubDatabase, id: string, overrides: Partial<Player> = {}): Player {
  const player = makePlayer(id, overrides);
  db.players.push(player);
  return player;
}

/**
 * Adds a structurally valid match involving the given player IDs. Completed
 * matches also get their matching result version so the whole database passes
 * `validateClubDatabase`.
 */
export function addMatch(
  db: ClubDatabase,
  options: {
    id: string;
    sideA: string[];
    sideB: string[];
    status?: MatchStatus;
    eligible?: boolean;
    winner?: SideId;
  },
): Match {
  const status = options.status ?? 'completed';
  const winner: SideId | null = status === 'completed' ? (options.winner ?? 'A') : null;
  const games =
    status === 'completed' && winner
      ? [{ gameNumber: 1, scoreA: winner === 'A' ? 11 : 5, scoreB: winner === 'A' ? 5 : 11, winner }]
      : [];
  const match: Match = {
    id: options.id,
    category: 'standalone',
    sessionId: null,
    eventId: null,
    tournamentId: null,
    format: options.sideA.length === 1 && options.sideB.length === 1 ? 'singles' : 'doubles',
    sides: {
      A: { label: 'Side A', players: options.sideA.map((id) => ({ playerId: id, name: `Player ${id}` })) },
      B: { label: 'Side B', players: options.sideB.map((id) => ({ playerId: id, name: `Player ${id}` })) },
    },
    scoring: { mode: 'side-out', targetScore: 11, winByTwo: true, bestOf: 3 },
    games,
    winner,
    courtId: null,
    scheduledOrder: null,
    status,
    ratingEligibility: { eligible: options.eligible ?? false, reason: 'test fixture' },
    resultVersion: status === 'completed' ? 1 : 0,
    createdAt: FIXTURE_NOW,
    startedAt: status === 'scheduled' ? null : FIXTURE_NOW,
    completedAt: status === 'completed' ? FIXTURE_NOW : null,
    updatedAt: FIXTURE_NOW,
    notes: '',
    voidReason: status === 'void' ? 'test fixture' : null,
    voidedAt: status === 'void' ? FIXTURE_NOW : null,
    hostLabel: null,
  };
  db.matches.push(match);
  if (status === 'completed' && winner) {
    db.matchResultVersions.push({
      id: `version-${options.id}`,
      matchId: options.id,
      version: 1,
      games,
      winner,
      correctionReason: null,
      timestamp: FIXTURE_NOW,
      hostLabel: null,
    });
  }
  return match;
}

export function addBaseline(
  db: ClubDatabase,
  playerId: string,
  rating = 2.5,
  timestamp = FIXTURE_NOW,
): RatingApplication {
  const application: RatingApplication = {
    id: `baseline-${playerId}-${db.ratingApplications.length}`,
    matchId: null,
    playerId,
    ratingBefore: rating,
    delta: 0,
    ratingAfter: rating,
    parameterVersion: null,
    formulaVersion: null,
    timestamp,
    reversalReference: null,
    kind: 'initial-assessment',
    reason: 'test baseline',
  };
  db.ratingApplications.push(application);
  return application;
}

export function addMatchApplication(
  db: ClubDatabase,
  matchId: string,
  playerId: string,
  overrides: Partial<RatingApplication> = {},
): RatingApplication {
  const application: RatingApplication = {
    id: `application-${matchId}-${playerId}`,
    matchId,
    playerId,
    ratingBefore: 2.5,
    delta: 0.1,
    ratingAfter: 2.6,
    parameterVersion: null,
    formulaVersion: null,
    timestamp: FIXTURE_NOW,
    reversalReference: null,
    kind: 'match',
    reason: 'test fixture',
    ...overrides,
  };
  db.ratingApplications.push(application);
  return application;
}
