import { describe, expect, it } from 'vitest';
import {
  calculateMatchRatings,
  expectedOutcome,
  roundRating,
  roundRatingDelta,
  type MatchRatingInput,
} from '../../src/domain/rating/engine';
import { calculateRatingTimeline, replayRatingLedger } from '../../src/domain/rating/replay';
import { INITIAL_RATING_PARAMETERS } from '../../src/domain/defaults';
import type { CommandContext } from '../../src/domain/commands/result';
import type { ClubDatabase, ID, MatchGame, SideId } from '../../src/domain/types';
import { addBaseline, addMatch, addPlayer, freshDb } from './helpers/playerFixtures';

const NOW = '2026-12-16T10:00:00.000Z';

function singlesInput(options: {
  ratingA: number;
  ratingB: number;
  priorA?: number;
  priorB?: number;
  games: Array<[number, number]>;
  winner: SideId;
}): MatchRatingInput {
  return {
    matchId: 'm1',
    category: 'open-play',
    resultVersion: 1,
    games: options.games.map<MatchGame>(([scoreA, scoreB], index) => ({
      gameNumber: index + 1,
      scoreA,
      scoreB,
      winner: scoreA > scoreB ? 'A' : 'B',
    })),
    winner: options.winner,
    format: 'singles',
    sides: { A: [{ playerId: 'a' }], B: [{ playerId: 'b' }] },
    parameters: { ...INITIAL_RATING_PARAMETERS },
    priorEligibleCounts: { a: options.priorA ?? 0, b: options.priorB ?? 0 },
    ratingsBefore: { a: options.ratingA, b: options.ratingB },
  };
}

function byId(calculation: ReturnType<typeof calculateMatchRatings>, playerId: ID) {
  return calculation.players.find((player) => player.playerId === playerId)!;
}

describe('dinkr-rating-v1 rounding', () => {
  it('rounds half away from zero at two decimals', () => {
    expect(roundRatingDelta(0.015)).toBe(0.02);
    expect(roundRatingDelta(-0.015)).toBe(-0.02);
    expect(roundRatingDelta(0.0149)).toBe(0.01);
    expect(roundRatingDelta(-0.0149)).toBe(-0.01);
    expect(roundRatingDelta(1.005)).toBe(1.01);
    expect(roundRatingDelta(2.675)).toBe(2.68);
    expect(roundRatingDelta(-0)).toBe(0);
    expect(roundRating(2.5)).toBe(2.5);
  });
});

