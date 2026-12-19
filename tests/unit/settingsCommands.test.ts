import { beforeEach, describe, expect, it } from 'vitest';
import {
  addCourt,
  addDivision,
  addVenue,
  renameDivision,
  setCourtActive,
  setDivisionActive,
  setDivisionOrder,
  setVenueActive,
  updateClubDefaults,
  updateClubDetails,
  updateCourt,
  updateRatingParameters,
  updateVenue,
} from '../../src/domain/commands/settings';
import type { CommandContext, CommandResult } from '../../src/domain/commands/result';
import { createEmptyClubDatabase } from '../../src/domain/defaults';
import type { Player } from '../../src/domain/types';
import { validateClubDatabase } from '../../src/domain/validation';

const NOW = '2026-12-16T10:00:00.000Z';
let counter: number;

beforeEach(() => {
  counter = 0;
});

function ctx(): CommandContext {
  return { now: NOW, createId: () => `id-${++counter}` };
}

function ok<T>(result: CommandResult<T>): Extract<CommandResult<T>, { ok: true }> {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.issues.map((i) => `${i.path}: ${i.message}`).join('; '));
  return result;
}

function player(id: string, divisionId: string): Player {
  return {
    id,
    fullName: `Player ${id}`,
    avatarUrl: '',
    phone: '',
    email: '',
    status: 'active',
    divisionId,
    rating: 2.5,
    createdAt: NOW,
    updatedAt: NOW,
    notes: '',
  };
}

