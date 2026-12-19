import { useRef, useState, type FormEvent } from "react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import {
  allowedEventAttendanceTransitions,
  setEventAttendance,
} from "../../domain/commands/events";
import type { ClubDatabase, EventAttendanceStatus } from "../../domain/types";
import Dialog from "../Dialog";
import { EVENT_ATTENDANCE_LABEL, EVENT_REGISTRATION_LABEL, formatTimestamp } from "./eventFormat";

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

export default function EventAttendanceDialog({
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
  const participant = db.eventParticipants.find((candidate) => candidate.id === participantId) ?? null;
  const event = participant ? db.events.find((candidate) => candidate.id === participant.eventId) ?? null : null;
  const player = participant?.playerId
    ? db.players.find((candidate) => candidate.id === participant.playerId) ?? null
    : null;
  const guest = participant?.guestId
    ? db.guests.find((candidate) => candidate.id === participant.guestId) ?? null
    : null;

  const [target, setTarget] = useState<EventAttendanceStatus | "">("");
  const [reason, setReason] = useState("");
  const [issues, setIssues] = useState<CommandIssue[]>([]);
  const cancelRef = useRef<HTMLButtonElement>(null);

  if (!participant || !event) return null;
  const allowed = allowedEventAttendanceTransitions(participant.attendanceStatus);
  const displayName = player?.fullName ?? guest?.displayName ?? "Unknown participant";

  const submit = (formEvent: FormEvent) => {
    formEvent.preventDefault();
    if (target === "") {
      setIssues([{ path: "attendanceStatus", message: "Choose the new attendance state." }]);
      return;
    }
    const outcome = runCommand((current) =>
      setEventAttendance(
        current,
        { participantId, attendanceStatus: target, reason: reason.trim() || undefined },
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
    <Dialog open onClose={onClose} eyebrow="Attendance" title={`Update ${displayName}`} initialFocusRef={cancelRef}>
      <form onSubmit={submit} noValidate>
        <dl className="kv-list">
          <div><dt>Event</dt><dd>{event.name}</dd></div>
          <div><dt>Registration</dt><dd>{EVENT_REGISTRATION_LABEL[participant.registrationStatus]}</dd></div>
          <div><dt>Current attendance</dt><dd>{EVENT_ATTENDANCE_LABEL[participant.attendanceStatus]}</dd></div>
          <div><dt>Registered</dt><dd>{formatTimestamp(participant.registeredAt)}</dd></div>
          {participant.checkedInAt && (
            <div><dt>Checked in</dt><dd>{formatTimestamp(participant.checkedInAt)}</dd></div>
          )}
        </dl>

        {allowed.length === 0 ? (
          <p className="dialog-text">No attendance changes are available for this participant.</p>
        ) : (
          <fieldset className="field" style={{ border: 0, padding: 0 }}>
            <legend style={{ fontSize: 12, fontWeight: 800, letterSpacing: ".09em", textTransform: "uppercase", color: "var(--faint)", marginBottom: 8 }}>
              New attendance state
            </legend>
            <div className="radio-list">
              {allowed.map((status) => (
                <label key={status}>
                  <input
                    type="radio"
                    name="event-attendance"
                    value={status}
                    checked={target === status}
                    onChange={() => setTarget(status)}
                  />
                  {EVENT_ATTENDANCE_LABEL[status]}
                </label>
              ))}
            </div>
          </fieldset>
        )}

        <div className="field">
          <label htmlFor="event-attendance-reason">Reason (optional)</label>
          <input id="event-attendance-reason" type="text" value={reason} onChange={(event) => setReason(event.target.value)} />
        </div>

        <Issues issues={issues} />
        <div className="dialog-actions">
          <span className="dialog-spacer" />
          <button ref={cancelRef} type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={allowed.length === 0}>Save attendance</button>
        </div>
      </form>
    </Dialog>
  );
}
