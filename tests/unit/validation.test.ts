import { describe, expect, it } from 'vitest';
import { createEmptyClubDatabase, INITIAL_RATING_PARAMETERS } from '../../src/domain/defaults';
import type {
  ClubDatabase,
  Match,
  RatingApplication,
  Tournament,
  TournamentEntry,
  TournamentMatchReference,
  TournamentSnapshotPayload,
} from '../../src/domain/types';
import { validateClubDatabase, validateTournamentSnapshotPayload } from '../../src/domain/validation';

const NOW = '2026-12-16T10:00:00.000Z';

function makePlayer(id: string) {
  return {
    id,
    fullName: `Player ${id}`,
    avatarUrl: '',
    phone: '',
    email: '',
    status: 'active' as const,
    divisionId: '3f1d6a7e-6a4b-4d2e-9f0a-1d1a00000001',
    rating: 2.5,
    createdAt: NOW,
    updatedAt: NOW,
    notes: '',
  };
}

function completedMatch(id: string): { match: Match; version: NonNullable<ClubDatabase['matchResultVersions'][number]> } {
  const games = [{ gameNumber: 1, scoreA: 11, scoreB: 7, winner: 'A' as const }];
  const match: Match = {
    id,
    category: 'open-play',
    sessionId: null,
    eventId: null,
    tournamentId: null,
    format: 'singles',
    sides: {
      A: { label: 'Side A', players: [{ playerId: 'p1', name: 'Player p1' }] },
      B: { label: 'Side B', players: [{ playerId: 'p2', name: 'Player p2' }] },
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
    ratingEligibility: { eligible: true, reason: 'test fixture' },
    resultVersion: 1,
    locked: false,
    assignmentOrigin: 'manual',
    overrideReason: null,
    reviewRequired: false,
    reviewReason: null,
    createdAt: NOW,
    startedAt: NOW,
    completedAt: NOW,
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
      timestamp: NOW,
      hostLabel: null,
    },
  };
}