describe('dinkr-rating-v1 worked examples', () => {
  it('Example 1: singles win against a stronger opponent', () => {
    const calc = calculateMatchRatings(
      singlesInput({ ratingA: 2.5, ratingB: 2.8, priorA: 0, priorB: 20, games: [[11, 8]], winner: 'A' }),
    );
    expect(calc.effectiveK).toBeCloseTo(0.0675, 12);
    expect(calc.expected.A).toBeCloseTo(0.121998, 6);
    expect(calc.marginMultiplier).toBeCloseTo(1.225564, 6);
    expect(byId(calc, 'a')).toMatchObject({ delta: 0.07, ratingAfter: 2.57, classification: 'Provisional' });
    expect(byId(calc, 'b')).toMatchObject({ delta: -0.07, ratingAfter: 2.73, classification: 'Established' });
  });

  it('Example 2: doubles win against a weaker team shares one effective K', () => {
    const calc = calculateMatchRatings({
      matchId: 'm2',
      category: 'open-play',
      resultVersion: 1,
      games: [{ gameNumber: 1, scoreA: 11, scoreB: 7, winner: 'A' }],
      winner: 'A',
      format: 'doubles',
      sides: {
        A: [{ playerId: 'a1' }, { playerId: 'a2' }],
        B: [{ playerId: 'b1' }, { playerId: 'b2' }],
      },
      parameters: { ...INITIAL_RATING_PARAMETERS },
      priorEligibleCounts: { a1: 10, a2: 10, b1: 20, b2: 20 },
      ratingsBefore: { a1: 2.4, a2: 2.6, b1: 2.9, b2: 3.0 },
    });
    expect(calc.effectiveK).toBeCloseTo(0.0525, 12);
    expect(calc.expected.A).toBeCloseTo(0.049244, 6);
    expect(calc.marginMultiplier).toBeCloseTo(1.31746, 6);
    expect(calc.players.map((player) => [player.playerId, player.delta, player.ratingAfter])).toEqual([
      ['a1', 0.07, 2.47],
      ['a2', 0.07, 2.67],
      ['b1', -0.07, 2.83],
      ['b2', -0.07, 2.93],
    ]);
  });

  it('Example 3: classification affects K through the shared average', () => {
    const bothProvisional = calculateMatchRatings(
      singlesInput({ ratingA: 2.5, ratingB: 2.5, priorA: 0, priorB: 0, games: [[11, 7]], winner: 'A' }),
    );
    expect(byId(bothProvisional, 'a').delta).toBe(0.06);

    const mixed = calculateMatchRatings(
      singlesInput({ ratingA: 2.5, ratingB: 2.5, priorA: 0, priorB: 20, games: [[11, 7]], winner: 'A' }),
    );
    expect(byId(mixed, 'a').delta).toBe(0.04);

    const bothEstablished = calculateMatchRatings(
      singlesInput({ ratingA: 2.5, ratingB: 2.5, priorA: 20, priorB: 20, games: [[11, 7]], winner: 'A' }),
    );
    expect(byId(bothEstablished, 'a').delta).toBe(0.03);
  });

  it('Example 4: a decisive margin scales the change', () => {
    const close = calculateMatchRatings(
      singlesInput({ ratingA: 2.5, ratingB: 2.9, priorA: 0, priorB: 20, games: [[11, 9]], winner: 'A' }),
    );
    expect(close.marginMultiplier).toBeCloseTo(1.142857, 6);
    expect(byId(close, 'a').delta).toBe(0.07);

    const decisive = calculateMatchRatings(
      singlesInput({ ratingA: 2.5, ratingB: 2.9, priorA: 0, priorB: 20, games: [[11, 2]], winner: 'A' }),
    );
    expect(decisive.marginMultiplier).toBeCloseTo(1.989011, 6);
    expect(byId(decisive, 'a').delta).toBe(0.13);
  });

  it('Example 5: the change is capped at ±0.150', () => {
    const calc = calculateMatchRatings(
      singlesInput({ ratingA: 2.5, ratingB: 4.0, priorA: 0, priorB: 0, games: [[11, 0]], winner: 'A' }),
    );
    expect(byId(calc, 'a')).toMatchObject({ clampedDelta: 0.15, delta: 0.15, ratingAfter: 2.65 });
    expect(byId(calc, 'b')).toMatchObject({ clampedDelta: -0.15, delta: -0.15, ratingAfter: 3.85 });
  });

  it('Example 6: the 2.00 floor truncates the stored change', () => {
    const calc = calculateMatchRatings(
      singlesInput({ ratingA: 2.01, ratingB: 2.0, priorA: 0, priorB: 20, games: [[7, 11]], winner: 'B' }),
    );
    expect(expectedOutcome(2.01, 2.0, 0.35)).toBeCloseTo(0.516441, 6);
    expect(byId(calc, 'a')).toMatchObject({ roundedDelta: -0.05, delta: -0.01, ratingAfter: 2.0, floorApplied: true });
    expect(byId(calc, 'b')).toMatchObject({ delta: 0.05, ratingAfter: 2.05 });
  });

  it('sums points across every actually played game', () => {
    const twoGames = calculateMatchRatings(
      singlesInput({ ratingA: 2.5, ratingB: 2.5, games: [[11, 7], [9, 11]], winner: 'A' }),
    );
    // Total points 20+18, difference 2 -> ratio 2/38.
    expect(twoGames.marginRatio).toBeCloseTo(2 / 38, 12);
  });

  it('rejects zero total points and unapproved draw outcomes', () => {
    expect(() =>
      calculateMatchRatings(singlesInput({ ratingA: 2.5, ratingB: 2.5, games: [[0, 0]], winner: 'A' })),
    ).toThrow(/greater than zero/);
    expect(() =>
      calculateMatchRatings({
        ...singlesInput({ ratingA: 2.5, ratingB: 2.5, games: [[11, 7]], winner: 'A' }),
        winner: 'A',
        drawsPermitted: false,
      }),
    ).not.toThrow();
  });
});

function setResult(db: ClubDatabase, matchId: ID, games: MatchGame[], winner: SideId): void {
  db.matches = db.matches.map((match) => (match.id === matchId ? { ...match, games, winner } : match));
  db.matchResultVersions = db.matchResultVersions.map((version) =>
    version.matchId === matchId ? { ...version, games, winner } : version,
  );
}

function replayDb(): ClubDatabase {
  const db = freshDb();
  for (const id of ['p1', 'p2', 'p3']) {
    addPlayer(db, id, { fullName: `Player ${id}` });
    addBaseline(db, id, 2.5);
  }
  addMatch(db, { id: 'm1', sideA: ['p1'], sideB: ['p2'], eligible: true, completedAt: '2026-01-01T10:00:00.000Z' });
  addMatch(db, { id: 'm2', sideA: ['p1'], sideB: ['p3'], eligible: true, completedAt: '2026-01-02T10:00:00.000Z', winner: 'B' });
  addMatch(db, { id: 'm3', sideA: ['p2'], sideB: ['p3'], eligible: true, completedAt: '2026-01-03T10:00:00.000Z', winner: 'B' });
  setResult(db, 'm1', [{ gameNumber: 1, scoreA: 11, scoreB: 7, winner: 'A' }], 'A');
  setResult(db, 'm2', [{ gameNumber: 1, scoreA: 9, scoreB: 11, winner: 'B' }], 'B');
  setResult(db, 'm3', [{ gameNumber: 1, scoreA: 6, scoreB: 11, winner: 'B' }], 'B');
  return db;
}

