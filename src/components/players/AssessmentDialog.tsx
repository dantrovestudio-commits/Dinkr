import { useState, type FormEvent } from "react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { reassessPlayerRating } from "../../domain/commands/players";
import { derivePlayerSummary } from "../../domain/projections/playerSummary";
import type { ClubDatabase } from "../../domain/types";
import Dialog from "../Dialog";
import { CommandIssues } from "./playerUi";
import { issuesFor } from "./playerOutcome";

/**
 * Host reassessment of a player's rating baseline. It appends a baseline
 * assessment (no match, no opponent, no win/loss) and is blocked once any
 * match-based rating history exists.
 */
export default function AssessmentDialog({
  playerId,
  db,
  runCommand,
  onClose,
}: {
  playerId: string;
  db: ClubDatabase;
  runCommand: RunCommand;
  onClose: () => void;
}) {
  const summary = derivePlayerSummary(db, playerId);
  const [rating, setRating] = useState(() =>
    (summary?.currentBaseline?.ratingAfter ?? db.settings.defaultStartingRating).toFixed(2),
  );
  const [note, setNote] = useState("");
  const [issues, setIssues] = useState<CommandIssue[]>([]);

  if (!summary) return null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const outcome = runCommand((current) =>
      reassessPlayerRating(current, { playerId, rating: Number(rating), note }, createCommandContext()),
    );
    if (outcome.status === "saved" || outcome.status === "unchanged") {
      onClose();
      return;
    }
    setIssues(issuesFor(outcome));
  };

  return (
    <Dialog open onClose={onClose} eyebrow="Rating assessment" title={`Assess ${summary.player.fullName}`}>
      {!summary.canReassess ? (
        <>
          <p className="dialog-text">{summary.reassessBlockedReason}</p>
          <div className="dialog-actions">
            <span className="dialog-spacer" />
            <button type="button" className="btn btn-primary" onClick={onClose}>
              Close
            </button>
          </div>
        </>
      ) : (
        <form onSubmit={submit} noValidate>
          <div className="field">
            <label htmlFor="assessment-rating">Assessed rating</label>
            <input
              id="assessment-rating"
              type="number"
              step="0.01"
              min={db.settings.minimumRating}
              max={db.settings.ratingParameters.maximumRating ?? undefined}
              value={rating}
              onChange={(event) => setRating(event.target.value)}
              autoFocus
            />
          </div>
          <div className="field">
            <label htmlFor="assessment-note">Assessment note (optional)</label>
            <input
              id="assessment-note"
              type="text"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Why is this baseline being set?"
            />
          </div>
          <div className="rule-note">
            <b>Baseline, not a match.</b> This records a host assessment with a zero delta: no opponent, win, loss,
            statistics or match-derived rating change. Previous assessments are kept, and the minimum permitted rating
            is {db.settings.minimumRating.toFixed(2)}.
          </div>
          <CommandIssues issues={issues} />
          <div className="dialog-actions">
            <span className="dialog-spacer" />
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">
              Save assessment
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
