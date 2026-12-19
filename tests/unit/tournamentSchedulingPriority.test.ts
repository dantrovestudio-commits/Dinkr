import { describe, expect, it } from 'vitest';
import { tournamentSchedulingSuggestions } from '../../src/domain/tournaments/scheduling';
import type {
  Match,
  TournamentEntry,
  TournamentMatchReference,
  TournamentStage,
} from '../../src/domain/types';

const NOW = '2026-12-18T10:00:00.000Z';
const CREATED = '2026-12-18T08:00:00.000Z';

function side(players: string[]) {
  return { label: players.join(' & '), players: players.map((playerId) => ({ playerId, name: playerId })) };
}

function match(id: string, a: string[], b: string[], overrides: Partial<Match> = {}): Match {
  return {
    id,
    category: 'tournament',
    sessionId: null,
    eventId: null,
    tournamentId: 't1',
    format: 'doubles',
    sides: { A: side(a), B: side(b) },
    scoring: { mode: 'side-out', targetScore: 11, winByTwo: true, bestOf: 3 },
    ratingParameters: {} as Match['ratingParameters'],
    games: [],
    winner: null,
    courtId: null,
    scheduledOrder: null,
    scheduledStartAt: null,
    status: 'scheduled',
    resultKind: 'played',
    administrativeReason: null,
    administrativeActor: null,
    ratingEligibility: {} as Match['ratingEligibility'],
    resultVersion: 0,
    locked: false,
    assignmentOrigin: 'generated',
    overrideReason: null,
    reviewRequired: false,
    reviewReason: null,
    createdAt: CREATED,
    startedAt: null,
    completedAt: null,
    updatedAt: CREATED,
    notes: '',
    voidReason: null,
    voidedAt: null,
    hostLabel: null,
    ...overrides,
  };
}

function entry(id: string, playerIds: string[], checkedInAt: string | null): TournamentEntry {
  return {
    id,
    tournamentId: 't1',
    name: id,
    playerIds,
    seed: null,
    poolId: null,
    status: 'active',
    checkedInAt,
    replacementAudit: [],
    createdAt: CREATED,
    updatedAt: CREATED,
  };
}

function reference(
  id: string,
  matchId: string | null,
  stage: TournamentStage,
  round: number,
  slots: Partial<TournamentMatchReference> = {},
): TournamentMatchReference {
  return {
    id,
    tournamentId: 't1',
    matchId,
    stage,
    round,
    poolId: null,
    slotA: { type: 'empty' },
    slotB: { type: 'empty' },
    ...slots,
  };
}

function suggestions(input: {
  matches: Match[];
  references: TournamentMatchReference[];
  entries: TournamentEntry[];
}) {
  return tournamentSchedulingSuggestions({
    tournamentId: 't1',
    now: NOW,
    fallbackSince: CREATED,
    ...input,
  });
}

describe('SC-3 scheduling priority suggestions', () => {
  it('places championship-critical matches first, then orders by longest wait', () => {
    const ordered = suggestions({
      matches: [match('m-pool', ['p3', 'p4'], ['p5', 'p6']), match('m-final', ['p1', 'p2'], ['p3', 'p4'])],
      references: [
        reference('r1', 'm-pool', 'pool', 1),
        reference('r2', 'm-final', 'final', 1),
      ],
      entries: [
        entry('e1', ['p1', 'p2'], '2026-12-18T09:00:00.000Z'),
        entry('e2', ['p3', 'p4'], '2026-12-18T08:30:00.000Z'),
        entry('e3', ['p5', 'p6'], '2026-12-18T09:30:00.000Z'),
      ],
    });
    expect(ordered.map((item) => item.matchId)).toEqual(['m-final', 'm-pool']);
    expect(ordered[0].critical).toBe(true);
  });

  it('orders non-critical matches by longest current wait', () => {
    const ordered = suggestions({
      matches: [match('m-short', ['p3', 'p4'], ['p5', 'p6']), match('m-long', ['p1', 'p2'], ['p3', 'p4'])],
      references: [reference('r1', 'm-short', 'winners', 1), reference('r2', 'm-long', 'winners', 1)],
      entries: [
        entry('e1', ['p1', 'p2'], '2026-12-18T08:00:00.000Z'),
        entry('e2', ['p3', 'p4'], '2026-12-18T08:30:00.000Z'),
        entry('e3', ['p5', 'p6'], '2026-12-18T09:30:00.000Z'),
      ],
    });
    expect(ordered.map((item) => item.matchId)).toEqual(['m-long', 'm-short']);
  });

  it('prefers a stage-unlocking match when waits are equal', () => {
    const ordered = suggestions({
      matches: [match('m-plain', ['p1', 'p2'], ['p3', 'p4']), match('m-unlock', ['p1', 'p2'], ['p5', 'p6'])],
      references: [
        reference('r1', 'm-plain', 'winners', 1),
        reference('r2', 'm-unlock', 'winners', 1),
        // The next-round node is still pending on m-unlock's winner.
        reference('r3', null, 'winners', 2, { slotA: { type: 'winner-of', matchId: 'm-unlock' } }),
      ],
      entries: [
        entry('e1', ['p1', 'p2'], '2026-12-18T09:00:00.000Z'),
        entry('e2', ['p3', 'p4'], '2026-12-18T09:00:00.000Z'),
        entry('e3', ['p5', 'p6'], '2026-12-18T09:00:00.000Z'),
      ],
    });
    expect(ordered.map((item) => item.matchId)).toEqual(['m-unlock', 'm-plain']);
    expect(ordered[0].unlocksStage).toBe(true);
  });

  it('uses stable match ID only for a fully equal presentation tie', () => {
    const ordered = suggestions({
      matches: [match('m-b', ['p1', 'p2'], ['p3', 'p4']), match('m-a', ['p1', 'p2'], ['p3', 'p4'])],
      references: [reference('r1', 'm-b', 'winners', 1), reference('r2', 'm-a', 'winners', 1)],
      entries: [
        entry('e1', ['p1', 'p2'], '2026-12-18T09:00:00.000Z'),
        entry('e2', ['p3', 'p4'], '2026-12-18T09:00:00.000Z'),
      ],
    });
    expect(ordered.map((item) => item.matchId)).toEqual(['m-a', 'm-b']);
  });

  it('resets a player wait at their last completed match', () => {
    const ordered = suggestions({
      matches: [
        match('m-fresh', ['p1', 'p2'], ['p3', 'p4']),
        match('m-waiting', ['p5', 'p6'], ['p7', 'p8']),
        match('m-done', ['p1', 'p2'], ['p9', 'p10'], {
          status: 'completed',
          winner: 'A',
          completedAt: '2026-12-18T09:45:00.000Z',
        }),
      ],
      references: [reference('r1', 'm-fresh', 'winners', 1), reference('r2', 'm-waiting', 'winners', 1)],
      entries: [
        entry('e1', ['p1', 'p2'], '2026-12-18T08:00:00.000Z'),
        entry('e2', ['p3', 'p4'], '2026-12-18T09:45:00.000Z'),
        entry('e3', ['p5', 'p6'], '2026-12-18T08:00:00.000Z'),
        entry('e4', ['p7', 'p8'], '2026-12-18T08:00:00.000Z'),
      ],
    });
    // p1/p2 just finished at 09:45, so m-fresh's wait is 15m vs m-waiting's 2h.
    expect(ordered.map((item) => item.matchId)).toEqual(['m-waiting', 'm-fresh']);
  });
});