function ratingApp(overrides: Partial<RatingApplication>): RatingApplication {
  return {
    id: 'a1',
    matchId: 'm1',
    playerId: 'p1',
    ratingBefore: 2.5,
    delta: 0.1,
    ratingAfter: 2.6,
    matchCategory: 'open-play',
    calculationParameters: { ...INITIAL_RATING_PARAMETERS },
    parameterVersion: INITIAL_RATING_PARAMETERS.parameterVersion,
    formulaVersion: INITIAL_RATING_PARAMETERS.formulaVersion,
    sourceResultVersion: 1,
    timestamp: NOW,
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
}

function dbWithRatingApps(apps: RatingApplication[], extraMatches: Array<ReturnType<typeof completedMatch>> = []): ClubDatabase {
  const db = createEmptyClubDatabase(NOW);
  db.players = [makePlayer('p1'), makePlayer('p2')];
  const first = completedMatch('m1');
  db.matches = [first.match, ...extraMatches.map((x) => x.match)];
  db.matchResultVersions = [first.version, ...extraMatches.map((x) => x.version)];
  db.ratingApplications = apps;
  return db;
}

function issueAt(issues: ReturnType<typeof validateClubDatabase>, path: string) {
  return issues.find((issue) => issue.path === path);
}

describe('rating settings mirroring (L-3)', () => {
  it('rejects a default starting rating that disagrees with rating parameters', () => {
    const db = createEmptyClubDatabase(NOW);
    db.settings.defaultStartingRating = 3.0;
    const issues = validateClubDatabase(db);
    expect(issueAt(issues, 'settings.defaultStartingRating')?.message).toMatch(/must equal settings\.ratingParameters\.startingRating/);
    expect(issueAt(issues, 'settings')?.message).toMatch(/invalid club settings/);
  });

  it('rejects a minimum rating that disagrees with rating parameters', () => {
    const db = createEmptyClubDatabase(NOW);
    db.settings.minimumRating = 1.5;
    const issues = validateClubDatabase(db);
    expect(issueAt(issues, 'settings.minimumRating')?.message).toMatch(/must equal settings\.ratingParameters\.minimumRating/);
  });

  it('rejects a parameter minimum rating above the parameter starting rating', () => {
    const db = createEmptyClubDatabase(NOW);
    db.settings.minimumRating = 3.0;
    db.settings.ratingParameters.minimumRating = 3.0;
    const issues = validateClubDatabase(db);
    expect(issueAt(issues, 'settings.ratingParameters.minimumRating')?.message).toMatch(
      /must not exceed settings\.ratingParameters\.startingRating/,
    );
  });
});

describe('rating ledger reversals (L-3)', () => {
  it('accepts one valid reversal of an original match application', () => {
    const db = dbWithRatingApps([
      ratingApp({ id: 'a1' }),
      ratingApp({ id: 'a2', kind: 'reversal', reversalReference: 'a1', ratingBefore: 2.6, delta: -0.1, ratingAfter: 2.5 }),
    ]);
    expect(validateClubDatabase(db)).toEqual([]);
  });

  it('accepts a valid reversal of an initial assessment with matching null match', () => {
    const db = dbWithRatingApps([
      ratingApp({ id: 'a0', kind: 'initial-assessment', matchId: null, ratingBefore: 2.6, delta: 0, ratingAfter: 2.6 }),
      ratingApp({ id: 'a1', kind: 'reversal', reversalReference: 'a0', matchId: null, ratingBefore: 2.6, delta: -0.1, ratingAfter: 2.5 }),
    ]);
    expect(validateClubDatabase(db)).toEqual([]);
  });

  it('rejects a self-reversal', () => {
    const db = dbWithRatingApps([ratingApp({ id: 'a1', kind: 'reversal', reversalReference: 'a1' })]);
    const issues = validateClubDatabase(db);
    expect(issueAt(issues, 'ratingApplications[0].reversalReference')?.message).toMatch(/cannot reverse itself/);
  });

  it('rejects an unknown reversal target', () => {
    const db = dbWithRatingApps([ratingApp({ id: 'a1', kind: 'reversal', reversalReference: 'ghost' })]);
    const issues = validateClubDatabase(db);
    expect(issueAt(issues, 'ratingApplications[0].reversalReference')?.message).toMatch(/unknown application "ghost"/);
  });

  it('rejects a reversal for a different player', () => {
    const db = dbWithRatingApps([
      ratingApp({ id: 'a1', playerId: 'p1' }),
      ratingApp({ id: 'a2', kind: 'reversal', reversalReference: 'a1', playerId: 'p2', ratingBefore: 2.6, delta: -0.1, ratingAfter: 2.5 }),
    ]);
    const issues = validateClubDatabase(db);
    expect(issueAt(issues, 'ratingApplications[1].reversalReference')?.message).toMatch(/same player/);
  });

  it('rejects a reversal whose match does not match its target', () => {
    const db = dbWithRatingApps(
      [
        ratingApp({ id: 'a1', matchId: 'm1' }),
        ratingApp({ id: 'a2', kind: 'reversal', reversalReference: 'a1', matchId: 'm2', ratingBefore: 2.6, delta: -0.1, ratingAfter: 2.5 }),
      ],
      [completedMatch('m2')],
    );
    const issues = validateClubDatabase(db);
    expect(issueAt(issues, 'ratingApplications[1].matchId')?.message).toMatch(/same match as its target/);
  });

  it('rejects reversing a reversal (no chains or cycles)', () => {
    const db = dbWithRatingApps([
      ratingApp({ id: 'a1' }),
      ratingApp({ id: 'a2', kind: 'reversal', reversalReference: 'a1', ratingBefore: 2.6, delta: -0.1, ratingAfter: 2.5 }),
      ratingApp({ id: 'a3', kind: 'reversal', reversalReference: 'a2', ratingBefore: 2.5, delta: 0.1, ratingAfter: 2.6 }),
    ]);
    const issues = validateClubDatabase(db);
    expect(issueAt(issues, 'ratingApplications[2].reversalReference')?.message).toMatch(/only target an original, non-reversal/);
  });

  it('rejects a second reversal of an already-reversed application', () => {
    const db = dbWithRatingApps([
      ratingApp({ id: 'a1' }),
      ratingApp({ id: 'a2', kind: 'reversal', reversalReference: 'a1', ratingBefore: 2.6, delta: -0.1, ratingAfter: 2.5 }),
      ratingApp({ id: 'a3', kind: 'reversal', reversalReference: 'a1', ratingBefore: 2.6, delta: -0.1, ratingAfter: 2.5 }),
    ]);
    const issues = validateClubDatabase(db);
    expect(issueAt(issues, 'ratingApplications[2].reversalReference')?.message).toMatch(/already been reversed/);
  });

  it('rejects a reversal reference on a non-reversal and does not treat its target as reversed', () => {
    const db = dbWithRatingApps([
      ratingApp({ id: 'a1' }),
      ratingApp({ id: 'a2', kind: 'match', reversalReference: 'a1', ratingBefore: 2.6, delta: 0.1, ratingAfter: 2.7 }),
    ]);
    const issues = validateClubDatabase(db);
    expect(issueAt(issues, 'ratingApplications[1].reversalReference')?.message).toMatch(/only a reversal application may carry/);
    // The invalid record did not mark a1 reversed, so the duplicate-active check still fires.
    expect(issues.some((issue) => /at most one active rating application/.test(issue.message))).toBe(true);
  });
});

function tournamentFixture(): Tournament {
  return {
    id: 't1',
    name: 'Test Tournament',
    date: '2026-12-20',
    startTime: '09:00',
    venueId: null,
    courtIds: [],
    format: 'singles',
    tournamentFormat: 'single-elimination',
    entryMode: 'singles',
    scoringSnapshot: { mode: 'side-out', targetScore: 11, winByTwo: true, bestOf: 3 },
    seedingConfig: {},
    qualificationRules: {},
    status: 'draft',
    rosterLockedAt: null,
    notes: '',
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function entryFixture(id: string, playerId: string, overrides: Partial<TournamentEntry> = {}): TournamentEntry {
  return {
    id,
    tournamentId: 't1',
    name: `Entry ${id}`,
    playerIds: [playerId],
    seed: null,
    poolId: null,
    status: 'active',
    checkedInAt: null,
    replacementAudit: [],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function payloadMatch(id: string): Match {
  return {
    id,
    category: 'tournament',
    sessionId: null,
    eventId: null,
    tournamentId: 't1',
    format: 'singles',
    sides: {
      A: { label: 'A', players: [{ playerId: 'p1', name: 'Player p1' }] },
      B: { label: 'B', players: [{ playerId: 'p2', name: 'Player p2' }] },
    },
    scoring: { mode: 'side-out', targetScore: 11, winByTwo: true, bestOf: 3 },
    ratingParameters: { ...INITIAL_RATING_PARAMETERS },
    games: [],
    winner: null,
    courtId: null,
    scheduledOrder: null,
    scheduledStartAt: null,
    status: 'scheduled',
    resultKind: 'played',
    administrativeReason: null,
    administrativeActor: null,
    ratingEligibility: { eligible: false, reason: 'payload fixture' },
    resultVersion: 0,
    locked: false,
    assignmentOrigin: 'generated',
    overrideReason: null,
    reviewRequired: false,
    reviewReason: null,
    createdAt: NOW,
    startedAt: null,
    completedAt: null,
    updatedAt: NOW,
    notes: '',
    voidReason: null,
    voidedAt: null,
    hostLabel: null,
  };
}

function refFixture(id: string, matchId: string, slotA: TournamentMatchReference['slotA'], slotB: TournamentMatchReference['slotB']): TournamentMatchReference {
  return { id, tournamentId: 't1', matchId, stage: 'final', round: 1, poolId: null, slotA, slotB };
}

function validPayload(): TournamentSnapshotPayload {
  return {
    tournament: tournamentFixture(),
    entries: [entryFixture('e1', 'p1'), entryFixture('e2', 'p2')],
    pools: [],
    matches: [payloadMatch('m1'), payloadMatch('m2')],
    matchReferences: [
      refFixture('r1', 'm1', { type: 'entrant', entryId: 'e1' }, { type: 'entrant', entryId: 'e2' }),
      refFixture('r2', 'm2', { type: 'winner-of', matchId: 'm1' }, { type: 'entrant', entryId: 'e2' }),
    ],
    resultVersions: [],
    standings: [],
    capturedAt: NOW,
  };
}

const clonePayload = (payload: TournamentSnapshotPayload): TournamentSnapshotPayload =>
  JSON.parse(JSON.stringify(payload)) as TournamentSnapshotPayload;

describe('tournament snapshot payload validation (L-3)', () => {
  it('accepts a valid payload', () => {
    expect(validateTournamentSnapshotPayload(validPayload())).toEqual([]);
  });

  it('rejects a multi-node bracket cycle', () => {
    const payload = clonePayload(validPayload());
    payload.matchReferences[0].slotA = { type: 'winner-of', matchId: 'm2' };
    payload.matchReferences[1].slotA = { type: 'winner-of', matchId: 'm1' };
    const issues = validateTournamentSnapshotPayload(payload);
    expect(issueAt(issues, 'payload.matchReferences')?.message).toMatch(/contain a cycle/);
  });

  it('rejects a duplicate player within one entry', () => {
    const payload = clonePayload(validPayload());
    payload.entries[0].playerIds = ['p1', 'p1'];
    const issues = validateTournamentSnapshotPayload(payload);
    expect(issues.some((issue) => issue.path === 'payload.entries[0].playerIds' && /duplicate player in entry/.test(issue.message))).toBe(true);
  });

  it('rejects the same player in two active entries', () => {
    const payload = clonePayload(validPayload());
    payload.entries.push(entryFixture('e3', 'p1'));
    const issues = validateTournamentSnapshotPayload(payload);
    expect(issueAt(issues, 'payload.entries[2]')?.message).toMatch(/more than one active entry/);
  });

  it('rejects duplicate pool entry references', () => {
    const payload = clonePayload(validPayload());
    payload.entries[0].poolId = 'pool1';
    payload.pools = [{ id: 'pool1', tournamentId: 't1', name: 'Pool 1', entryIds: ['e1', 'e1'] }];
    const issues = validateTournamentSnapshotPayload(payload);
    expect(issues.some((issue) => issue.path === 'payload.pools[0].entryIds[1]' && /duplicate entry reference/.test(issue.message))).toBe(true);
  });

  it('rejects an entry whose assigned pool does not list it back', () => {
    const payload = clonePayload(validPayload());
    payload.entries[0].poolId = 'pool1';
    payload.pools = [{ id: 'pool1', tournamentId: 't1', name: 'Pool 1', entryIds: [] }];
    const issues = validateTournamentSnapshotPayload(payload);
    expect(issueAt(issues, 'payload.entries[0].poolId')?.message).toMatch(/not listed in its assigned pool/);
  });

  it('rejects identical bracket slots and duplicate reference ids', () => {
    const payload = clonePayload(validPayload());
    payload.matchReferences[0].slotB = { type: 'entrant', entryId: 'e1' };
    payload.matchReferences[1].id = 'r1';
    const issues = validateTournamentSnapshotPayload(payload);
    expect(issueAt(issues, 'payload.matchReferences[0]')?.message).toMatch(/both bracket slots reference the same source/);
    expect(issueAt(issues, 'payload.matchReferences[1].id')?.message).toMatch(/duplicate reference id/);
  });

  it('rejects a source match belonging to another tournament', () => {
    const payload = clonePayload(validPayload());
    payload.matches[0].tournamentId = 'other-tournament';
    const issues = validateTournamentSnapshotPayload(payload);
    expect(issueAt(issues, 'payload.matchReferences[1].slotA')?.message).toMatch(/source match belongs to another tournament/);
  });
});
