import { useId, useState } from "react";
import { ArrowLeft, Pencil, Plus } from "lucide-react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { removeEventParticipant, setEventStatus } from "../../domain/commands/events";
import type { EventDetailView } from "../../domain/projections/eventBoard";
import type { ClubDatabase } from "../../domain/types";
import Dialog from "../Dialog";
import AddEventParticipantDialog from "./AddEventParticipantDialog";
import EventAttendanceDialog from "./EventAttendanceDialog";
import { EVENT_PARTICIPANT_LABEL, EVENT_STATUS_LABEL, formatEventDate, formatTimestamp } from "./eventFormat";

export default function EventDetail({
  detail,
  db,
  runCommand,
  onBack,
  onEdit,
}: {
  detail: EventDetailView;
  db: ClubDatabase;
  runCommand: RunCommand;
  onBack: () => void;
  onEdit: () => void;
}) {
  const { event } = detail;
  const editable = event.status === "planned" || event.status === "active";
  const [addOpen, setAddOpen] = useState(false);
  const [statusTargetId, setStatusTargetId] = useState<string | null>(null);
  const [removeTargetId, setRemoveTargetId] = useState<string | null>(null);
  const [removeIssues, setRemoveIssues] = useState<CommandIssue[]>([]);
  const [lifecycleTarget, setLifecycleTarget] = useState<"active" | "completed" | "cancelled" | null>(null);
  const [lifecycleIssues, setLifecycleIssues] = useState<CommandIssue[]>([]);
  const lifecycleMessageId = useId();
  const removeMessageId = useId();

  const confirmLifecycle = () => {
    if (!lifecycleTarget) return;
    const outcome = runCommand((current) =>
      setEventStatus(current, { eventId: event.id, status: lifecycleTarget }, createCommandContext()),
    );
    if (outcome.status === "saved" || outcome.status === "unchanged") {
      setLifecycleTarget(null);
      setLifecycleIssues([]);
      return;
    }
    setLifecycleIssues(
      outcome.status === "invalid"
        ? outcome.issues
        : outcome.status === "save-failed"
          ? [{ path: "", message: outcome.error }]
          : [],
    );
  };

  const LIFECYCLE = {
    active: {
      title: "Start this event?",
      message: "The event becomes Active. Participants and attendance stay exactly as recorded.",
      confirm: "Start event",
    },
    completed: {
      title: "Complete this event?",
      message: "The event becomes read-only. Participant and attendance records, details and the linked tournament are preserved. No attendance threshold is required.",
      confirm: "Complete event",
    },
    cancelled: {
      title: "Cancel this event?",
      message: "The event becomes read-only and is kept in history. Participants, attendance and the linked tournament are preserved; nothing is deleted.",
      confirm: "Cancel event",
    },
  } as const;

  const removeNow = () => {
    if (!removeTargetId) return;
    const outcome = runCommand((current) =>
      removeEventParticipant(current, { participantId: removeTargetId }, createCommandContext()),
    );
    if (outcome.status === "saved" || outcome.status === "unchanged") {
      setRemoveTargetId(null);
      setRemoveIssues([]);
      return;
    }
    setRemoveIssues(
      outcome.status === "invalid"
        ? outcome.issues
        : outcome.status === "save-failed"
          ? [{ path: "", message: outcome.error }]
          : [],
    );
  };

  return (
    <div className="view-enter">
      <div style={{ marginBottom: 14 }}>
        <button type="button" className="btn btn-ghost sm" onClick={onBack}>
          <ArrowLeft size={15} /> All events
        </button>
      </div>

      <section className="card card-pad" aria-label="Event details">
        <div className="spread" style={{ alignItems: "flex-start" }}>
          <div style={{ minWidth: 0 }}>
            <div className="eyebrow">Event</div>
            <h2 className="display card-title">{event.name}</h2>
            <div className="module-chips">
              <span className={`chip ${event.status === "active" ? "lime" : ""}`}>{EVENT_STATUS_LABEL[event.status]}</span>
              {event.type && <span className="chip">{event.type}</span>}
            </div>
          </div>
          <div className="row-actions">
            {editable && (
              <button type="button" className="btn btn-ghost sm" onClick={onEdit}>
                <Pencil size={14} /> Edit event
              </button>
            )}
            {event.status === "planned" && (
              <button type="button" className="btn btn-primary sm" onClick={() => { setLifecycleIssues([]); setLifecycleTarget("active"); }}>
                Start event
              </button>
            )}
            {event.status === "active" && (
              <button type="button" className="btn btn-primary sm" onClick={() => { setLifecycleIssues([]); setLifecycleTarget("completed"); }}>
                Complete event
              </button>
            )}
            {(event.status === "planned" || event.status === "active") && (
              <button type="button" className="btn btn-danger sm" onClick={() => { setLifecycleIssues([]); setLifecycleTarget("cancelled"); }}>
                Cancel event
              </button>
            )}
          </div>
        </div>

        <dl className="kv-list">
          <div><dt>Date</dt><dd>{formatEventDate(event.date)}</dd></div>
          <div><dt>Time</dt><dd>{event.endTime ? `${event.startTime}–${event.endTime}` : event.startTime}</dd></div>
          <div><dt>Venue</dt><dd>{detail.venueName ?? "Not assigned"}</dd></div>
          <div><dt>Capacity</dt><dd>{detail.capacity ?? "Not set"}</dd></div>
          <div><dt>Linked tournament</dt><dd>{detail.linkedTournamentName ?? "None"}</dd></div>
          <div><dt>Description</dt><dd>{event.description.trim() || "None"}</dd></div>
          <div><dt>Notes</dt><dd>{event.notes.trim() || "None"}</dd></div>
          <div><dt>Created</dt><dd>{formatTimestamp(event.createdAt)}</dd></div>
          <div><dt>Last updated</dt><dd>{formatTimestamp(event.updatedAt)}</dd></div>
        </dl>
        <div className="rule-note">{detail.capacityNote}</div>
        {event.status === "completed" && (
          <div className="rule-note">
            <b>This event is completed and read-only.</b> Participant and attendance history, details and any linked
            tournament are preserved.
          </div>
        )}
        {event.status === "cancelled" && (
          <div className="rule-note">
            <b>This event was cancelled and is read-only.</b> Its records are preserved and nothing was deleted.
          </div>
        )}
      </section>

      <div className="module-grid">
        <section className="card" aria-label="Event participants">
          <div className="card-head spread">
            <div style={{ minWidth: 0 }}>
              <div className="eyebrow">Participants</div>
              <h3 className="display card-title">{detail.participants.length} participant record{detail.participants.length === 1 ? "" : "s"}</h3>
            </div>
            <button type="button" className="btn btn-primary sm" onClick={() => setAddOpen(true)} disabled={!editable}>
              <Plus size={14} /> Add player
            </button>
          </div>
          <div className="module-chips" style={{ padding: "0 22px 12px" }}>
            {(["registered", "checked-in", "late", "withdrawn", "no-show", "waitlisted"] as const)
              .filter((status) => detail.participantCounts[status] > 0)
              .map((status) => (
                <span className="chip" key={status}>
                  {EVENT_PARTICIPANT_LABEL[status]} · {detail.participantCounts[status]}
                </span>
              ))}
          </div>
          {detail.participants.length === 0 ? (
            <p className="muted module-note" style={{ padding: "0 22px 18px" }}>No participants are registered for this event yet.</p>
          ) : (
            <div className="list-stack">
              {detail.participants.map(({ participant, playerName, divisionName }) => (
                <div className="list-row settings-row" key={participant.id}>
                  <span className="list-main">
                    <b>{playerName}</b>
                    <span className="muted">{divisionName ?? "Unknown division"}</span>
                  </span>
                  <span className="chip">{EVENT_PARTICIPANT_LABEL[participant.status]}</span>
                  <div className="row-actions">
                    <button type="button" className="btn btn-ghost sm" onClick={() => setStatusTargetId(participant.id)} disabled={!editable}>
                      Update
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost sm"
                      onClick={() => {
                        setRemoveIssues([]);
                        setRemoveTargetId(participant.id);
                      }}
                      disabled={!editable}
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          <p className="muted module-note" style={{ padding: "0 22px 18px" }}>
            Capacity is informational only. Waitlist, promotion and guest rules remain blocked until PRD §18.4 is approved.
          </p>
        </section>

        <section className="card card-pad" aria-label="Event matches">
          <div className="eyebrow">Matches</div>
          <h3 className="display card-title">Linked match records</h3>
          {detail.matches.length === 0 ? (
            <p className="muted module-note">No matches are linked to this event yet.</p>
          ) : (
            <div className="list-stack">
              {detail.matches.map((match) => (
                <div className="list-row static" key={match.id}>
                  <span className="list-main">
                    <b>{match.sides.A.label} vs {match.sides.B.label}</b>
                    <span className="muted">{match.format === "doubles" ? "Doubles" : "Singles"} · {match.games.length} game{match.games.length === 1 ? "" : "s"}</span>
                  </span>
                  <span className="chip">{match.status.replace(/-/g, " ")}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {addOpen && (
        <AddEventParticipantDialog db={db} eventId={event.id} runCommand={runCommand} onClose={() => setAddOpen(false)} />
      )}
      {statusTargetId && (
        <EventAttendanceDialog db={db} participantId={statusTargetId} runCommand={runCommand} onClose={() => setStatusTargetId(null)} />
      )}
      {lifecycleTarget && (
        <Dialog
          open
          onClose={() => setLifecycleTarget(null)}
          eyebrow="Event lifecycle"
          title={LIFECYCLE[lifecycleTarget].title}
          ariaDescribedBy={lifecycleMessageId}
        >
          <p id={lifecycleMessageId} className="dialog-text">{LIFECYCLE[lifecycleTarget].message}</p>
          {lifecycleIssues.length > 0 && (
            <div className="dialog-error" role="alert">
              {lifecycleIssues.map((issue, index) => (
                <p key={`${issue.path}-${index}`}>{issue.message}</p>
              ))}
            </div>
          )}
          <div className="dialog-actions">
            <span className="dialog-spacer" />
            <button type="button" className="btn btn-ghost" onClick={() => setLifecycleTarget(null)}>Keep event</button>
            <button
              type="button"
              className={lifecycleTarget === "cancelled" ? "btn btn-danger" : "btn btn-primary"}
              onClick={confirmLifecycle}
            >
              {LIFECYCLE[lifecycleTarget].confirm}
            </button>
          </div>
        </Dialog>
      )}

      {removeTargetId && (
        <Dialog open onClose={() => setRemoveTargetId(null)} eyebrow="Participants" title="Remove this participant?" ariaDescribedBy={removeMessageId}>
          <p id={removeMessageId} className="dialog-text">
            The registration record is removed; the club player is kept. The removal is recorded in the audit log.
          </p>
          {removeIssues.length > 0 && (
            <div className="dialog-error" role="alert">
              {removeIssues.map((issue, index) => (
                <p key={`${issue.path}-${index}`}>{issue.message}</p>
              ))}
            </div>
          )}
          <div className="dialog-actions">
            <span className="dialog-spacer" />
            <button type="button" className="btn btn-ghost" onClick={() => setRemoveTargetId(null)}>Cancel</button>
            <button type="button" className="btn btn-danger" onClick={removeNow}>Remove participant</button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
