import type { ClubDatabase, ID } from "./types";

/**
 * Pause is operational state, not a session status: PRD §6.5 keeps the four
 * documented statuses (Planned, Active, Completed, Cancelled) and separately
 * requires pause/resume. Without a schema change, the append-only audit trail
 * is the durable source: the latest pause/resume entry for a session wins.
 * This survives reload and backup/restore and is rebuildable from the document.
 */

export const SESSION_PAUSE_ACTION = "session.pause";
export const SESSION_RESUME_ACTION = "session.resume";

export function isSessionPaused(db: ClubDatabase, sessionId: ID): boolean {
  const session = db.openPlaySessions.find((candidate) => candidate.id === sessionId);
  // Only an Active session can be paused. Planned, completed and cancelled
  // sessions are never reported as paused, even if an old pause entry remains;
  // the audit history itself is left untouched.
  if (!session || session.status !== "active") return false;
  let latestIndex = -1;
  let latestAction: string | null = null;
  db.activityLog.forEach((entry, index) => {
    if (entry.entityType !== "open-play-session" || entry.entityId !== sessionId) return;
    if (entry.action !== SESSION_PAUSE_ACTION && entry.action !== SESSION_RESUME_ACTION) return;
    if (index > latestIndex) {
      latestIndex = index;
      latestAction = entry.action;
    }
  });
  return latestAction === SESSION_PAUSE_ACTION;
}

export function pausedSessionIds(db: ClubDatabase): Set<ID> {
  const ids = new Set<ID>();
  for (const session of db.openPlaySessions) {
    if (isSessionPaused(db, session.id)) ids.add(session.id);
  }
  return ids;
}
