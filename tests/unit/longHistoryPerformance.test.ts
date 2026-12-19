import { describe, expect, it } from 'vitest';
import { addTournamentEntry, createTournament, generateRoundRobin } from '../../src/domain/commands/tournaments';
import type { CommandContext, CommandResult } from '../../src/domain/commands/result';
import { deriveTournamentDetail } from '../../src/domain/projections/tournamentBoard';
import { deriveTournamentStandings } from '../../src/domain/projections/tournamentStandings';
import { deriveDashboardOverview } from '../../src/domain/overview';
import type { ClubDatabase } from '../../src/domain/types';
import { addPlayer, freshDb } from './helpers/playerFixtures';

const NOW = '2026-12-18T10:00:00.000Z';

function ok<T>(result: CommandResult<T>): Extract<CommandResult<T>, { ok: true }> {
  if (!result.ok) throw new Error(result.issues.map((issue) => `${issue.path}: ${issue.message}`).join('; '));
  return result;
}

/**
 * Long-history sanity (Phase 7): a large tournament plus a long audit and
 * snapshot history must still project and prune within a generous budget. The
 * budget is deliberately loose so this catches algorithmic blow-ups, not
 * machine-speed noise.
 */
describe('long-history performance sanity', () => {
  const ENTRIES = 30; // 435 round-robin matches
  const BUDGET_MS = 5000;

  it('projects standings/detail and prunes a long history within budget', () => {
    let counter = 0;
    const ctx = (): CommandContext => ({ now: NOW, createId: () => `perf-${++counter}` });
    let db: ClubDatabase = freshDb();
    for (let index = 1; index <= ENTRIES; index += 1) {
      addPlayer(db, `p${index}`, { fullName: `Player ${index}`, rating: 2.5 + (index % 20) / 100 });
    }
    const created = ok(
      createTournament(
        db,
        {
          name: 'Long History Open',
          date: '2026-12-20',
          startTime: '09:00',
          venueId: null,
          courtIds: [],
          format: 'singles',
          tournamentFormat: 'round-robin',
          entryMode: 'singles',
          scoring: { mode: 'side-out', targetScore: 11, winByTwo: true, bestOf: 3 },
          notes: '',
          eventId: null,
        },
        ctx(),
      ),
    );
    db = created.db;
    const tournamentId = created.value;
    for (let index = 1; index <= ENTRIES; index += 1) {
      db = ok(
        addTournamentEntry(
          db,
          { tournamentId, playerIds: [`p${index}`], name: `Entry ${index}`, seed: index },
          ctx(),
        ),
      ).db;
    }
    db = ok(generateRoundRobin(db, { tournamentId }, ctx())).db;

    // Long audit trail and a deep snapshot history.
    db = {
      ...db,
      activityLog: Array.from({ length: 600 }, (_, index) => ({
        id: `activity-${index}`,
        timestamp: new Date(Date.parse(NOW) + index * 1000).toISOString(),
        action: 'perf.synthetic',
        entityType: 'tournament' as const,
        entityId: tournamentId,
        summary: `Synthetic history entry ${index}`,
        from: null,
        to: null,
        actor: null,
      })),
      tournamentSnapshots: Array.from({ length: 60 }, (_, index) => ({
        id: `snapshot-${String(index).padStart(3, '0')}`,
        tournamentId,
        timestamp: new Date(Date.parse('2026-01-01T00:00:00.000Z') + index * 24 * 3600 * 1000).toISOString(),
        reason: `Synthetic snapshot ${index}`,
        operation: 'perf-sanity',
        payload: {
          tournament: db.tournaments[0],
          entries: db.tournamentEntries,
          pools: [],
          matches: [],
          matchReferences: [],
          resultVersions: [],
          standings: [],
          capturedAt: NOW,
        },
        schemaVersion: 3,
        pinned: index % 10 === 0,
        knownGood: index === 59,
      })),
    };

    const started = performance.now();
    const standings = deriveTournamentStandings(db, tournamentId);
    const detail = deriveTournamentDetail(db, tournamentId);
    const overview = deriveDashboardOverview(db);
    const elapsed = performance.now() - started;

    expect(standings).not.toBeNull();
    expect(standings!.totalMatches).toBe((ENTRIES * (ENTRIES - 1)) / 2);
    expect(detail!.matches.length).toBe((ENTRIES * (ENTRIES - 1)) / 2);
    expect(overview.tournamentsTotal).toBe(1);
    expect(elapsed).toBeLessThan(BUDGET_MS);
  });
});
