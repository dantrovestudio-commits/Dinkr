import { useState } from "react";
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from "lucide-react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { reorderSessionQueue, voidScheduledSessionMatch } from "../../domain/commands/openPlay";
import type { SessionDetailView } from "../../domain/projections/sessionBoard";
import type { ClubDatabase, Match } from "../../domain/types";
import Dialog from "../Dialog";
import AssignmentDialog from "./AssignmentDialog";
import { Issues } from "./openPlayUi";

function matchLabel(match: Match): string {
  return `${match.sides.A.label} vs ${match.sides.B.label}`;
}

export default function SessionCourtBoard({
  db,
  detail,
  runCommand,
  onOpenMatch,
  onStartMatch,
}: {
  db: ClubDatabase;
  detail: SessionDetailView;
  runCommand: RunCommand;
  onOpenMatch: (matchId: string) => void;
  onStartMatch: (matchId: string) => void;
}) {
  const { session } = detail;
  const [assignment, setAssignment] = useState<{ match: Match | null; courtId: string | null } | null>(null);
  const [voidTarget, setVoidTarget] = useState<Match | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [issues, setIssues] = useState<CommandIssue[]>([]);

  const canEdit = session.status === "active" && !detail.paused;
  const scheduledAll = detail.matchList.filter((match) => match.status === "scheduled");

  const move = (matchId: string, direction: -1 | 1) => {
    const match = scheduledAll.find((candidate) => candidate.id === matchId);
    if (!match) return;
    const queue = scheduledAll.filter((candidate) => candidate.courtId === match.courtId);
    const index = queue.findIndex((candidate) => candidate.id === matchId);
    const target = queue[index + direction];
    if (!target) return;
    const ordered = scheduledAll.map((candidate) => candidate.id);
    const from = ordered.indexOf(matchId);
    const to = ordered.indexOf(target.id);
    [ordered[from], ordered[to]] = [ordered[to], ordered[from]];
    const outcome = runCommand((current) =>
      reorderSessionQueue(current, { sessionId: session.id, orderedMatchIds: ordered }, createCommandContext()),
    );
    setIssues(outcome.status === "invalid" ? outcome.issues : []);
  };

  const voidNow = () => {
    if (!voidTarget) return;
    const outcome = runCommand((current) =>
      voidScheduledSessionMatch(current, { matchId: voidTarget.id, reason: voidReason }, createCommandContext()),
    );
    if (outcome.status === "saved" || outcome.status === "unchanged") {
      setVoidTarget(null);
      setVoidReason("");
      setIssues([]);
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

  const queueRow = (match: Match, index: number, total: number) => {
    const snapshot = db.liveMatchSnapshots.find((candidate) => candidate.matchId === match.id);
    return (
      <div className="list-row settings-row" key={match.id}>
        <span className="mono" style={{ fontWeight: 800, color: "var(--faint)", width: 30 }}>
          #{match.scheduledOrder ?? "–"}
        </span>
        <span className="list-main">
          <b>{matchLabel(match)}</b>
          <span className="muted">
            {match.format === "doubles" ? "Doubles" : "Singles"}
            {snapshot ? ` · ${snapshot.score.A}–${snapshot.score.B}` : ""}
          </span>
        </span>
        <span className="chip">Scheduled</span>
        <div className="row-actions">
          <button
            type="button"
            className="btn btn-primary sm"
            onClick={() => onStartMatch(match.id)}
            disabled={!canEdit || match.courtId === null}
            title={match.courtId === null ? "Assign a court first" : "Start match"}
          >
            Start
          </button>
          <button type="button" className="icon-btn" aria-label={`Edit ${matchLabel(match)}`} title="Edit" onClick={() => { setIssues([]); setAssignment({ match, courtId: match.courtId }); }} disabled={!canEdit}>
            <Pencil size={14} />
          </button>
          <button type="button" className="icon-btn" aria-label={`Move ${matchLabel(match)} up`} title="Move up" onClick={() => move(match.id, -1)} disabled={!canEdit || index === 0}>
            <ArrowUp size={14} />
          </button>
          <button type="button" className="icon-btn" aria-label={`Move ${matchLabel(match)} down`} title="Move down" onClick={() => move(match.id, 1)} disabled={!canEdit || index === total - 1}>
            <ArrowDown size={14} />
          </button>
          <button type="button" className="icon-btn" aria-label={`Void ${matchLabel(match)}`} title="Void" onClick={() => { setIssues([]); setVoidReason(""); setVoidTarget(match); }} disabled={!canEdit}>
            <Trash2 size={14} />
          </button>
        </div>
      </div>
    );
  };

  return (
    <section className="card" aria-label="Courts and queue">
      <div className="card-head spread">
        <div style={{ minWidth: 0 }}>
          <div className="eyebrow">Courts &amp; queue</div>
          <h3 className="display card-title">Court board</h3>
        </div>
        <button type="button" className="btn btn-primary sm" onClick={() => { setIssues([]); setAssignment({ match: null, courtId: null }); }} disabled={!canEdit}>
          <Plus size={14} /> Assign match
        </button>
      </div>

      {detail.courts.length === 0 ? (
        <p className="muted module-note" style={{ padding: "0 22px 18px" }}>
          Select courts in the session settings to build the court board.
        </p>
      ) : (
        <div className="list-stack">
          {detail.courtBoard.map((row) => (
            <section key={row.court.id} aria-label={row.court.name} style={{ borderTop: "1px solid var(--paper-2)" }}>
              <div className="spread" style={{ padding: "12px 22px" }}>
                <b className="display">{row.court.name}</b>
                <span className="chip">
                  {row.inProgress ? "In progress" : row.queue.length > 0 ? `${row.queue.length} queued` : "Available"}
                </span>
              </div>
              {row.inProgress && (
                <div className="list-row settings-row">
                  <span className="list-main">
                    <b>{matchLabel(row.inProgress)}</b>
                    <span className="muted">
                      {(() => {
                        const snapshot = db.liveMatchSnapshots.find((candidate) => candidate.matchId === row.inProgress!.id);
                        return snapshot
                          ? `Game ${snapshot.currentGame} · ${snapshot.score.A}–${snapshot.score.B} · ${snapshot.servingSide} serving`
                          : "Scoring state unavailable";
                      })()}
                    </span>
                  </span>
                  <span className="chip">Live</span>
                  <button type="button" className="btn btn-primary sm" onClick={() => onOpenMatch(row.inProgress!.id)}>
                    Resume
                  </button>
                </div>
              )}
              {row.queue.map((match, index) => queueRow(match, index, row.queue.length))}
              {!row.inProgress && row.queue.length === 0 && (
                <div className="list-row settings-row">
                  <span className="list-main"><span className="muted">No match assigned to this court.</span></span>
                  <button type="button" className="btn btn-ghost sm" disabled={!canEdit} onClick={() => setAssignment({ match: null, courtId: row.court.id })}>
                    Assign to court
                  </button>
                </div>
              )}
            </section>
          ))}

          <div style={{ borderTop: "1px solid var(--paper-2)" }}>
            <div className="spread" style={{ padding: "12px 22px" }}>
              <b className="display">Unassigned queue</b>
              <span className="chip">{detail.unassignedQueue.length}</span>
            </div>
            {detail.unassignedQueue.length === 0 ? (
              <p className="muted module-note" style={{ padding: "0 22px 14px" }}>No unassigned scheduled matches.</p>
            ) : (
              detail.unassignedQueue.map((match, index) => queueRow(match, index, detail.unassignedQueue.length))
            )}
          </div>
        </div>
      )}

      <Issues issues={issues} />

      {assignment && (
        <AssignmentDialog
          db={db}
          session={session}
          match={assignment.match}
          initialCourtId={assignment.courtId}
          runCommand={runCommand}
          onClose={() => setAssignment(null)}
        />
      )}

      {voidTarget && (
        <Dialog open onClose={() => setVoidTarget(null)} eyebrow="Queue" title="Void this scheduled match?">
          <p className="dialog-text">
            {matchLabel(voidTarget)} is removed from the queue but its record is preserved. This cannot be undone.
          </p>
          <div className="field">
            <label htmlFor="void-match-reason">Reason</label>
            <input id="void-match-reason" type="text" value={voidReason} onChange={(event) => setVoidReason(event.target.value)} autoFocus />
          </div>
          <Issues issues={issues} />
          <div className="dialog-actions">
            <span className="dialog-spacer" />
            <button type="button" className="btn btn-ghost" onClick={() => setVoidTarget(null)}>Cancel</button>
            <button type="button" className="btn btn-danger" disabled={!voidReason.trim()} onClick={voidNow}>Void match</button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
