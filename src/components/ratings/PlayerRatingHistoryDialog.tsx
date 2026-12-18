import type { PlayerLedgerSummary } from "../../domain/projections/ratingLedger";
import type { RatingClassification } from "../../domain/overview";
import Dialog from "../Dialog";
import { KIND_LABEL, STATE_LABEL, formatTimestamp, signed } from "./ratingUi";

/** Read-only per-player rating history and audit state. */
export default function PlayerRatingHistoryDialog({
  summary,
  divisionName,
  classification,
  eligibleMatchCount,
  onClose,
}: {
  summary: PlayerLedgerSummary;
  divisionName: string | null;
  classification: RatingClassification;
  eligibleMatchCount: number;
  onClose: () => void;
}) {
  const { player, entries, currentBaseline, cacheConsistency, cacheNote } = summary;

  return (
    <Dialog open onClose={onClose} eyebrow="Player rating history" title={player.fullName}>
      <div className="stat-grid">
        <div className="stat-box"><b>{player.rating.toFixed(2)}</b><span>Numerical rating</span></div>
        <div className="stat-box"><b>{classification}</b><span>Classification · {eligibleMatchCount} eligible</span></div>
        <div className="stat-box"><b>{divisionName ?? "—"}</b><span>Club division</span></div>
        <div className="stat-box"><b>{currentBaseline ? currentBaseline.ratingAfter.toFixed(2) : "—"}</b><span>Current baseline</span></div>
      </div>

      <p className={`${cacheConsistency === "mismatch" ? "rule-note" : "muted module-note"}`}>
        <b>Cache check: {cacheConsistency}.</b> {cacheNote}
      </p>
      <p className="muted module-note">
        {summary.activeBaselineCount} active baseline{summary.activeBaselineCount === 1 ? "" : "s"} ·{" "}
        {summary.hasMatchApplications
          ? "match-based applications exist (formula §18.1 pending)"
          : "no match-based applications"}
        . Division and classification are independent of the numerical rating.
      </p>

      {entries.length === 0 ? (
        <p className="muted module-note">No rating applications are stored for this player.</p>
      ) : (
        <div className="list-stack" style={{ marginTop: 10 }}>
          {entries.map((entry) => (
            <div className="list-row static" key={entry.application.id}>
              <span className="list-main">
                <b>
                  {KIND_LABEL[entry.application.kind]} · {entry.application.ratingBefore.toFixed(2)} →{" "}
                  {entry.application.ratingAfter.toFixed(2)} ({signed(entry.application.delta)})
                </b>
                <span className="muted">
                  {formatTimestamp(entry.application.timestamp)} ·{" "}
                  {entry.application.reason || "No reason recorded"}
                  {entry.reversalOf ? ` · reverses ${entry.reversalOf}` : ""}
                  {entry.reversedBy ? ` · reversed by ${entry.reversedBy}` : ""}
                </span>
              </span>
              {entry.isCurrentBaseline && <span className="chip lime">Current baseline</span>}
              <span className="chip">{STATE_LABEL[entry.state]}</span>
            </div>
          ))}
        </div>
      )}

      <div className="dialog-actions">
        <span className="dialog-spacer" />
        <button type="button" className="btn btn-primary" onClick={onClose}>Close</button>
      </div>
    </Dialog>
  );
}
