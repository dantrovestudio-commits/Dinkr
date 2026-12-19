import { useState } from "react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { reverseInitialAssessment } from "../../domain/commands/players";
import type { LedgerEntryView, PlayerLedgerSummary } from "../../domain/projections/ratingLedger";
import Dialog from "../Dialog";
import { Issues } from "../openPlay/openPlayUi";
import { KIND_LABEL, STATE_LABEL, formatTimestamp, signed } from "./ratingUi";

/**
 * Read-only audit detail for one ledger entry. The only available action is
 * reversing the current initial-assessment baseline when every existing safety
 * rule allows it; there is no replay or formula action.
 */
export default function RatingEntryDialog({
  entry,
  playerSummary,
  runCommand,
  onClose,
}: {
  entry: LedgerEntryView;
  playerSummary: PlayerLedgerSummary | null;
  runCommand: RunCommand;
  onClose: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState("Host reversed an initial assessment.");
  const [issues, setIssues] = useState<CommandIssue[]>([]);
  const application = entry.application;

  const canReverse =
    application.kind === "initial-assessment" &&
    entry.isCurrentBaseline &&
    playerSummary !== null &&
    !playerSummary.hasMatchApplications &&
    playerSummary.activeBaselineCount >= 2;

  const blockedReason =
    application.kind !== "initial-assessment"
      ? "Only an initial assessment baseline can be reversed here."
      : entry.isCurrentBaseline !== true
        ? "Only the current baseline can be reversed."
        : playerSummary?.hasMatchApplications
          ? "Reversal is blocked while match-based rating history exists; correct the affected match results instead."
          : (playerSummary?.activeBaselineCount ?? 0) < 2
            ? "The only remaining baseline cannot be reversed."
            : null;

  const reverse = () => {
    const outcome = runCommand((current) =>
      reverseInitialAssessment(
        current,
        { applicationId: application.id, reason },
        createCommandContext(),
      ),
    );
    if (outcome.status === "saved" || outcome.status === "unchanged") {
      onClose();
      return;
    }
    setIssues(
      outcome.status === "invalid"
        ? outcome.issues
        : outcome.status === "save-failed"
          ? [{ path: "", message: outcome.error }]
          : [],
    );
  };

  return (
    <Dialog open onClose={onClose} eyebrow="Rating ledger" title="Application audit detail">
      <dl className="kv-list">
        <div><dt>Player</dt><dd>{entry.playerName}</dd></div>
        <div><dt>Kind</dt><dd>{KIND_LABEL[application.kind]}</dd></div>
        <div><dt>State</dt><dd>{STATE_LABEL[entry.state]}</dd></div>
        <div><dt>Timestamp</dt><dd>{formatTimestamp(application.timestamp)}</dd></div>
        <div><dt>Rating before</dt><dd>{application.ratingBefore.toFixed(3)}</dd></div>
        <div><dt>Change</dt><dd>{signed(application.delta)}</dd></div>
        <div><dt>Rating after</dt><dd>{application.ratingAfter.toFixed(3)}</dd></div>
        <div><dt>Match</dt><dd>{application.matchId ?? "None (baseline)"}</dd></div>
        <div><dt>Parameter version</dt><dd>{application.parameterVersion ?? "Not recorded"}</dd></div>
        <div><dt>Formula version</dt><dd>{application.formulaVersion ?? "Not approved"}</dd></div>
        <div><dt>Reversal of</dt><dd>{entry.reversalOf ?? "None"}</dd></div>
        <div><dt>Reversed by</dt><dd>{entry.reversedBy ?? "None"}</dd></div>
        <div><dt>Reason</dt><dd>{application.reason || "No reason recorded"}</dd></div>
      </dl>

      {canReverse && !confirming && (
        <button type="button" className="btn btn-ghost" style={{ marginTop: 14 }} onClick={() => setConfirming(true)}>
          Reverse this assessment
        </button>
      )}

      {canReverse && confirming && (
        <div className="rule-note" style={{ marginTop: 14 }}>
          <b>Reverse the current baseline?</b> The player&apos;s rating returns to the previous baseline. Both records
          stay in the ledger.
          <div className="field">
            <label htmlFor="reversal-reason">Reason</label>
            <input id="reversal-reason" type="text" value={reason} onChange={(event) => setReason(event.target.value)} />
          </div>
          <div className="dialog-actions">
            <button type="button" className="btn btn-ghost" onClick={() => setConfirming(false)}>Keep assessment</button>
            <button type="button" className="btn btn-danger" onClick={reverse} disabled={!reason.trim()}>
              Confirm reversal
            </button>
          </div>
        </div>
      )}

      {!canReverse && blockedReason && <p className="muted module-note">{blockedReason}</p>}

      <Issues issues={issues} />
      <div className="dialog-actions">
        <span className="dialog-spacer" />
        <button type="button" className="btn btn-primary" onClick={onClose}>Close</button>
      </div>
    </Dialog>
  );
}
