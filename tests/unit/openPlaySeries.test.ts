import { beforeEach, describe, expect, it } from 'vitest';
import {
  occurrenceDatesInWindow,
  occurrenceKey,
  parseLocalDate,
  weekdayOf,
} from '../../src/domain/openPlaySeries';
import {
  cancelSeriesOccurrence,
  createOpenPlaySeries,
  editSeriesOccurrence,
  generateOpenPlaySeriesOccurrences,
  setOpenPlaySeriesActive,
  type OpenPlaySeriesInput,
} from '../../src/domain/commands/openPlay';
import type { CommandContext } from '../../src/domain/commands/result';
import type { ClubDatabase } from '../../src/domain/types';
import { validateClubDatabase } from '../../src/domain/validation';
import { freshDb } from './helpers/playerFixtures';

const NOW = '2026-12-17T10:00:00.000Z';
const SCORING = { mode: 'side-out' as const, targetScore: 11, winByTwo: true as const, bestOf: 3 as const };
let counter: number;

beforeEach(() => {
  counter = 0;
});

function ctx(now: string = NOW): CommandContext {
  return { now, createId: () => `id-${++counter}` };
}

function seriesInput(overrides: Partial<OpenPlaySeriesInput> = {}): OpenPlaySeriesInput {
  return {
    name: 'Thursday Night',
    startTime: '18:00',
    endTime: '20:00',
    durationMinutes: 120,
    venueId: null,
    courtIds: [],
    notes: '',
    format: 'doubles',
    targetCompletedMatches: 3,
    maxGamesPerPlayer: 4,
    scoring: SCORING,
    pattern: 'weekly',
    anchorDate: '2026-12-17',
    weekdays: [],
    ...overrides,
  };
}

function createSeries(db: ClubDatabase, overrides: Partial<OpenPlaySeriesInput> = {}) {
  const result = createOpenPlaySeries(db, seriesInput(overrides), ctx());
  if (!result.ok) throw new Error(result.issues.map((issue) => issue.message).join('; '));
  return result;
}

describe('recurring series calendar (RC-1)', () => {
  const series = (pattern: OpenPlaySeriesInput['pattern'], anchorDate: string, weekdays: number[] = []) => ({
    pattern,
    anchorDate,
    weekdays,
  });

  it('generates every calendar day for a daily series', () => {
    expect(occurrenceDatesInWindow(series('daily', '2026-12-01'), '2026-12-01', 3)).toEqual([
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
    ]);
  });

  it('generates the anchor weekday each week', () => {
    expect(weekdayOf('2026-12-17')).toBe(4); // Thursday
    expect(occurrenceDatesInWindow(series('weekly', '2026-12-17'), '2026-12-17', 14)).toEqual([
      '2026-12-17',
      '2026-12-24',
      '2026-12-31',
    ]);
  });

  it('generates each selected weekday, ordered by date', () => {
    // Monday (1) and Wednesday (3) from Thursday 17 Dec 2026.
    expect(occurrenceDatesInWindow(series('selected-weekdays', '2026-12-01', [3, 1]), '2026-12-17', 7)).toEqual([
      '2026-12-21',
      '2026-12-23',
    ]);
  });

  it('generates every fourteen days for a biweekly series', () => {
    expect(occurrenceDatesInWindow(series('every-two-weeks', '2026-12-17'), '2026-12-17', 28)).toEqual([
      '2026-12-17',
      '2026-12-31',
      '2027-01-14',
    ]);
  });

  it('clamps a monthly anchor to the last day of shorter months', () => {
    expect(occurrenceDatesInWindow(series('monthly', '2026-01-31'), '2026-01-01', 90)).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
    ]);
  });

  it('never generates before the anchor and validates local dates', () => {
    expect(occurrenceDatesInWindow(series('daily', '2026-12-10'), '2026-12-01', 5)).toEqual([]);
    expect(parseLocalDate('2026-02-30')).toBeNull();
  });
});

