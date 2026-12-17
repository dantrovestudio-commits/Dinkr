import type { ExecuteOutcome } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";

/** Maps a command outcome to issues the match dialogs can display inline. */
export function issuesFrom(outcome: ExecuteOutcome<unknown>): CommandIssue[] {
  if (outcome.status === "invalid") return outcome.issues;
  if (outcome.status === "save-failed") return [{ path: "", message: outcome.error }];
  return [];
}
