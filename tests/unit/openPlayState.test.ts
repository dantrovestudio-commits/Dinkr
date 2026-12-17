import { describe, expect, it } from 'vitest';
import {
  SESSION_PAUSE_ACTION,
  SESSION_RESUME_ACTION,
  isSessionPaused,
  pausedSessionIds,
} from '../../src/domain/openPlayState';
import type { ActivityLog, ClubDatabase, OpenPlaySession, OpenPlaySessionStatus } from '../../src/domain/types';
import { freshDb } from './helpers/playerFixtures';

const NOW = '2026-12-17T10:00:00.000Z';

function addSession(db: ClubDatabase, id: string, status: OpenPlaySessionStatus): OpenPlaySession {
  const session: OpenPlaySession = {
    id,
    name: `Session ${id}`,
    date: '2026-12-17',
    startTime: '18:00',
    endTime: null,
    venueId: null,
    courtIds: [],
    notes: '',
    format: 'doubles',
    maxGamesPerPlayer: null,
    scoringSnapshot: { mode: 'side-out', targetScore: 11, winByTwo: true, bestOf: 3 },
    status,
    createdAt: NOW,
    updatedAt: NOW,
  };
  db.openPlaySessions.push(session);
  return session;
}

function addEvent(
  db: ClubDatabase,
  sessionId: string,
  action: string,
  timestamp: string = NOW,
): ActivityLog {
  const entry: ActivityLog = {
    id: `${action}-${sessionId}-${db.activityLog.length}`,
    timestamp,
    action,
    entityType: 'open-play-session',
    entityId: sessionId,
    summary: action,
    beforeRef: null,
    afterRef: null,
  };
  db.activityLog.push(entry);
  return entry;
}

describe('audit-derived session pause state (M5.1)', () => {
  it('reports an active session with a latest pause event as paused', () => {
    const db = freshDb();
    addSession(db, 's1', 'active');
    addEvent(db, 's1', SESSION_PAUSE_ACTION);
    expect(isSessionPaused(db, 's1')).toBe(true);
  });

  it('reports an active session with a latest resume event as not paused', () => {
    const db = freshDb();
    addSession(db, 's1', 'active');
    addEvent(db, 's1', SESSION_PAUSE_ACTION);
    addEvent(db, 's1', SESSION_RESUME_ACTION);
    expect(isSessionPaused(db, 's1')).toBe(false);
  });

  it('never reports a completed session as paused', () => {
    const db = freshDb();
    addSession(db, 's1', 'completed');
    addEvent(db, 's1', SESSION_PAUSE_ACTION);
    expect(isSessionPaused(db, 's1')).toBe(false);
    expect(pausedSessionIds(db).has('s1')).toBe(false);
  });

  it('never reports a cancelled session as paused', () => {
    const db = freshDb();
    addSession(db, 's1', 'cancelled');
    addEvent(db, 's1', SESSION_PAUSE_ACTION);
    expect(isSessionPaused(db, 's1')).toBe(false);
  });

  it('never reports a planned session as paused', () => {
    const db = freshDb();
    addSession(db, 's1', 'planned');
    addEvent(db, 's1', SESSION_PAUSE_ACTION);
    expect(isSessionPaused(db, 's1')).toBe(false);
  });

  it('ignores pause/resume events belonging to another session', () => {
    const db = freshDb();
    addSession(db, 's1', 'active');
    addSession(db, 's2', 'active');
    addEvent(db, 's2', SESSION_PAUSE_ACTION);
    expect(isSessionPaused(db, 's1')).toBe(false);
    expect(isSessionPaused(db, 's2')).toBe(true);

    addEvent(db, 's1', SESSION_PAUSE_ACTION);
    addEvent(db, 's1', SESSION_RESUME_ACTION);
    expect(isSessionPaused(db, 's1')).toBe(false);
    expect(isSessionPaused(db, 's2')).toBe(true);
  });

  it('keeps the latest-event behavior for active sessions', () => {
    const db = freshDb();
    addSession(db, 's1', 'active');
    addEvent(db, 's1', SESSION_PAUSE_ACTION);
    addEvent(db, 's1', SESSION_RESUME_ACTION);
    addEvent(db, 's1', SESSION_PAUSE_ACTION);
    expect(isSessionPaused(db, 's1')).toBe(true);

    addEvent(db, 's1', SESSION_RESUME_ACTION);
    expect(isSessionPaused(db, 's1')).toBe(false);
  });
});
