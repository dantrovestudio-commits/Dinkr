import { useState } from "react";
import { Pencil, Plus, Power, RotateCcw } from "lucide-react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { reverseInitialAssessment, setPlayerStatus } from "../../domain/commands/players";
import { derivePlayerSummary } from "../../domain/projections/playerSummary";
import type { ClubDatabase, RatingApplication } from "../../domain/types";
import Dialog from "../Dialog";
import { Avatar } from "../ui";
import { CommandIssues } from "./playerUi";
import { issuesFor } from "./playerOutcome";

function applicationLabel(application: RatingApplication): string {
  switch (application.kind) {
    case "initial-assessment":
      return "Initial assessment";
    case "reversal":
      return "Assessment reversal";
    case "match":
      return "Match rating";
    case "replay":
      return "Rating replay";
  }
}

export default function PlayerProfileDialog({
  playerId,
  db,
  runCommand,
  onEdit,
  onAssess,
  onClose,
}: {
  playerId: string;
  db: ClubDatabase;
  runCommand: RunCommand;
  onEdit: () => void;
  onAssess: () => void;
  onClose: () => void;
}) {
  const [issues, setIssues] = useState<CommandIssue[]>([]);
  const summary = derivePlayerSummary(db, playerId);

  if (!summary) {
    return (
      <Dialog open onClose={onClose} eyebrow="Player profile" title="Player not found">
        <p className="dialog-text">This player no longer exists in the club database.</p>
        <div className="dialog-actions">
          <span className="dialog-spacer" />
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Close
          </button>
        </div>
      </Dialog>
    );
  }

  const { player, division, classification, eligibleMatchCount, wins, losses } = summary;

  const toggleStatus = () => {
    const outcome = runCommand((current) =>
      setPlayerStatus(
        current,
        { playerId, status: player.status === "active" ? "inactive" : "active" },
        createCommandContext(),
      ),
    );
    setIssues(issuesFor(outcome));
  };

  const reverseCurrent = () => {
    const baseline = summary.currentBaseline;
    if (!baseline) return;
    if (
      !window.confirm(
        `Reverse the assessment at ${baseline.ratingAfter.toFixed(2)}? The current baseline returns to the previous assessment. The complete history is kept.`,
      )
    ) {
      return;
    }
    const outcome = runCommand((current) =>
      reverseInitialAssessment(
        current,
        { applicationId: baseline.id, reason: "Host reversed an initial assessment." },
        createCommandContext(),
      ),
    );
    setIssues(issuesFor(outcome));
  };

  return (
    <Dialog open onClose={onClose} eyebrow="Player profile" title={player.fullName}>
      <div className="spread" style={{ marginTop: 4 }}>
        <div style={{ display: "flex", gap: 12, alignItems: "center", minWidth: 0 }}>
          <Avatar name={player.fullName} size="lg" src={player.avatarUrl || null} />
          <div style={{ minWidth: 0 }}>
            <div className="muted" style={{ fontSize: 13 }}>
              {[player.phone, player.email].filter(Boolean).join(" · ") || "No contact details stored"}
            </div>
            <div className="module-chips" style={{ marginTop: 6 }}>
              <span className="chip">{player.status === "active" ? "Active" : "Inactive"}</span>
              <span className="chip">
                {division?.name ?? "Unknown division"}
                {division && !division.active ? " (inactive)" : ""}
              </span>
              <span className="chip">{classification}</span>
            </div>
          </div>
        </div>
      </div>

      <div className="stat-grid" style={{ marginTop: 16 }}>
        <div className="stat-box"><b>{player.rating.toFixed(2)}</b><span>Numerical rating</span></div>
        <div className="stat-box"><b>{classification}</b><span>Classification · {eligibleMatchCount} eligible</span></div>
        <div className="stat-box"><b>{division?.name ?? "—"}</b><span>Club division (host-assigned)</span></div>
        <div className="stat-box"><b>{wins}–{losses}</b><span>Record from completed matches</span></div>
      </div>

      <p className="muted module-note">
        Division is assigned by the host. Classification is derived from eligible completed matches. Neither changes
        automatically with the numerical rating.
      </p>

      <div className="eyebrow" style={{ marginTop: 18 }}>Rating history</div>
      {summary.ratingHistory.length === 0 ? (
        <p className="muted module-note">No rating records yet.</p>
      ) : (
        <div className="list-stack">
          {summary.ratingHistory.map(({ application, reversed, isCurrentBaseline }) => (
            <div className="list-row static" key={application.id}>
              <span className="list-main">
                <b>
                  {applicationLabel(application)} · {application.ratingBefore.toFixed(2)} → {application.ratingAfter.toFixed(2)}
                  {application.delta !== 0 ? ` (Δ ${application.delta >= 0 ? "+" : ""}${application.delta.toFixed(3)})` : " · no rating change"}
                </b>
                <span className="muted">
                  {new Date(application.timestamp).toLocaleString()} · {application.reason || "No reason recorded"}
                </span>
              </span>
              {isCurrentBaseline && <span className="chip lime">Current baseline</span>}
              {reversed && <span className="chip">Reversed</span>}
            </div>
          ))}
        </div>
      )}

      {summary.currentBaseline && (
        summary.canReverseCurrentAssessment ? (
          <button type="button" className="btn btn-ghost sm" style={{ marginTop: 10 }} onClick={reverseCurrent}>
            <RotateCcw size={14} /> Reverse current assessment
          </button>
        ) : (
          <p className="muted module-note">{summary.reverseBlockedReason}</p>
        )
      )}

      <div className="eyebrow" style={{ marginTop: 18 }}>Match history</div>
      {summary.matchHistory.length === 0 ? (
        <div className="empty-block" role="status">
          <span className="empty-ico" aria-hidden><Plus size={18} /></span>
          <div style={{ minWidth: 0 }}>
            <b className="display">No matches recorded yet</b>
            <p className="muted">
              Match history, wins, losses and opponents appear here only when real matches are recorded. Nothing is
              simulated in this build.
            </p>
          </div>
        </div>
      ) : (
        <div className="list-stack">
          {summary.matchHistory.map((entry) => (
            <div className="list-row static" key={entry.match.id}>
              <span className="list-main">
                <b>
                  {entry.result === "win" ? "Win" : entry.result === "loss" ? "Loss" : entry.match.status}
                  {entry.opponentNames.length > 0 ? ` vs ${entry.opponentNames.join(" & ")}` : ""}
                </b>
                <span className="muted">
                  {entry.match.category.replace(/-/g, " ")} · {new Date(entry.match.createdAt).toLocaleDateString()}
                  {entry.partnerNames.length > 0 ? ` · with ${entry.partnerNames.join(" & ")}` : ""}
                </span>
              </span>
              <span className="chip">{entry.match.status.replace(/-/g, " ")}</span>
            </div>
          ))}
        </div>
      )}

      <CommandIssues issues={issues} />

      <div className="dialog-actions" style={{ marginTop: 20 }}>
        <button type="button" className="btn btn-ghost" onClick={toggleStatus}>
          <Power size={14} /> {player.status === "active" ? "Deactivate player" : "Reactivate player"}
        </button>
        <span className="dialog-spacer" />
        <button type="button" className="btn btn-primary" onClick={onEdit}>
          <Pencil size={14} /> Edit player
        </button>
        <button type="button" className="btn btn-ink" onClick={onAssess} disabled={!summary.canReassess}>
          <Plus size={14} /> Reassess rating
        </button>
      </div>
      {!summary.canReassess && <p className="muted module-note">{summary.reassessBlockedReason}</p>}
    </Dialog>
  );
}
