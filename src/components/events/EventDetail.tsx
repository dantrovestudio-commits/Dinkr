import { useId, useState } from "react";
import { ArrowLeft, Pencil, Plus } from "lucide-react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import {
  acceptEventOffer,
  cancelEventRegistration,
  confirmWaitlistedParticipant,
  declineEventOffer,
  processEventWaitlist,
  setEventStatus,
} from "../../domain/commands/events";
import type { EventDetailView } from "../../domain/projections/eventBoard";
import { waitlistOrder } from "../../domain/projections/eventBoard";
import type { ClubDatabase } from "../../domain/types";
import Dialog from "../Dialog";
import AddEventParticipantDialog from "./AddEventParticipantDialog";
import EventAttendanceDialog from "./EventAttendanceDialog";
import {
  EVENT_ATTENDANCE_LABEL,
  EVENT_REGISTRATION_LABEL,
  EVENT_STATUS_LABEL,
  formatEventDate,
  formatTimestamp,
} from "./eventFormat";

function outcomeIssues(outcome: ReturnType<RunCommand>): CommandIssue[] {
  if (outcome.status === "invalid") return outcome.issues;
  if (outcome.status === "save-failed") return [{ path: "", message: outcome.error }];
  return [];
}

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
  const [actionIssues, setActionIssues] = useState<CommandIssue[]>([]);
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
    setLifecycleIssues(outcomeIssues(outcome));
  };

  const LIFECYCLE = {
    active: {
      title: "Start this event?",
      message: "The event becomes Active. Participants and attendance stay exactly as recorded.",
      confirm: "Start event",
    },
    completed: {
      title: "Complete this event?",
      message: "The event becomes read-only. Registration, offers, attendance history, details and the linked tournament are preserved.",
      confirm: "Complete event",
    },
    cancelled: {
      title: "Cancel this event?",
      message: "The event becomes read-only and is kept in history. Participants, offers, attendance and the linked tournament are preserved; nothing is deleted.",
      confirm: "Cancel event",
    },
  } as const;

  const cancelNow = () => {
    if (!removeTargetId) return;
    const outcome = runCommand((current) =>
      cancelEventRegistration(current, { participantId: removeTargetId, reason: "Host cancelled registration." }, createCommandContext()),
    );
    if (outcome.status === "saved" || outcome.status === "unchanged") {
      setRemoveTargetId(null);
      setRemoveIssues([]);
      return;
    }
    setRemoveIssues(outcomeIssues(outcome));
  };

  const [nowMs] = useState(() => Date.now());
  const waitlist = waitlistOrder(detail.participants.map((row) => row.participant));
  const eventStart = new Date(`${event.date}T${event.startTime}`).getTime();
  const withinTwoHours = Number.isFinite(eventStart) && eventStart - nowMs < 2 * 60 * 60 * 1000;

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
              <span className="chip">{detail.confirmedCount} confirmed</span>
              {detail.offeredCount > 0 && <span className="chip coral">{detail.offeredCount} offer(s)</span>}
              {detail.waitlistedCount > 0 && <span className="chip">{detail.waitlistedCount} waitlisted</span>}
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
          <div><dt>Capacity</dt><dd>{detail.capacity ?? "Unlimited"}</dd></div>
          <div><dt>Registration opens</dt><dd>{formatTimestamp(event.registrationOpensAt)}</dd></div>
          <div><dt>Registration closes</dt><dd>{formatTimestamp(event.registrationClosesAt)}</dd></div>
          <div><dt>Linked tournament</dt><dd>{detail.linkedTournamentName ?? "None"}</dd></div>
          <div><dt>Description</dt><dd>{event.description.trim() || "None"}</dd></div>
          <div><dt>Notes</dt><dd>{event.notes.trim() || "None"}</dd></div>
          <div><dt>Created</dt><dd>{formatTimestamp(event.createdAt)}</dd></div>
          <div><dt>Last updated</dt><dd>{formatTimestamp(event.updatedAt)}</dd></div>
        </dl>
        <div className="rule-note">{detail.capacityNote}</div>
        {event.status === "completed" && (
          <div className="rule-note">
            <b>This event is completed and read-only.</b> Registration, offers and attendance history are preserved.
          </div>
        )}
        {event.status === "cancelled" && (
          <div className="rule-note">
            <b>This event was cancelled and is read-only.</b> Its records are preserved and nothing was deleted.
          </div>
        )}
      </section>

      {actionIssues.length > 0 && (
        <div className="dialog-error" role="alert" style={{ marginTop: 12 }}>
          {actionIssues.map((issue, index) => (
            <p key={`${issue.path}-${index}`}>{issue.message}</p>
          ))}
        </div>
      )}

      <div className="module-grid">
        <section className="card" aria-label="Event participants">
          <div className="card-head spread">
            <div style={{ minWidth: 0 }}>
              <div className="eyebrow">Participants</div>
              <h3 className="display card-title">
                {detail.participants.length} registration record{detail.participants.length === 1 ? "" : "s"}
              </h3>
            </div>
            <div className="row-actions">
              {editable && (
                <button
                  type="button"
                  className="btn btn-ghost sm"
                  onClick={() => setActionIssues(outcomeIssues(runCommand((current) => processEventWaitlist(current, { eventId: event.id }, createCommandContext()))))}
                >
                  Process waitlist
                </button>
              )}
              <button type="button" className="btn btn-primary sm" onClick={() => setAddOpen(true)} disabled={!editable}>
                <Plus size={14} /> Register
              </button>
            </div>
          </div>
          <div className="module-chips" style={{ padding: "0 22px 12px" }}>
            {(Object.keys(EVENT_REGISTRATION_LABEL) as Array<keyof typeof EVENT_REGISTRATION_LABEL>)
              .filter((status) => detail.registrationCounts[status] > 0)
              .map((status) => (
                <span className="chip" key={status}>
                  {EVENT_REGISTRATION_LABEL[status]} · {detail.registrationCounts[status]}
                </span>
              ))}
            {(Object.keys(EVENT_ATTENDANCE_LABEL) as Array<keyof typeof EVENT_ATTENDANCE_LABEL>)
              .filter((status) => status !== "not-recorded" && detail.attendanceCounts[status] > 0)
              .map((status) => (
                <span className="chip" key={`attendance-${status}`}>
                  {EVENT_ATTENDANCE_LABEL[status]} · {detail.attendanceCounts[status]}
                </span>
              ))}
          </div>
          {detail.participants.length === 0 ? (
            <p className="muted module-note" style={{ padding: "0 22px 18px" }}>No one is registered for this event yet.</p>
          ) : (
            <div className="list-stack">
              {detail.participants.map(({ participant, displayName, divisionName, isGuest }) => (
                <div className="list-row settings-row" key={participant.id}>
                  <span className="list-main">
                    <b>{displayName} {isGuest && <span className="chip" style={{ marginLeft: 6 }}>Guest</span>}</b>
                    <span className="muted">
                      {isGuest ? "Guest · no rating" : divisionName ?? "Unknown division"}
                      {participant.waitlistPosition !== null ? ` · waitlist #${participant.waitlistPosition}` : ""}
                    </span>
                  </span>
                  <span className="chip">{EVENT_REGISTRATION_LABEL[participant.registrationStatus]}</span>
                  <span className="chip">{EVENT_ATTENDANCE_LABEL[participant.attendanceStatus]}</span>
                  <div className="row-actions">
                    {participant.registrationStatus === "offered" && editable && (
                      <>
                        <button
                          type="button"
                          className="btn btn-primary sm"
                          onClick={() => setActionIssues(outcomeIssues(runCommand((current) => acceptEventOffer(current, { participantId: participant.id }, createCommandContext()))))}
                        >
                          Accept offer
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost sm"
                          onClick={() => setActionIssues(outcomeIssues(runCommand((current) => declineEventOffer(current, { participantId: participant.id }, createCommandContext()))))}
                        >
                          Decline
                        </button>
                      </>
                    )}
                    {participant.registrationStatus === "waitlisted" && editable && withinTwoHours && (
                      <button
                        type="button"
                        className="btn btn-primary sm"
                        onClick={() => setActionIssues(outcomeIssues(runCommand((current) => confirmWaitlistedParticipant(current, { participantId: participant.id }, createCommandContext()))))}
                      >
                        Confirm directly
                      </button>
                    )}
                    {participant.registrationStatus === "confirmed" && editable && (
                      <button type="button" className="btn btn-ghost sm" onClick={() => setStatusTargetId(participant.id)}>
                        Attendance
                      </button>
                    )}
                    {(participant.registrationStatus === "confirmed" ||
                      participant.registrationStatus === "waitlisted" ||
                      participant.registrationStatus === "offered") && editable && (
                      <button
                        type="button"
                        className="btn btn-ghost sm"
                        onClick={() => {
                          setRemoveIssues([]);
                          setRemoveTargetId(participant.id);
                        }}
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
          <p className="muted module-note" style={{ padding: "0 22px 18px" }}>
            Waitlist order: {waitlist.length === 0 ? "empty" : waitlist.map((participant) => `#${participant.waitlistPosition}`).join(", ")}.
            Offers reserve a place for two hours; only confirmed registrations consume capacity.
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
        <Dialog open onClose={() => setRemoveTargetId(null)} eyebrow="Participants" title="Cancel this registration?" ariaDescribedBy={removeMessageId}>
          <p id={removeMessageId} className="dialog-text">
            The registration is cancelled and its history is preserved. The freed place is processed through the
            promotion workflow, so the next waitlisted participant may receive an offer.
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
            <button type="button" className="btn btn-ghost" onClick={() => setRemoveTargetId(null)}>Keep registration</button>
            <button type="button" className="btn btn-danger" onClick={cancelNow}>Cancel registration</button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
