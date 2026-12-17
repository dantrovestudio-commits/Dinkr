import type { ClubDatabase } from "../domain/types";
import type { CommandResult } from "../domain/commands/result";
import {
  executeClubCommand,
  type ExecuteOutcome,
  type PersistClubDatabase,
} from "./executeCommand";

export interface CommandSnapshot {
  db: ClubDatabase;
  baselineRaw: string | null;
}

/**
 * Authoritative command state shared by every callback.
 *
 * The database and the expected-raw baseline are always replaced together, so a
 * stale render closure can never pair an old database with a newer baseline.
 * Callbacks must capture this stable object, not a render snapshot.
 *
 * `snapshot` is null while the club database is unavailable (corruption,
 * unsupported schema, blocked storage); restore/recovery call `reset` once a
 * valid database exists.
 */
export class CommandState {
  private snapshot: CommandSnapshot | null;

  constructor(initial: CommandSnapshot | null) {
    this.snapshot = initial;
  }

  current(): CommandSnapshot | null {
    return this.snapshot;
  }

  run<T>(
    command: (db: ClubDatabase) => CommandResult<T>,
    persist: PersistClubDatabase,
  ): ExecuteOutcome<T> {
    if (!this.snapshot) {
      return { status: "invalid", issues: [{ path: "", message: "The club database isn't available." }] };
    }
    const { outcome, next } = executeClubCommand(this.snapshot, command, persist);
    // Only a verified persistence advances the authoritative pair.
    if (next) this.snapshot = next;
    return outcome;
  }

  /** Restore and recovery replace the database and baseline together. */
  reset(snapshot: CommandSnapshot): void {
    this.snapshot = snapshot;
  }
}