describe('settings commands (M1)', () => {
  it('starts with the six PRD divisions in order', () => {
    const db = createEmptyClubDatabase(NOW);
    expect(db.settings.divisions.map((d) => d.name)).toEqual([
      'Beginner',
      'Advanced Beginner',
      'Low Novice',
      'High Novice',
      'Low Intermediate',
      'High Intermediate',
    ]);
    expect(db.settings.divisions.map((d) => d.sortOrder)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('adds a division at the end and rejects empty or duplicate names', () => {
    const db = createEmptyClubDatabase(NOW);
    const added = ok(addDivision(db, { name: '  Competitive  ' }, ctx()));
    const division = added.db.settings.divisions.at(-1)!;
    expect(division.name).toBe('Competitive');
    expect(division.sortOrder).toBe(7);
    expect(division.active).toBe(true);
    expect(validateClubDatabase(added.db)).toEqual([]);

    expect(addDivision(db, { name: '   ' }, ctx()).ok).toBe(false);
    expect(addDivision(db, { name: 'beginner' }, ctx()).ok).toBe(false);
  });

  it('renames a division without touching player references or order', () => {
    const base = createEmptyClubDatabase(NOW);
    base.players = [player('p1', base.settings.divisions[0].id)];
    const result = ok(renameDivision(base, { divisionId: base.settings.divisions[0].id, name: 'Novice Plus' }, ctx()));
    const division = result.db.settings.divisions[0];
    expect(division.name).toBe('Novice Plus');
    expect(division.sortOrder).toBe(1);
    expect(division.active).toBe(true);
    expect(result.db.players[0].divisionId).toBe(division.id);
    expect(validateClubDatabase(result.db)).toEqual([]);

    expect(renameDivision(base, { divisionId: 'missing', name: 'X' }, ctx()).ok).toBe(false);
    expect(renameDivision(base, { divisionId: division.id, name: 'Low Novice' }, ctx()).ok).toBe(false);
    // Same name is a genuine no-op (same reference, nothing to persist).
    expect(renameDivision(base, { divisionId: division.id, name: 'Beginner' }, ctx()).db).toBe(base);
  });

  it('reorders and renumbers divisions while keeping player references valid', () => {
    const base = createEmptyClubDatabase(NOW);
    base.players = [player('p1', base.settings.divisions[0].id)];
    const ids = base.settings.divisions.map((d) => d.id);
    const reordered = ok(setDivisionOrder(base, { orderedIds: [ids[1], ids[0], ...ids.slice(2)] }, ctx()));
    expect(reordered.db.settings.divisions.map((d) => d.id).slice(0, 2)).toEqual([ids[1], ids[0]]);
    expect(reordered.db.settings.divisions.map((d) => d.sortOrder)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(reordered.db.players[0].divisionId).toBe(ids[0]);
    expect(validateClubDatabase(reordered.db)).toEqual([]);

    expect(setDivisionOrder(base, { orderedIds: [ids[0]] }, ctx()).ok).toBe(false);
    expect(setDivisionOrder(base, { orderedIds: [...ids.slice(1), ids[1]] }, ctx()).ok).toBe(false);
    expect(setDivisionOrder(base, { orderedIds: ids }, ctx()).db).toBe(base);
  });

  it('deactivates a division without invalidating assigned players', () => {
    const base = createEmptyClubDatabase(NOW);
    base.players = [player('p1', base.settings.divisions[0].id)];
    const result = ok(setDivisionActive(base, { divisionId: base.settings.divisions[0].id, active: false }, ctx()));
    expect(result.db.settings.divisions[0].active).toBe(false);
    expect(result.db.players[0].divisionId).toBe(base.settings.divisions[0].id);
    expect(validateClubDatabase(result.db)).toEqual([]);
    expect(setDivisionActive(result.db, { divisionId: base.settings.divisions[0].id, active: false }, ctx()).db).toBe(result.db);
  });

  it('updates club details and treats identical values as a no-op', () => {
    const base = createEmptyClubDatabase(NOW);
    const result = ok(updateClubDetails(base, { clubName: '  Dinkr Club ', clubDetails: ' Court 3 ' }, ctx()));
    expect(result.db.settings.clubName).toBe('Dinkr Club');
    expect(result.db.settings.clubDetails).toBe('Court 3');
    expect(result.db.settings.updatedAt).toBe(NOW);
    expect(updateClubDetails(result.db, { clubName: 'Dinkr Club', clubDetails: 'Court 3' }, ctx()).db).toBe(result.db);
  });

  it('manages venues and keeps settings.venueIds in sync', () => {
    const base = createEmptyClubDatabase(NOW);
    const added = ok(addVenue(base, { name: 'Riverside', address: '12 River Rd', notes: '' }, ctx()));
    expect(added.db.venues).toHaveLength(1);
    expect(added.db.settings.venueIds).toEqual([added.db.venues[0].id]);
    expect(validateClubDatabase(added.db)).toEqual([]);

    const updated = ok(
      updateVenue(added.db, { venueId: added.db.venues[0].id, name: 'Riverside Courts', address: '13 River Rd', notes: 'Gate code' }, ctx()),
    );
    expect(updated.db.venues[0].name).toBe('Riverside Courts');
    expect(updated.db.settings.venueIds).toEqual([updated.db.venues[0].id]);

    const deactivated = ok(setVenueActive(updated.db, { venueId: updated.db.venues[0].id, active: false }, ctx()));
    expect(deactivated.db.venues[0].active).toBe(false);
    expect(deactivated.db.settings.venueIds).toContain(deactivated.db.venues[0].id);

    expect(addVenue(base, { name: '  ', address: '', notes: '' }, ctx()).ok).toBe(false);
  });

  it('manages courts with valid venue relationships', () => {
    const base = createEmptyClubDatabase(NOW);
    expect(addCourt(base, { venueId: 'missing', name: 'Court 1' }, ctx()).ok).toBe(false);

    const venue = ok(addVenue(base, { name: 'Riverside', address: '', notes: '' }, ctx()));
    const venueId = venue.db.venues[0].id;
    const court = ok(addCourt(venue.db, { venueId, name: 'Court 1' }, ctx()));
    expect(court.db.courts).toHaveLength(1);
    expect(court.db.courts[0].venueId).toBe(venueId);
    expect(court.db.settings.courtIds).toEqual([court.db.courts[0].id]);
    expect(validateClubDatabase(court.db)).toEqual([]);

    const secondVenue = ok(addVenue(court.db, { name: 'Northside', address: '', notes: '' }, ctx()));
    const moved = ok(updateCourt(secondVenue.db, { courtId: secondVenue.db.courts[0].id, venueId: secondVenue.db.venues[1].id, name: 'Court 1A' }, ctx()));
    expect(moved.db.courts[0].name).toBe('Court 1A');
    expect(moved.db.courts[0].venueId).toBe(secondVenue.db.venues[1].id);

    const deactivated = ok(setCourtActive(moved.db, { courtId: moved.db.courts[0].id, active: false }, ctx()));
    expect(deactivated.db.courts[0].active).toBe(false);
    expect(deactivated.db.settings.courtIds).toContain(deactivated.db.courts[0].id);
    expect(updateCourt(moved.db, { courtId: moved.db.courts[0].id, venueId: 'missing', name: 'X' }, ctx()).ok).toBe(false);
  });

  it('reactivates divisions, venues and courts without changing identity or references', () => {
    const base = createEmptyClubDatabase(NOW);
    base.players = [player('p1', base.settings.divisions[0].id)];
    const divisionId = base.settings.divisions[0].id;

    const divisionOff = ok(setDivisionActive(base, { divisionId, active: false }, ctx()));
    const divisionOn = ok(setDivisionActive(divisionOff.db, { divisionId, active: true }, ctx()));
    expect(divisionOn.db.settings.divisions).toHaveLength(6);
    expect(divisionOn.db.settings.divisions[0].id).toBe(divisionId);
    expect(divisionOn.db.settings.divisions[0].active).toBe(true);
    expect(divisionOn.db.players[0].divisionId).toBe(divisionId);
    expect(validateClubDatabase(divisionOn.db)).toEqual([]);

    const venue = ok(addVenue(divisionOn.db, { name: 'Riverside', address: '', notes: '' }, ctx()));
    const venueId = venue.db.venues[0].id;
    const court = ok(addCourt(venue.db, { venueId, name: 'Court 1' }, ctx()));
    const courtId = court.db.courts[0].id;

    const venueOff = ok(setVenueActive(court.db, { venueId, active: false }, ctx()));
    const venueOn = ok(setVenueActive(venueOff.db, { venueId, active: true }, ctx()));
    expect(venueOn.db.venues).toHaveLength(1);
    expect(venueOn.db.venues[0].id).toBe(venueId);
    expect(venueOn.db.venues[0].active).toBe(true);
    expect(venueOn.db.courts[0].venueId).toBe(venueId);
    expect(venueOn.db.settings.venueIds).toEqual([venueId]);

    const courtOff = ok(setCourtActive(venueOn.db, { courtId, active: false }, ctx()));
    const courtOn = ok(setCourtActive(courtOff.db, { courtId, active: true }, ctx()));
    expect(courtOn.db.courts).toHaveLength(1);
    expect(courtOn.db.courts[0].id).toBe(courtId);
    expect(courtOn.db.courts[0].active).toBe(true);
    expect(courtOn.db.settings.courtIds).toEqual([courtId]);
    expect(validateClubDatabase(courtOn.db)).toEqual([]);
  });

  it('appends audit entries in the same command result', () => {
    const base = createEmptyClubDatabase(NOW);
    const result = ok(addDivision(base, { name: 'Competitive' }, ctx()));
    const entry = result.db.activityLog.at(-1)!;
    expect(entry.action).toBe('division.add');
    expect(entry.entityType).toBe('settings');
    expect(entry.summary).toContain('Competitive');
    expect(result.activity).toHaveLength(1);
    expect(result.activity[0].id).toBe(entry.id);
  });

  it('never mutates the input database', () => {
    const base = createEmptyClubDatabase(NOW);
    const rawBefore = JSON.stringify(base);
    addDivision(base, { name: 'Competitive' }, ctx());
    addVenue(base, { name: 'Riverside', address: '', notes: '' }, ctx());
    expect(JSON.stringify(base)).toBe(rawBefore);
  });
});

describe('rating parameter editing (PRD 9.2, 9.9, 12)', () => {
  it('persists validated parameter values without touching match or ledger history', () => {
    const db = createEmptyClubDatabase(NOW);
    const parameters = {
      ...db.settings.ratingParameters,
      kFactor: 0.08,
      maximumRating: 5.5,
    };
    const result = ok(updateRatingParameters(db, parameters, ctx()));
    expect(result.db.settings.ratingParameters).toMatchObject({ kFactor: 0.08, maximumRating: 5.5 });
    expect(result.db.settings.ratingParameters.parameterVersion).toBe(
      db.settings.ratingParameters.parameterVersion,
    );
    expect(result.db.matches).toEqual(db.matches);
    expect(result.db.ratingApplications).toEqual(db.ratingApplications);
    expect(result.db.activityLog.at(-1)?.action).toBe('rating-parameters.update');
    expect(validateClubDatabase(result.db)).toEqual([]);
    // The input database is unchanged.
    expect(db.settings.ratingParameters.kFactor).toBe(0.06);
  });

  it('keeps the flat settings mirrors in sync so the database stays valid', () => {
    const db = createEmptyClubDatabase(NOW);
    const result = ok(
      updateRatingParameters(
        db,
        { ...db.settings.ratingParameters, startingRating: 3, minimumRating: 2.25 },
        ctx(),
      ),
    );
    expect(result.db.settings.defaultStartingRating).toBe(3);
    expect(result.db.settings.minimumRating).toBe(2.25);
    expect(validateClubDatabase(result.db)).toEqual([]);
  });

  it('rejects invalid parameters and reports the reason', () => {
    const db = createEmptyClubDatabase(NOW);
    const invalid = { ...db.settings.ratingParameters, expectedOutcomeDivisor: 0 };
    const result = updateRatingParameters(db, invalid, ctx());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues[0].message).toContain('divisor');
  });

  it('returns unchanged when the values are identical', () => {
    const db = createEmptyClubDatabase(NOW);
    const result = ok(updateRatingParameters(db, { ...db.settings.ratingParameters }, ctx()));
    expect(result.db).toBe(db);
  });
});

describe('club defaults editing (PRD 12)', () => {
  it('persists an approved scoring preset and Open Play defaults', () => {
    const db = createEmptyClubDatabase(NOW);
    const result = ok(
      updateClubDefaults(
        db,
        {
          scoringDefaults: { mode: 'side-out', targetScore: 11, winByTwo: true, bestOf: 5 },
          openPlayDefaults: { format: 'singles', targetCompletedMatches: 5, maxGamesPerPlayer: null },
        },
        ctx(),
      ),
    );
    expect(result.db.settings.scoringDefaults).toMatchObject({ targetScore: 11, bestOf: 5 });
    expect(result.db.settings.openPlayDefaults).toMatchObject({
      format: 'singles',
      targetCompletedMatches: 5,
      maxGamesPerPlayer: null,
    });
    expect(result.db.activityLog.at(-1)?.action).toBe('club-defaults.update');
    expect(validateClubDatabase(result.db)).toEqual([]);
  });

  it('rejects an unapproved scoring combination and invalid limits', () => {
    const db = createEmptyClubDatabase(NOW);
    const base = {
      scoringDefaults: { ...db.settings.scoringDefaults },
      openPlayDefaults: { ...db.settings.openPlayDefaults },
    };
    expect(
      updateClubDefaults(db, { ...base, scoringDefaults: { ...base.scoringDefaults, targetScore: 12 } }, ctx()).ok,
    ).toBe(false);
    expect(
      updateClubDefaults(db, { ...base, openPlayDefaults: { ...base.openPlayDefaults, targetCompletedMatches: 0 } }, ctx()).ok,
    ).toBe(false);
    expect(
      updateClubDefaults(db, { ...base, openPlayDefaults: { ...base.openPlayDefaults, maxGamesPerPlayer: 0 } }, ctx()).ok,
    ).toBe(false);
  });

  it('is a no-op when nothing changed', () => {
    const db = createEmptyClubDatabase(NOW);
    const result = ok(
      updateClubDefaults(
        db,
        { scoringDefaults: { ...db.settings.scoringDefaults }, openPlayDefaults: { ...db.settings.openPlayDefaults } },
        ctx(),
      ),
    );
    expect(result.db).toBe(db);
  });
});