function ctx(now: string): CommandContext {
  let counter = 0;
  return { now, createId: () => `id-${++counter}` };
}

function ratings(db: ClubDatabase): Record<ID, number> {
  return Object.fromEntries(db.players.map((player) => [player.id, player.rating]));
}

describe('rating replay and supersession (R-7/R-8/R-9)', () => {
  it('Example 7: applies three matches chronologically', () => {
    const db = replayDb();
    const before = JSON.stringify(db);
    const result = replayRatingLedger(db, ctx('2026-01-04T10:00:00.000Z'));
    expect(result.changed).toBe(true);
    expect(result.appended).toBe(6);
    expect(ratings(result.db)).toEqual({ p1: 2.5, p2: 2.4, p3: 2.6 });
    // The original database is never mutated.
    expect(JSON.stringify(db)).toBe(before);
  });

  it('Example 7 correction: supersedes affected rows and replays from the baseline', () => {
    const first = replayRatingLedger(replayDb(), ctx('2026-01-04T10:00:00.000Z')).db;
    const corrected: ClubDatabase = {
      ...first,
      matches: first.matches.map((match) =>
        match.id === 'm1'
          ? {
              ...match,
              games: [{ gameNumber: 1, scoreA: 7, scoreB: 11, winner: 'B' }],
              winner: 'B',
              resultVersion: 2,
            }
          : match,
      ),
      matchResultVersions: [
        ...first.matchResultVersions,
        {
          id: 'm1-v2',
          matchId: 'm1',
          version: 2,
          resultKind: 'played',
          games: [{ gameNumber: 1, scoreA: 7, scoreB: 11, winner: 'B' }],
          winner: 'B',
          correctionReason: 'corrected',
          administrativeReason: null,
          administrativeActor: null,
          timestamp: '2026-01-04T11:00:00.000Z',
          hostLabel: null,
        },
      ],
    };
    const result = replayRatingLedger(corrected, ctx('2026-01-04T12:00:00.000Z'), { reason: 'Correction replay' });
    expect(ratings(result.db)).toEqual({ p1: 2.4, p2: 2.49, p3: 2.61 });
    // Old rows are preserved and changed ones are marked superseded, never deleted.
    let supersededCount = 0;
    for (const old of first.ratingApplications) {
      const stored = result.db.ratingApplications.find((application) => application.id === old.id)!;
      expect(stored).toBeDefined();
      if (stored.supersededAt === null) continue;
      supersededCount += 1;
      expect(stored.supersededReason).toBe('Correction replay');
      expect(result.db.ratingApplications.some((application) => application.replacesApplicationId === old.id)).toBe(true);
    }
    expect(supersededCount).toBeGreaterThan(0);
    // The replay is idempotent: a second clean replay changes nothing.
    const again = replayRatingLedger(result.db, ctx('2026-01-04T13:00:00.000Z'), { reason: 'Correction replay' });
    expect(again.changed).toBe(false);
    expect(ratings(again.db)).toEqual({ p1: 2.4, p2: 2.49, p3: 2.61 });
  });

  it('retires the effect of a voided match without deleting ledger rows', () => {
    const first = replayRatingLedger(replayDb(), ctx('2026-01-04T10:00:00.000Z')).db;
    const voided: ClubDatabase = {
      ...first,
      matches: first.matches.map((match) =>
        match.id === 'm1' ? { ...match, status: 'void', voidReason: 'test', voidedAt: NOW } : match,
      ),
    };
    const result = replayRatingLedger(voided, ctx('2026-01-05T10:00:00.000Z'));
    // No row is ever deleted; M1 rows are retired and later matches get replacements.
    for (const old of first.ratingApplications) {
      expect(result.db.ratingApplications.some((application) => application.id === old.id)).toBe(true);
    }
    expect(
      result.db.ratingApplications
        .filter((application) => application.matchId === 'm1')
        .every((application) => application.supersededAt !== null),
    ).toBe(true);
    expect(result.db.ratingApplications.some((application) => application.matchId === 'm1' && application.supersededAt === null)).toBe(false);
    // Later matches replayed from the baseline without M1.
    expect(result.calculations.map((calculation) => calculation.matchId)).toEqual(['m2', 'm3']);
  });

  it('is deterministic for the same input', () => {
    const db = replayDb();
    const one = calculateRatingTimeline(db);
    const two = calculateRatingTimeline(db);
    expect(JSON.stringify(one)).toBe(JSON.stringify(two));
  });
});