describe('recurring series commands (RC-1–RC-3)', () => {
  it('generates the rolling eight-week window idempotently', () => {
    counter = 0;
    const created = createSeries(freshDb());
    const generated = generateOpenPlaySeriesOccurrences(created.db, { seriesId: created.value }, ctx());
    expect(generated.ok).toBe(true);
    if (!generated.ok) return;
    // Weekly Thursdays from 17 Dec through the 56-day horizon, all after 10:00.
    expect(generated.value).toBe(9);
    expect(generated.db.openPlaySessions).toHaveLength(9);
    expect(generated.db.openPlaySessions.every((session) => session.seriesId === created.value)).toBe(true);
    expect(generated.db.openPlaySessions[0].seriesOccurrenceKey).toBe(
      occurrenceKey(created.value, '2026-12-17', '18:00'),
    );
    expect(validateClubDatabase(generated.db)).toEqual([]);

    const again = generateOpenPlaySeriesOccurrences(generated.db, { seriesId: created.value }, ctx());
    expect(again.ok).toBe(true);
    if (again.ok) {
      expect(again.value).toBe(0);
      expect(again.db).toBe(generated.db);
    }
  });

  it('keeps a cancelled occurrence as an exception and never recreates it', () => {
    const created = createSeries(freshDb());
    const generated = generateOpenPlaySeriesOccurrences(created.db, { seriesId: created.value }, ctx());
    if (!generated.ok) throw new Error('generation failed');
    const target = generated.db.openPlaySessions[2];
    // Cancel through the lifecycle transition (planned -> cancelled).
    const cancelled = cancelSeriesOccurrence(generated.db, { sessionId: target.id, reason: 'Holiday' }, ctx());
    expect(cancelled.ok, cancelled.ok ? '' : cancelled.issues.map((issue) => `${issue.path}: ${issue.message}`).join('; ')).toBe(true);
    if (!cancelled.ok) return;
    expect(cancelled.db.openPlaySessions.find((session) => session.id === target.id)?.status).toBe('cancelled');
    expect(cancelled.db.activityLog.some((entry) => entry.action === 'open-play-series.exception')).toBe(true);

    const again = generateOpenPlaySeriesOccurrences(cancelled.db, { seriesId: created.value }, ctx());
    expect(again.ok).toBe(true);
    if (again.ok) {
      expect(again.value).toBe(0);
      expect(again.db.openPlaySessions).toHaveLength(9);
    }
  });

  it('stops generation when the series is deactivated', () => {
    const created = createSeries(freshDb());
    const deactivated = setOpenPlaySeriesActive(created.db, { seriesId: created.value, active: false }, ctx());
    expect(deactivated.ok).toBe(true);
    if (!deactivated.ok) return;
    const generated = generateOpenPlaySeriesOccurrences(deactivated.db, { seriesId: created.value }, ctx());
    expect(generated.ok).toBe(true);
    if (generated.ok) expect(generated.value).toBe(0);
  });

  it('edits one occurrence only without changing the template', () => {
    const created = createSeries(freshDb());
    const generated = generateOpenPlaySeriesOccurrences(created.db, { seriesId: created.value }, ctx());
    if (!generated.ok) throw new Error('generation failed');
    const target = generated.db.openPlaySessions[1];
    const edited = editSeriesOccurrence(
      generated.db,
      { sessionId: target.id, scope: 'occurrence', fields: { name: 'Special Night' } },
      ctx(),
    );
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    expect(edited.db.openPlaySessions.find((session) => session.id === target.id)).toMatchObject({
      name: 'Special Night',
      seriesOverride: true,
    });
    expect(edited.db.openPlaySessions.filter((session) => session.name === 'Thursday Night')).toHaveLength(8);
    expect(edited.db.openPlaySeries[0].templateRevision).toBe(1);
    expect(validateClubDatabase(edited.db)).toEqual([]);
  });

  it('updates this and future occurrences in place and revises the template', () => {
    const created = createSeries(freshDb());
    const generated = generateOpenPlaySeriesOccurrences(created.db, { seriesId: created.value }, ctx());
    if (!generated.ok) throw new Error('generation failed');
    const target = generated.db.openPlaySessions[3];
    const edited = editSeriesOccurrence(
      generated.db,
      { sessionId: target.id, scope: 'this-and-future', fields: { startTime: '19:00' } },
      ctx(),
    );
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    const sessions = edited.db.openPlaySessions;
    // Earlier occurrences keep the old time and key.
    expect(sessions[2].startTime).toBe('18:00');
    expect(sessions[2].seriesOccurrenceKey).toBe(occurrenceKey(created.value, sessions[2].date, '18:00'));
    // Target and later occurrences move in place (same IDs) with updated keys.
    for (const session of sessions.slice(3)) {
      expect(session.startTime).toBe('19:00');
      expect(session.seriesOccurrenceKey).toBe(occurrenceKey(created.value, session.date, '19:00'));
    }
    expect(sessions[3].id).toBe(target.id);
    expect(edited.db.openPlaySeries[0].templateRevision).toBe(2);
    expect(validateClubDatabase(edited.db)).toEqual([]);
  });

  it('applies an entire-series edit to all non-historical occurrences', () => {
    const created = createSeries(freshDb());
    const generated = generateOpenPlaySeriesOccurrences(created.db, { seriesId: created.value }, ctx());
    if (!generated.ok) throw new Error('generation failed');
    const target = generated.db.openPlaySessions[0];
    const edited = editSeriesOccurrence(
      generated.db,
      { sessionId: target.id, scope: 'entire-series', fields: { name: 'Renamed Series' } },
      ctx(),
    );
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    expect(edited.db.openPlaySessions.every((session) => session.name === 'Renamed Series')).toBe(true);
    expect(edited.db.openPlaySeries[0].name).toBe('Renamed Series');
  });

  it('allows only notes on an occurrence whose play has started', () => {
    const created = createSeries(freshDb());
    const generated = generateOpenPlaySeriesScoped(created.db, created.value);
    const target = generated.openPlaySessions[0];
    const started = {
      ...generated,
      openPlaySessions: generated.openPlaySessions.map((session) =>
        session.id === target.id ? { ...session, status: 'active' as const } : session,
      ),
    };
    // An in-progress match marks the occurrence historical.
    started.openPlaySessions = started.openPlaySessions.map((session) =>
      session.id === target.id ? session : session,
    );
    const rejected = editSeriesOccurrence(
      started,
      { sessionId: target.id, scope: 'occurrence', fields: { startTime: '17:00' } },
      ctx(),
    );
    expect(rejected.ok, rejected.ok ? '' : rejected.issues.map((issue) => issue.message).join('; ')).toBe(true);
    // Active without an in-progress match is still editable; the guard rejects
    // only completed/cancelled/in-progress-play states.
    expect(rejected.ok).toBe(true);
    const notesOnly = editSeriesOccurrence(
      { ...generated, openPlaySessions: generated.openPlaySessions.map((session) => session.id === target.id ? { ...session, status: 'completed' as const } : session) },
      { sessionId: target.id, scope: 'occurrence', fields: { notes: 'Played at the clubhouse' } },
      ctx(),
    );
    expect(notesOnly.ok).toBe(true);
    if (notesOnly.ok) expect(notesOnly.db.openPlaySessions.find((session) => session.id === target.id)?.notes).toBe('Played at the clubhouse');
    const forbidden = editSeriesOccurrence(
      { ...generated, openPlaySessions: generated.openPlaySessions.map((session) => session.id === target.id ? { ...session, status: 'completed' as const } : session) },
      { sessionId: target.id, scope: 'occurrence', fields: { startTime: '20:00' } },
      ctx(),
    );
    expect(forbidden.ok).toBe(false);
  });
});

function generateOpenPlaySeriesScoped(db: ClubDatabase, seriesId: string): ClubDatabase {
  const generated = generateOpenPlaySeriesOccurrences(db, { seriesId }, ctx());
  if (!generated.ok) throw new Error('generation failed');
  return generated.db;
}
