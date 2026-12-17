import type { CommandResult } from "../domain/commands/result";
import type { ClubDatabase } from "../domain/types";
import { validateClubDatabase, type ValidationIssue } from "../domain/validation";
import type { SaveClubResult } from "../storage/clubDb";

/**
 * The single command runner used by the UI (PRD §15.2):
 *
 *   run command (validate inputs + state, build next database, audit)
 *   → validate the complete next database
 *   → persist with an expected-raw concurrency check (verified write)
 *   → publish the new in-memory state only after persistence succeeds
 *
 * A failed step never publishes state and never reports success.
 */

export type ExecuteOutcome<T> =
  | { status: "saved"; value: T }
  | { status: "unchanged"; value: T }
  | { status: "invalid"; issues: ValidationIssue[] }
  | { status: "save-failed"; error: string; code?: string };

export type PersistClubDatabase = (db: ClubDatabase, expectedRaw: string | null) => SaveClubResult;

/** UI-facing command dispatcher provided by the app's single command runner. */
export type RunCommand = <T>(
  command: (db: ClubDatabase) => CommandResult<T>,
) => ExecuteOutcome<T>;

export interface ExecuteResult<T> {
  outcome: ExecuteOutcome<T>;
  /** Present only when the database was persisted successfully. */
  next?: { db: ClubDatabase; baselineRaw: string };
}

export function executeClubCommand<T>(
  current: { db: ClubDatabase; baselineRaw: string | null },
  command: (db: ClubDatabase) => CommandResult<T>,
  persist: PersistClubDatabase,
): ExecuteResult<T> {
  const result = command(current.db);
  if (!result.ok) {
    return { outcome: { status: "invalid", issues: result.issues } };
  }
  // Commands return the same reference for a genuine no-op: nothing to save.
  if (result.db === current.db) {
    return { outcome: { status: "unchanged", value: result.value } };
  }
  const issues = validateClubDatabase(result.db);
  if (issues.length > 0) {
    return { outcome: { status: "invalid", issues } };
  }
  const persisted = persist(result.db, current.baselineRaw);
  if (!persisted.ok) {
    return {
      outcome: { status: "save-failed", error: persisted.error, code: persisted.code },
    };
  }
  return {
    outcome: { status: "saved", value: result.value },
    next: { db: result.db, baselineRaw: JSON.stringify(result.db) },
  };
}
