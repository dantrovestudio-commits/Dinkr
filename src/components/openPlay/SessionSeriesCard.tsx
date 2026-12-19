import { useState } from "react";
import { CalendarClock, Pencil, XCircle } from "lucide-react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { cancelSeriesOccurrence, editSeriesOccurrence, type SeriesEditScope } from "../../domain/commands/openPlay";
import type { ClubDatabase } from "../../domain/types";
import Dialog from "../Dialog";

function Issues({ issues }: { issues: CommandIssue[] }) {
  if (issues.length === 0) return null;
  return (
    <div className="dialog-error" role="alert">
      {issues.map((issue, index) => (
        <p key={`${issue.path}-${index}`}>{issue.message}</p>
      ))}
    </div>
  );
}

/**
 * Occurrence-level series controls (RC-2/RC-3): explicit scoped edit and
 * cancellation. Completed or in-progress occurrences only accept notes, and
 * every scope is chosen by the host, never inferred.
 */
export default function SessionSeriesCard({
  db,
  sessionId,
  runCommand,
}: {
  db: ClubDatabase;
  sessionId: string;
  runCommand: RunCommand;
}) {
  const session = db.openPlaySessions.find((candidate) => candidate.id === sessionId) ?? null;
  const series = session?.seriesId
    ? db.openPlaySeries.find((candidate) => candidate.id === session.seriesId) ?? null
    : null;
  const [editOpen, setEditOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [scope, setScope] = useState<SeriesEditScope>("occurrence");
  const [name, setName] = useState(session?.name ?? "");
  const [startTime, setStartTime] = useState(session?.startTime ?? "");
  const [endTime, setEndTime] = useState(session?.endTime ?? "");
  const [notes, setNotes] = useState(session?.notes ?? "");
  const [reason, setReason] = useState("");
  const [issues, setIssues] = useState<CommandIssue[]>([]);

  if (!session || !series) return null;

  const report = (outcome: ReturnType<RunCommand>, close: () => void) => {
    if (outcome.status === "saved" || outcome.status === "unchanged") {
      setIssues([]);
      close();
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

  const saveEdit = () => {
    const outcome = runCommand((current) =>
      editSeriesOccurrence(
        current,
        {
          sessionId: session.id,
          scope,
          fields: {
            name: name.trim() || undefined,
            startTime: startTime || undefined,
            endTime: endTime || null,
            notes,
          },
          reason: reason || undefined,
        },
        createCommandContext(),
      ),
    );
    report(outcome, () => setEditOpen(false));
  };

  const cancelOccurrence = () => {
    const outcome = runCommand((current) =>
      cancelSeriesOccurrence(current, { sessionId: session.id, reason }, createCommandContext()),
    );
    report(outcome, () => setCancelOpen(false));
  };

  return (
    <section className="card card-pad" aria-label="Recurring series occurrence">
      <div className="spread" style={{ alignItems: "flex-start" }}>
        <div style={{ minWidth: 0 }}>
          <div className="eyebrow">Recurring series</div>
          <h3 className="display card-title">{series.name}</h3>
        </div>
        <span className={`chip ${series.active ? "lime" : ""}`}>{series.active ? "Series active" : "Series paused"}</span>
      </div>
      <div className="module-chips">
        <span className="chip"><CalendarClock size={12} /> {session.date} {session.startTime}</span>
        <span className="chip">Template revision {session.seriesRevision ?? series.templateRevision}</span>
        {session.seriesOverride && <span className="chip coral">Individually edited</span>}
        <span className="chip">{session.seriesOccurrenceKey ?? "Occurrence key missing"}</span>
      </div>
      <p className="muted module-note">
        Edits apply to this occurrence, this and future occurrences, or the entire series. In-progress and closed
        occurrences only accept notes; cancellation keeps the occurrence as a generation exception.
      </p>
      <div className="dialog-actions" style={{ justifyContent: "flex-start" }}>
        <button type="button" className="btn btn-ghost sm" onClick={() => { setIssues([]); setEditOpen(true); }}>
          <Pencil size={14} /> Edit with scope
        </button>
        <button
          type="button"
          className="btn btn-ghost sm"
          onClick={() => { setIssues([]); setCancelOpen(true); }}
          disabled={session.status === "cancelled" || session.status === "completed"}
        >
          <XCircle size={14} /> Cancel this occurrence
        </button>
      </div>

      {editOpen && (
        <Dialog open onClose={() => setEditOpen(false)} eyebrow="Series edit" title={`Edit ${series.name}`}>
          <div className="field">
            <label htmlFor="series-edit-scope">Apply to</label>
            <select id="series-edit-scope" value={scope} onChange={(event) => setScope(event.target.value as SeriesEditScope)}>
              <option value="occurrence">This occurrence only</option>
              <option value="this-and-future">This and future occurrences</option>
              <option value="entire-series">Entire series</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="series-edit-name">Name</label>
            <input id="series-edit-name" value={name} onChange={(event) => setName(event.target.value)} />
          </div>
          <div className="field-grid">
            <div className="field">
              <label htmlFor="series-edit-start">Start time</label>
              <input id="series-edit-start" type="time" value={startTime} onChange={(event) => setStartTime(event.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="series-edit-end">End time (optional)</label>
              <input id="series-edit-end" type="time" value={endTime} onChange={(event) => setEndTime(event.target.value)} />
            </div>
          </div>
          <div className="field">
            <label htmlFor="series-edit-notes">Notes</label>
            <textarea id="series-edit-notes" value={notes} onChange={(event) => setNotes(event.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="series-edit-reason">Reason (optional)</label>
            <input id="series-edit-reason" value={reason} onChange={(event) => setReason(event.target.value)} />
          </div>
          <Issues issues={issues} />
          <div className="dialog-actions">
            <span className="dialog-spacer" />
            <button type="button" className="btn btn-ghost" onClick={() => setEditOpen(false)}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={saveEdit}>Apply edit</button>
          </div>
        </Dialog>
      )}

      {cancelOpen && (
        <Dialog open onClose={() => setCancelOpen(false)} eyebrow="Series exception" title="Cancel this occurrence?">
          <p className="dialog-text">
            The occurrence is cancelled and kept as a generation exception, so it is never recreated. No matches or
            rating changes are created.
          </p>
          <div className="field">
            <label htmlFor="series-cancel-reason">Reason</label>
            <input id="series-cancel-reason" value={reason} onChange={(event) => setReason(event.target.value)} />
          </div>
          <Issues issues={issues} />
          <div className="dialog-actions">
            <span className="dialog-spacer" />
            <button type="button" className="btn btn-ghost" onClick={() => setCancelOpen(false)}>Keep occurrence</button>
            <button type="button" className="btn btn-danger" onClick={cancelOccurrence} disabled={!reason.trim()}>
              Cancel occurrence
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
