import type { ActivityLog, ClubDatabase, ID, ISODateTime } from "../types";
import type { ValidationIssue } from "../validation";

/**
 * Minimal command vocabulary (PRD §15.2). A command is a pure function that
 * validates its input and the current state, builds the next complete database,
 * and returns it together with any audit entries. It never touches storage,
 * React, timers or globals.
 */

export type CommandIssue = ValidationIssue;

export type CommandResult<T = undefined> =
  | { ok: true; db: ClubDatabase; value: T; activity: ActivityLog[] }
  | { ok: false; issues: CommandIssue[] };

export interface CommandContext {
  /** Timestamp for records and audit entries. */
  now: ISODateTime;
  /** Stable opaque ID generator (domain `createId` in the app, deterministic in tests). */
  createId: () => ID;
}

export function commandSucceeded<T>(
  db: ClubDatabase,
  value: T,
  activity: ActivityLog[] = [],
): CommandResult<T> {
  return { ok: true, db, value, activity };
}

export function commandFailed<T = never>(issues: CommandIssue[]): CommandResult<T> {
  return { ok: false, issues };
}

export function commandIssue(path: string, message: string): CommandIssue {
  return { path, message };
}
