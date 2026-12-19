import { createEmptyClubDatabase, INITIAL_RATING_PARAMETERS } from '../../../src/domain/defaults';
import type {
  ClubDatabase,
  Match,
  MatchCategory,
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

function derivedEligibility(
  category: MatchCategory,
  status: MatchStatus,
  resultKind: Match['resultKind'],
): { eligible: boolean; reason: string } {
  const eligible =
    status === 'completed' &&
    resultKind === 'played' &&
    (category === 'open-play' || category === 'internal-mini-tournament');
  return { eligible, reason: eligible ? 'test eligible fixture' : 'test ineligible fixture' };
}

/**
 * Adds a structurally valid v3 match involving the given player IDs. Completed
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
    category?: MatchCategory;
    completedAt?: string;
  },
): Match {
  const status = options.status ?? 'completed';
  const winner: SideId | null = status === 'completed' ? (options.winner ?? 'A') : null;
  const category = options.category ?? (options.eligible ? 'open-play' : 'standalone');
  const games =
    status === 'completed' && winner
      ? [{ gameNumber: 1, scoreA: winner === 'A' ? 11 : 5, scoreB: winner === 'A' ? 5 : 11, winner }]
      : [];
  const match: Match = {
    id: options.id,
    category,
    sessionId: null,
    eventId: null,
    tournamentId: null,
    format: options.sideA.length === 1 && options.sideB.length === 1 ? 'singles' : 'doubles',
    sides: {
      A: { label: 'Side A', players: options.sideA.map((id) => ({ playerId: id, name: `Player ${id}` })) },
      B: { label: 'Side B', players: options.sideB.map((id) => ({ playerId: id, name: `Player ${id}` })) },
    },
    scoring: { mode: 'side-out', targetScore: 11, winByTwo: true, bestOf: 3 },
    ratingParameters: { ...INITIAL_RATING_PARAMETERS },
    games,
    winner,
    courtId: null,
    scheduledOrder: null,
    scheduledStartAt: null,
    status,
    resultKind: 'played',
    administrativeReason: null,
    administrativeActor: null,
    ratingEligibility: derivedEligibility(category, status, 'played'),
    resultVersion: status === 'completed' ? 1 : 0,
    locked: false,
    assignmentOrigin: 'manual',
    overrideReason: null,
    reviewRequired: false,
    reviewReason: null,
    createdAt: FIXTURE_NOW,
    startedAt: status === 'scheduled' ? null : FIXTURE_NOW,
    completedAt: status === 'completed' ? (options.completedAt ?? FIXTURE_NOW) : null,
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
      resultKind: 'played',
      games,
      winner,
      correctionReason: null,
      administrativeReason: null,
      administrativeActor: null,
      timestamp: options.completedAt ?? FIXTURE_NOW,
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
    matchCategory: null,
    calculationParameters: { ...INITIAL_RATING_PARAMETERS },
    parameterVersion: INITIAL_RATING_PARAMETERS.parameterVersion,
    formulaVersion: INITIAL_RATING_PARAMETERS.formulaVersion,
    sourceResultVersion: null,
    timestamp,
    reversalReference: null,
    kind: 'initial-assessment',
    reason: 'test baseline',
    supersededBy: null,
    supersededAt: null,
    supersededReason: null,
    administrator: null,
    replacesApplicationId: null,
    replayBatchId: null,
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
  const match = db.matches.find((candidate) => candidate.id === matchId);
  const application: RatingApplication = {
    id: `application-${matchId}-${playerId}`,
    matchId,
    playerId,
    ratingBefore: 2.5,
    delta: 0.1,
    ratingAfter: 2.6,
    matchCategory: match?.category ?? 'open-play',
    calculationParameters: { ...INITIAL_RATING_PARAMETERS },
    parameterVersion: INITIAL_RATING_PARAMETERS.parameterVersion,
    formulaVersion: INITIAL_RATING_PARAMETERS.formulaVersion,
    sourceResultVersion: match?.resultVersion ?? 1,
    timestamp: FIXTURE_NOW,
    reversalReference: null,
    kind: 'match',
    reason: 'test fixture',
    supersededBy: null,
    supersededAt: null,
    supersededReason: null,
    administrator: null,
    replacesApplicationId: null,
    replayBatchId: null,
    ...overrides,
  };
  db.ratingApplications.push(application);
  return application;
}
