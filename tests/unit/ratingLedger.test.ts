import { describe, expect, it } from 'vitest';
import { deriveClubRatingLedger, derivePlayerRatingLedger } from '../../src/domain/projections/ratingLedger';
import type { ClubDatabase, RatingApplication } from '../../src/domain/types';
import { INITIAL_RATING_PARAMETERS } from '../../src/domain/defaults';
import { addBaseline, addMatch, addMatchApplication, addPlayer, freshDb } from './helpers/playerFixtures';

const EARLIER = '2026-12-15T09:00:00.000Z';
const NOW = '2026-12-17T10:00:00.000Z';

function addReversal(
  db: ClubDatabase,
  id: string,
  targetId: string,
  playerId: string,
  before: number,
  after: number,
): RatingApplication {
  const application: RatingApplication = {
    id,
    matchId: null,
    playerId,
    ratingBefore: before,
    delta: after - before,
    ratingAfter: after,
    matchCategory: null,
    calculationParameters: { ...INITIAL_RATING_PARAMETERS },
    parameterVersion: INITIAL_RATING_PARAMETERS.parameterVersion,
    formulaVersion: INITIAL_RATING_PARAMETERS.formulaVersion,
    sourceResultVersion: null,
    timestamp: NOW,
    reversalReference: targetId,
    kind: 'reversal',
    reason: 'test reversal',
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

function playerWithBaselines(rating = 3.1): ClubDatabase {
  const db = freshDb();
  addPlayer(db, 'p1', { fullName: 'Alex Rivera', rating });
  addBaseline(db, 'p1', 2.5, EARLIER);
  addBaseline(db, 'p1', 3.1, NOW);
  return db;
}

describe('rating ledger projection (M7.1)', () => {
  it('returns a truthful empty ledger', () => {
    const ledger = deriveClubRatingLedger(freshDb());
    expect(ledger.players).toEqual([]);
    expect(ledger.entries).toEqual([]);
    expect(ledger.countsByKind).toEqual({ 'initial-assessment': 0, match: 0, reversal: 0, replay: 0 });
    expect(ledger.reversalCount).toBe(0);
    expect(ledger.activeApplicationIds).toEqual([]);
    expect(ledger.reversedApplicationIds).toEqual([]);
    expect(ledger.classifications).toEqual({ Provisional: 0, Developing: 0, Established: 0 });
    expect(ledger.averageRating).toBeNull();
    expect(ledger.minimumRating).toBeNull();
    expect(ledger.maximumRating).toBeNull();
    expect(ledger.formulaVersion).toBe('dinkr-rating-v1');
    expect(ledger.parameterVersions).toEqual([]);
    expect(ledger.formulaVersions).toEqual(['dinkr-rating-v1']);
    expect(ledger.inconsistencies).toEqual([]);
  });

  it('exposes the baseline chain and the current baseline', () => {
    const ledger = deriveClubRatingLedger(playerWithBaselines());
    const summary = ledger.players[0];
    expect(summary.entries.map((entry) => entry.application.ratingAfter)).toEqual([2.5, 3.1]);
    expect(summary.activeBaselineCount).toBe(2);
    expect(summary.currentBaseline?.ratingAfter).toBe(3.1);
    expect(summary.entries.every((entry) => entry.state === 'active')).toBe(true);
    expect(summary.entries[1].isCurrentBaseline).toBe(true);
    expect(summary.cacheConsistency).toBe('consistent');
    expect(derivePlayerRatingLedger(playerWithBaselines(), 'p1')?.currentBaseline?.ratingAfter).toBe(3.1);
    expect(derivePlayerRatingLedger(freshDb(), 'missing')).toBeNull();
  });

  it('reports a cache mismatch without repairing it', () => {
    const db = playerWithBaselines(2.5);
    const ledger = deriveClubRatingLedger(db);
    const summary = ledger.players[0];
    expect(summary.cacheConsistency).toBe('mismatch');
    expect(summary.cacheNote).toMatch(/reported, not repaired/);
    expect(db.players[0].rating).toBe(2.5);
    expect(ledger.inconsistencies.some((issue) => issue.path === 'players[0].rating')).toBe(true);
  });

  it('marks reversals, their targets and the surviving baseline', () => {
    const db = playerWithBaselines();
    addReversal(db, 'r1', 'baseline-p1-1', 'p1', 3.1, 2.5);
    const ledger = deriveClubRatingLedger(db);
    const summary = ledger.players[0];
    expect(summary.entries.map((entry) => entry.state)).toEqual(['active', 'reversed', 'reversal']);
    expect(summary.entries[1].reversedBy).toBe('r1');
    expect(summary.entries[2].reversalOf).toBe('baseline-p1-1');
    expect(summary.currentBaseline?.id).toBe('baseline-p1-0');
    expect(ledger.reversalCount).toBe(1);
    expect(ledger.activeApplicationIds).toEqual(['baseline-p1-0']);
    expect(ledger.reversedApplicationIds).toEqual(['baseline-p1-1']);
    expect(ledger.countsByKind).toEqual({ 'initial-assessment': 2, match: 0, reversal: 1, replay: 0 });
  });

  it('cannot verify the cache once match-based applications exist', () => {
    const db = playerWithBaselines();
    addMatch(db, { id: 'm1', sideA: ['p1'], sideB: ['p2'], eligible: true });
    addPlayer(db, 'p2');
    addMatchApplication(db, 'm1', 'p1');
    const summary = deriveClubRatingLedger(db).players.find((p) => p.player.id === 'p1')!;
    expect(summary.hasMatchApplications).toBe(true);
    expect(summary.cacheConsistency).toBe('not-derivable');
    expect(summary.cacheNote).toMatch(/§18\.1/);
  });

  it('exposes parameter and formula versions from records and settings', () => {
    const db = playerWithBaselines();
    db.ratingApplications[0] = { ...db.ratingApplications[0], parameterVersion: 'params-v1' };
    const ledger = deriveClubRatingLedger(db);
    expect(ledger.parameterVersions).toEqual(['dinkr-rating-v1', 'params-v1']);
    expect(ledger.formulaVersions).toEqual(['dinkr-rating-v1']);
    expect(ledger.formulaVersion).toBe('dinkr-rating-v1');
  });

  it('reuses the existing classification function for its distribution', () => {
    const db = freshDb();
    addPlayer(db, 'p1');
    addPlayer(db, 'p2');
    for (let index = 0; index < 9; index += 1) {
      addMatch(db, { id: `m-${index}`, sideA: ['p1'], sideB: ['p2'], eligible: true });
    }
    const ledger = deriveClubRatingLedger(db);
    expect(ledger.eligibleMatchCounts.p1).toBe(9);
    expect(ledger.classifications.Developing).toBe(2);
  });

  it('reports structural ledger issues from validation without reinterpreting them', () => {
    const db = playerWithBaselines();
    addReversal(db, 'r1', 'ghost-application', 'p1', 3.1, 2.5);
    const ledger = deriveClubRatingLedger(db);
    expect(ledger.inconsistencies.some((issue) => /unknown application/i.test(issue.message))).toBe(true);
    // The reversal record itself is preserved.
    expect(db.ratingApplications.some((application) => application.id === 'r1')).toBe(true);
  });

  it('never mutates the database', () => {
    const db = playerWithBaselines();
    const before = JSON.stringify(db);
    deriveClubRatingLedger(db);
    expect(JSON.stringify(db)).toBe(before);
  });
});
