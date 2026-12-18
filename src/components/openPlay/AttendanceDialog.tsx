import { useRef, useState, type FormEvent } from "react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { setSessionParticipantStatus } from "../../domain/commands/attendance";
import { deriveAttendanceBoard } from "../../domain/projections/attendance";
import type { ClubDatabase, SessionParticipantStatus } from "../../domain/types";
import Dialog from "../Dialog";
import { ATTENDANCE_LABEL } from "./attendanceFormat";
import { Issues } from "./openPlayUi";

const STATUS_LABEL = ATTENDANCE_LABEL;

export default function AttendanceDialog({
  db,
  participantId,
  runCommand,
  onClose,
}: {
  db: ClubDatabase;
  participantId: string;
  runCommand: RunCommand;
  onClose: () => void;
}) {
  const participant = db.sessionParticipants.find((candidate) => candidate.id === participantId) ?? null;
  const board = participant ? deriveAttendanceBoard(db, participant.sessionId) : null;
  const row = board?.rows.find((candidate) => candidate.participant.id === participantId) ?? null;

  const [target, setTarget] = useState<SessionParticipantStatus | "">("");
  const [reason, setReason] = useState("");
  const [issues, setIssues] = useState<CommandIssue[]>([]);
  const cancelRef = useRef<HTMLButtonElement>(null);

  if (!row) return null;

  const requiresReason = target !== "" && row.transitionsRequiringReason.includes(target);
  const leavingLiveMatch =
    target !== "" && row.activeMatch !== null && (target === "departed" || target === "removed");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (target === "") {
      setIssues([{ path: "status", message: "Choose the new attendance state." }]);
      return;
    }
    const outcome = runCommand((current) =>
      setSessionParticipantStatus(
        current,
        { participantId, status: target, reason: requiresReason ? reason : undefined },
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
    <Dialog open onClose={onClose} eyebrow="Attendance" title={`Update ${row.playerName}`} initialFocusRef={cancelRef}>
      <form onSubmit={submit} noValidate>
        <dl className="kv-list">
          <div><dt>Current state</dt><dd>{STATUS_LABEL[row.participant.status]}</dd></div>
          <div><dt>Availability</dt><dd>{row.availability === "available" ? "Available" : "Unavailable"}</dd></div>
          {row.activeMatch && <div><dt>In-progress match</dt><dd>{row.activeMatch.sides.A.label} vs {row.activeMatch.sides.B.label}</dd></div>}
        </dl>

        {row.allowedTransitions.length === 0 ? (
          <p className="dialog-text">No attendance changes are available for this participant.</p>
        ) : (
          <fieldset className="field" style={{ border: 0, padding: 0 }}>
            <legend style={{ fontSize: 12, fontWeight: 800, letterSpacing: ".09em", textTransform: "uppercase", color: "var(--faint)", marginBottom: 8 }}>
              New attendance state
            </legend>
            <div className="radio-list">
              {row.allowedTransitions.map((status) => (
                <label key={status}>
                  <input
                    type="radio"
                    name="attendance-status"
                    value={status}
                    checked={target === status}
                    onChange={() => setTarget(status)}
                  />
                  {STATUS_LABEL[status]}
                  {row.transitionsRequiringReason.includes(status) && (
                    <span className="muted" style={{ fontWeight: 600 }}>· reason required</span>
                  )}
                </label>
              ))}
            </div>
          </fieldset>
        )}

        {requiresReason && (
          <div className="field">
            <label htmlFor="attendance-reason">Reason</label>
            <input id="attendance-reason" type="text" value={reason} onChange={(event) => setReason(event.target.value)} />
          </div>
        )}

        {leavingLiveMatch && (
          <div className="rule-note">
            <b>This player is in an in-progress match.</b> The match stays exactly as it is; the player is only
            excluded from future assignments. No substitution or score change is made.
          </div>
        )}

        <Issues issues={issues} />
        <div className="dialog-actions">
          <span className="dialog-spacer" />
          <button ref={cancelRef} type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={row.allowedTransitions.length === 0}>
            Save attendance
          </button>
        </div>
      </form>
    </Dialog>
  );
}
