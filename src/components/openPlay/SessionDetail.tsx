import { useId, useRef, useState } from "react";
import { ArrowLeft, Pause, Pencil, Play, Power, Square } from "lucide-react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { setOpenPlaySessionPaused, setOpenPlaySessionStatus } from "../../domain/commands/openPlay";
import type { SessionDetailView } from "../../domain/projections/sessionBoard";
import type { OpenPlaySessionStatus } from "../../domain/types";
import Dialog from "../Dialog";
import { Issues } from "./openPlayUi";
import { formatSessionDate, formatTimeRange, formatTimestamp } from "./sessionFormat";

const STATUS_LABEL: Record<OpenPlaySessionStatus, string> = {
  planned: "Planned",
  active: "Active",
  completed: "Completed",
  cancelled: "Cancelled",
};

export default function SessionDetail({
  detail,
  runCommand,
  onBack,
  onEdit,
}: {
  detail: SessionDetailView;
  runCommand: RunCommand;
  onBack: () => void;
  onEdit: () => void;
}) {
  const { session, paused, venueName, courts, participants, matches, matchList } = detail;
  const [issues, setIssues] = useState<CommandIssue[]>([]);
  const [confirmation, setConfirmation] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    tone: "danger" | "primary";
    action: () => void;
  } | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const messageId = useId();
  const editable = session.status === "planned" || session.status === "active";

  const run = (command: Parameters<RunCommand>[0]) => {
    const outcome = runCommand(command);
    setIssues(
      outcome.status === "invalid"
        ? outcome.issues
        : outcome.status === "save-failed"
          ? [{ path: "", message: outcome.error }]
          : [],
    );
  };

  const changeStatus = (status: OpenPlaySessionStatus) => {
    const apply = () =>
      run((db) => setOpenPlaySessionStatus(db, { sessionId: session.id, status }, createCommandContext()));
    if (status === "cancelled") {
      setConfirmation({
        title: "Cancel this session?",
        message: "The record is kept and no matches are changed.",
        confirmLabel: "Cancel session",
        tone: "danger",
        action: apply,
      });
      return;
    }
    if (status === "completed") {
      setConfirmation({
        title: "Complete this session?",
        message: "This is blocked while matches are live or still scheduled.",
        confirmLabel: "Complete session",
        tone: "primary",
        action: apply,
      });
      return;
    }
    apply();
  };

  const togglePause = () => {
    run((db) =>
      setOpenPlaySessionPaused(db, { sessionId: session.id, paused: !paused }, createCommandContext()),
    );
  };

  return (
    <div className="view-enter">
      <div style={{ marginBottom: 14 }}>
        <button type="button" className="btn btn-ghost sm" onClick={onBack}>
          <ArrowLeft size={15} /> All sessions
        </button>
      </div>

      <section className="card card-pad" aria-label="Session details">
        <div className="spread" style={{ alignItems: "flex-start" }}>
          <div style={{ minWidth: 0 }}>
            <div className="eyebrow">Open Play session</div>
            <h2 className="display card-title">{session.name}</h2>
            <div className="module-chips">
              <span className={`chip ${session.status === "active" ? "lime" : ""}`}>{STATUS_LABEL[session.status]}</span>
              {paused && <span className="chip">Paused</span>}
              <span className="chip">{session.format === "doubles" ? "Doubles" : "Singles"}</span>
            </div>
          </div>
          <div className="row-actions">
            {editable && (
              <button type="button" className="btn btn-ghost sm" onClick={onEdit}>
                <Pencil size={14} /> Edit
              </button>
            )}
            {session.status === "planned" && (
              <button type="button" className="btn btn-primary sm" onClick={() => changeStatus("active")}>
                <Play size={14} /> Start session
              </button>
            )}
            {session.status === "active" && (
              <button type="button" className="btn btn-ghost sm" onClick={togglePause}>
                {paused ? <Play size={14} /> : <Pause size={14} />} {paused ? "Resume" : "Pause"}
              </button>
            )}
            {session.status === "active" && (
              <button type="button" className="btn btn-primary sm" onClick={() => changeStatus("completed")}>
                <Square size={14} /> Complete
              </button>
            )}
            {editable && (
              <button type="button" className="btn btn-danger sm" onClick={() => changeStatus("cancelled")}>
                <Power size={14} /> Cancel session
              </button>
            )}
          </div>
        </div>

        <dl className="kv-list">
          <div><dt>Date</dt><dd>{formatSessionDate(session.date)}</dd></div>
          <div><dt>Time</dt><dd>{formatTimeRange(session.startTime, session.endTime)}</dd></div>
          <div><dt>Venue</dt><dd>{venueName ?? "Not assigned"}</dd></div>
          <div><dt>Courts</dt><dd>{courts.length === 0 ? "None selected" : courts.map((court) => court.name).join(", ")}</dd></div>
          <div><dt>Max games per player</dt><dd>{session.maxGamesPerPlayer ?? "Not set"}</dd></div>
          <div><dt>Notes</dt><dd>{session.notes.trim() || "None"}</dd></div>
          <div><dt>Last updated</dt><dd>{formatTimestamp(session.updatedAt)}</dd></div>
        </dl>

        {paused && (
          <div className="rule-note">
            <b>Session paused.</b> New match starts and assignments are blocked. In-progress matches stay scoreable,
            undoable and completable, and no live snapshot is changed.
          </div>
        )}
        <Issues issues={issues} />
      </section>

      <div className="module-grid">
        <section className="card card-pad" aria-label="Session scoring configuration">
          <div className="eyebrow">Scoring snapshot</div>
          <h3 className="display card-title">Match rules</h3>
          {session.scoringSnapshot ? (
            <dl className="kv-list">
              <div><dt>Mode</dt><dd>Traditional side-out</dd></div>
              <div><dt>Target score</dt><dd>{session.scoringSnapshot.targetScore}</dd></div>
              <div><dt>Best of</dt><dd>{session.scoringSnapshot.bestOf}</dd></div>
              <div><dt>Win by two</dt><dd>{session.scoringSnapshot.winByTwo ? "Yes" : "No"}</dd></div>
            </dl>
          ) : (
            <p className="muted module-note">No scoring configuration is stored for this session.</p>
          )}
          <p className="muted module-note">
            Each match copies this snapshot when it is created; later changes never rewrite existing matches (§12).
          </p>
        </section>

        <section className="card" aria-label="Session roster">
          <div className="card-head spread">
            <div style={{ minWidth: 0 }}>
              <div className="eyebrow">Roster</div>
              <h3 className="display card-title">{participants.length} participant{participants.length === 1 ? "" : "s"}</h3>
            </div>
          </div>
          {participants.length === 0 ? (
            <p className="muted module-note" style={{ padding: "0 22px 18px" }}>No players on the roster yet.</p>
          ) : (
            <div className="list-stack">
              {participants.map(({ participant, playerName, divisionName }) => (
                <div className="list-row static" key={participant.id}>
                  <span className="list-main">
                    <b>{playerName}</b>
                    <span className="muted">{divisionName ?? "Unknown division"}</span>
                  </span>
                  <span className="chip">{participant.status.replace(/-/g, " ")}</span>
                </div>
              ))}
            </div>
          )}
          <p className="muted module-note" style={{ padding: "0 22px 18px" }}>
            Attendance states and roster changes are managed in the next phase.
          </p>
        </section>

        <section className="card card-pad" aria-label="Session matches">
          <div className="eyebrow">Matches</div>
          <h3 className="display card-title">Session match records</h3>
          <div className="stat-grid">
            <div className="stat-box"><b>{matches.scheduled}</b><span>Scheduled</span></div>
            <div className="stat-box"><b>{matches.inProgress}</b><span>In progress</span></div>
            <div className="stat-box"><b>{matches.completed}</b><span>Completed</span></div>
            <div className="stat-box"><b>{matches.void}</b><span>Void</span></div>
          </div>
          {matchList.length === 0 ? (
            <p className="muted module-note">No matches are assigned to this session yet.</p>
          ) : (
            <div className="list-stack" style={{ marginTop: 10 }}>
              {matchList.map((match) => (
                <div className="list-row static" key={match.id}>
                  <span className="list-main">
                    <b>{match.sides.A.label} vs {match.sides.B.label}</b>
                    <span className="muted">
                      {courts.find((court) => court.id === match.courtId)?.name ?? "No court"} ·{" "}
                      {match.format === "doubles" ? "Doubles" : "Singles"}
                    </span>
                  </span>
                  <span className="chip">{match.status.replace(/-/g, " ")}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {confirmation && (
        <Dialog
          open
          onClose={() => setConfirmation(null)}
          eyebrow="Confirm"
          title={confirmation.title}
          ariaDescribedBy={messageId}
          initialFocusRef={cancelRef}
        >
          <p id={messageId} className="dialog-text">{confirmation.message}</p>
          <div className="dialog-actions">
            <span className="dialog-spacer" />
            <button ref={cancelRef} type="button" className="btn btn-ghost" onClick={() => setConfirmation(null)}>
              Keep session
            </button>
            <button
              type="button"
              className={confirmation.tone === "danger" ? "btn btn-danger" : "btn btn-primary"}
              onClick={() => {
                const action = confirmation.action;
                setConfirmation(null);
                action();
              }}
            >
              {confirmation.confirmLabel}
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
