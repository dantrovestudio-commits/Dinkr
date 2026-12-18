import type { ActivityLog, ClubDatabase, ID } from "../types";
import { validateClubDatabase } from "../validation";
import {
  commandFailed,
  commandSucceeded,
  type CommandContext,
  type CommandResult,
} from "./result";

/**
 * Shared command transaction helpers. A command builds its next database
 * immutably, appends its audit entries to that same database, validates the
 * complete result, and only then returns it for persistence.
 */

export function auditEntry(
  ctx: CommandContext,
  action: string,
  entityType: ActivityLog["entityType"],
  entityId: ID | null,
  summary: string,
  beforeRef: string | null = null,
  afterRef: string | null = null,
): ActivityLog {
  return {
    id: ctx.createId(),
    timestamp: ctx.now,
    action,
    entityType,
    entityId,
    summary,
    beforeRef,
    afterRef,
  };
}

export function commitDatabase<T>(
  next: ClubDatabase,
  value: T,
  activity: ActivityLog[],
): CommandResult<T> {
  // Audit entries are part of the same document transaction, never a side effect.
  const withAudit: ClubDatabase =
    activity.length > 0 ? { ...next, activityLog: [...next.activityLog, ...activity] } : next;
  const issues = validateClubDatabase(withAudit);
  if (issues.length > 0) return commandFailed(issues);
  return commandSucceeded(withAudit, value, activity);
}

export function unchangedDatabase<T>(db: ClubDatabase, value: T): CommandResult<T> {
  return commandSucceeded(db, value);
}
