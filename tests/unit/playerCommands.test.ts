import { beforeEach, describe, expect, it } from 'vitest';
import {
  reassessPlayerRating,
  registerPlayer,
  reverseInitialAssessment,
  setPlayerStatus,
  updatePlayer,
  type RegisterPlayerInput,
} from '../../src/domain/commands/players';
import type { CommandContext, CommandResult } from '../../src/domain/commands/result';
import { validateClubDatabase } from '../../src/domain/validation';
import {
  DEFAULT_DIVISION_ID,
  addMatch,
  addMatchApplication,
  addPlayer,
  freshDb,
} from './helpers/playerFixtures';
import { applyClubBackup, createClubBackup, validateClubBackup } from '../../src/storage/clubDb';
import { createMemoryLocalStorage } from './helpers/memoryLocalStorage';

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

const input = (overrides: Partial<RegisterPlayerInput> = {}): RegisterPlayerInput => ({
  fullName: 'Alex Rivera',
  divisionId: DEFAULT_DIVISION_ID,
  initialRating: 2.5,
  phone: '',
  email: '',
  notes: '',
  ...overrides,
});

describe('player commands (M2)', () => {
  it('registers a player with a baseline assessment and no match artifacts', () => {
    const result = ok(registerPlayer(freshDb(), input(), ctx()));
    const player = result.db.players[0];
    expect(player.id).toBe(result.value);
    expect(player.status).toBe('active');
    expect(player.rating).toBe(2.5);

    expect(result.db.ratingApplications).toHaveLength(1);
    expect(result.db.ratingApplications[0]).toMatchObject({
      playerId: player.id,
      kind: 'initial-assessment',
      matchId: null,
      ratingBefore: 2.5,
      ratingAfter: 2.5,
      delta: 0,
      reversalReference: null,
      parameterVersion: 'dinkr-rating-v1',
      formulaVersion: 'dinkr-rating-v1',
    });
    expect(result.db.matches).toEqual([]);
    expect(result.db.matchResultVersions).toEqual([]);
    expect(result.db.activityLog.map((entry) => entry.action)).toEqual([
      'player.create',
      'rating.initial-assessment',
    ]);
    expect(validateClubDatabase(result.db)).toEqual([]);
  });

  it('accepts a host-assigned initial rating above the default', () => {
    const result = ok(registerPlayer(freshDb(), input({ initialRating: 3.1 }), ctx()));
    expect(result.db.players[0].rating).toBe(3.1);
    expect(result.db.ratingApplications[0]).toMatchObject({ ratingBefore: 3.1, ratingAfter: 3.1, delta: 0 });
  });

  it('rejects blank names, unknown divisions, inactive divisions and out-of-range ratings', () => {
    expect(registerPlayer(freshDb(), input({ fullName: '   ' }), ctx()).ok).toBe(false);
    expect(registerPlayer(freshDb(), input({ divisionId: 'missing' }), ctx()).ok).toBe(false);

    const inactiveDivision = freshDb();
    inactiveDivision.settings.divisions[0].active = false;
    expect(registerPlayer(inactiveDivision, input(), ctx()).ok).toBe(false);

    expect(registerPlayer(freshDb(), input({ initialRating: 1.99 }), ctx()).ok).toBe(false);

    const capped = freshDb();
    capped.settings.ratingParameters.maximumRating = 4;
    expect(registerPlayer(capped, input({ initialRating: 4.5 }), ctx()).ok).toBe(false);
  });

  it('allows two players with the same display name because names are not identity (PRD §3.2)', () => {
    const first = ok(registerPlayer(freshDb(), input(), ctx()));
    const second = ok(registerPlayer(first.db, input(), ctx()));
    expect(second.db.players).toHaveLength(2);
    expect(new Set(second.db.players.map((p) => p.id)).size).toBe(2);
    expect(second.db.players.every((p) => p.fullName === 'Alex Rivera')).toBe(true);
  });

  it('edits by ID without changing the rating or the assessment ledger', () => {
    const registered = ok(registerPlayer(freshDb(), input(), ctx()));
    const playerId = registered.value;
    const applicationIds = registered.db.ratingApplications.map((a) => a.id);
    const divisionId = registered.db.settings.divisions[1].id;

    const updated = ok(
      updatePlayer(
        registered.db,
        { playerId, fullName: 'Alex R.', divisionId, phone: '555', email: 'a@example.test', notes: 'Left-handed' },
        ctx(),
      ),
    );

    expect(updated.db.players).toHaveLength(1);
    expect(updated.db.players[0]).toMatchObject({
      id: playerId,
      fullName: 'Alex R.',
      divisionId,
      phone: '555',
      email: 'a@example.test',
      notes: 'Left-handed',
      rating: 2.5,
      status: 'active',
    });
    expect(updated.db.ratingApplications.map((a) => a.id)).toEqual(applicationIds);
  });

  it('keeps an existing inactive division on edit but refuses a new inactive assignment', () => {
    const db = freshDb();
    const inactiveId = db.settings.divisions[1].id;
    const otherInactiveId = db.settings.divisions[2].id;
    db.settings.divisions[1].active = false;
    db.settings.divisions[2].active = false;
    addPlayer(db, 'p1', { divisionId: inactiveId });

    const kept = ok(
      updatePlayer(db, { playerId: 'p1', fullName: 'Player p1', divisionId: inactiveId, phone: '', email: '', notes: '' }, ctx()),
    );
    expect(kept.db.players[0].divisionId).toBe(inactiveId);

    const blocked = updatePlayer(
      db,
      { playerId: 'p1', fullName: 'Player p1', divisionId: otherInactiveId, phone: '', email: '', notes: '' },
      ctx(),
    );
    expect(blocked.ok).toBe(false);
  });

  it('deactivates and reactivates without changing identity or assessments', () => {
    const registered = ok(registerPlayer(freshDb(), input(), ctx()));
    const playerId = registered.value;
    const applicationIds = registered.db.ratingApplications.map((a) => a.id);

    const off = ok(setPlayerStatus(registered.db, { playerId, status: 'inactive' }, ctx()));
    expect(off.db.players[0].status).toBe('inactive');
    expect(off.db.players[0].id).toBe(playerId);
    expect(off.db.ratingApplications.map((a) => a.id)).toEqual(applicationIds);

    const on = ok(setPlayerStatus(off.db, { playerId, status: 'active' }, ctx()));
    expect(on.db.players).toHaveLength(1);
    expect(on.db.players[0]).toMatchObject({ id: playerId, status: 'active', rating: 2.5 });
    expect(on.db.ratingApplications.map((a) => a.id)).toEqual(applicationIds);
  });

  it('appends reassessment baselines and keeps the previous assessment', () => {
    const registered = ok(registerPlayer(freshDb(), input(), ctx()));
    const playerId = registered.value;
    const reassessed = ok(
      reassessPlayerRating(registered.db, { playerId, rating: 3.1, note: 'Assessed at club night' }, ctx()),
    );

    expect(reassessed.db.players[0].rating).toBe(3.1);
    expect(reassessed.db.ratingApplications).toHaveLength(2);
    expect(reassessed.db.ratingApplications[0].ratingAfter).toBe(2.5);
    expect(reassessed.db.ratingApplications[1]).toMatchObject({
      kind: 'initial-assessment',
      matchId: null,
      ratingBefore: 3.1,
      ratingAfter: 3.1,
      delta: 0,
    });
    expect(reassessed.db.ratingApplications[1].reason).toContain('Assessed at club night');
    expect(validateClubDatabase(reassessed.db)).toEqual([]);
  });

  it('blocks reassessment once match-based rating applications exist', () => {
    const registered = ok(registerPlayer(freshDb(), input(), ctx()));
    const playerId = registered.value;
    const db = registered.db;
    addPlayer(db, 'opponent');
    addMatch(db, { id: 'm1', sideA: [playerId], sideB: ['opponent'], eligible: true });
    addMatchApplication(db, 'm1', playerId);
    expect(validateClubDatabase(db)).toEqual([]);

    const blocked = reassessPlayerRating(db, { playerId, rating: 3.1, note: '' }, ctx());
    expect(blocked.ok).toBe(false);
    if (blocked.ok) return;
    expect(blocked.issues[0].message).toMatch(/blocked until rating replay/);
  });

  it('reverses only the current safe baseline and preserves history', () => {
    const registered = ok(registerPlayer(freshDb(), input(), ctx()));
    const playerId = registered.value;
    const reassessed = ok(reassessPlayerRating(registered.db, { playerId, rating: 3.1, note: '' }, ctx()));
    const current = reassessed.db.ratingApplications[1];

    const reversed = ok(
      reverseInitialAssessment(reassessed.db, { applicationId: current.id, reason: 'Entered by mistake' }, ctx()),
    );
    expect(reversed.db.players[0].rating).toBe(2.5);
    const reversal = reversed.db.ratingApplications.at(-1)!;
    expect(reversal).toMatchObject({
      kind: 'reversal',
      matchId: null,
      reversalReference: current.id,
      ratingBefore: 3.1,
      ratingAfter: 2.5,
    });
    expect(reversal.delta).toBeCloseTo(-0.6, 10);
    // Append-only: both original assessments remain.
    expect(reversed.db.ratingApplications.filter((a) => a.kind === 'initial-assessment')).toHaveLength(2);
    expect(validateClubDatabase(reversed.db)).toEqual([]);
  });

  it('blocks reversing the only baseline, a non-current baseline, an already-reversed baseline, or one with match history', () => {
    const single = ok(registerPlayer(freshDb(), input(), ctx()));
    expect(
      reverseInitialAssessment(single.db, { applicationId: single.db.ratingApplications[0].id, reason: '' }, ctx()).ok,
    ).toBe(false);

    const reassessed = ok(reassessPlayerRating(single.db, { playerId: single.value, rating: 3.1, note: '' }, ctx()));
    const older = reassessed.db.ratingApplications[0].id;
    expect(reverseInitialAssessment(reassessed.db, { applicationId: older, reason: '' }, ctx()).ok).toBe(false);

    const current = reassessed.db.ratingApplications[1].id;
    const reversed = ok(reverseInitialAssessment(reassessed.db, { applicationId: current, reason: '' }, ctx()));
    expect(reverseInitialAssessment(reversed.db, { applicationId: current, reason: '' }, ctx()).ok).toBe(false);

    const withMatch = ok(reassessPlayerRating(reversed.db, { playerId: single.value, rating: 3.1, note: '' }, ctx()));
    const db = withMatch.db;
    addPlayer(db, 'opponent');
    addMatch(db, { id: 'm1', sideA: [single.value], sideB: ['opponent'], eligible: true });
    addMatchApplication(db, 'm1', single.value);
    const latestBaseline = db.ratingApplications.filter((a) => a.kind === 'initial-assessment').at(-1)!;
    expect(reverseInitialAssessment(db, { applicationId: latestBaseline.id, reason: '' }, ctx()).ok).toBe(false);
  });

  it('rejects duplicate player identities (same stable ID)', () => {
    const db = freshDb();
    addPlayer(db, 'duplicate');
    addPlayer(db, 'duplicate');
    expect(validateClubDatabase(db).some((issue) => /duplicate id/.test(issue.message))).toBe(true);
  });

  it('round-trips players and baseline assessments through backup and restore', () => {
    const registered = ok(registerPlayer(freshDb(), input({ initialRating: 3.1 }), ctx()));
    const backup = createClubBackup(registered.db, '2026-12-16T12:00:00.000Z');
    const check = validateClubBackup(JSON.stringify(backup));
    expect(check.ok).toBe(true);
    if (!check.ok) return;

    const target = createMemoryLocalStorage();
    const applied = applyClubBackup(check.backup, target);
    expect(applied.ok).toBe(true);
    expect(applied.db!.players).toHaveLength(1);
    expect(applied.db!.players[0].rating).toBe(3.1);
    expect(applied.db!.ratingApplications).toHaveLength(1);
    expect(applied.db!.ratingApplications[0]).toMatchObject({
      kind: 'initial-assessment',
      matchId: null,
      delta: 0,
      ratingAfter: 3.1,
    });
  });

  it('stores and validates the optional avatar URL', () => {
    const created = ok(
      registerPlayer(freshDb(), input({ avatarUrl: 'https://example.com/me.png' }), ctx()),
    );
    expect(created.db.players[0].avatarUrl).toBe('https://example.com/me.png');
    expect(registerPlayer(freshDb(), input({ avatarUrl: 'javascript:alert(1)' }), ctx()).ok).toBe(false);
    const updated = ok(
      updatePlayer(
        created.db,
        { playerId: created.value, fullName: created.db.players[0].fullName, divisionId: created.db.players[0].divisionId, phone: '', email: '', notes: '', avatarUrl: '' },
        ctx(),
      ),
    );
    expect(updated.db.players[0].avatarUrl).toBe('');
  });
});
