import { ArrowLeft, Pencil } from "lucide-react";
import type { EventDetailView } from "../../domain/projections/eventBoard";
import { EVENT_STATUS_LABEL, formatEventDate, formatTimestamp } from "./eventFormat";

export default function EventDetail({
  detail,
  onBack,
  onEdit,
}: {
  detail: EventDetailView;
  onBack: () => void;
  onEdit: () => void;
}) {
  const { event } = detail;
  const editable = event.status === "planned" || event.status === "active";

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
          {editable && (
            <button type="button" className="btn btn-ghost sm" onClick={onEdit}>
              <Pencil size={14} /> Edit event
            </button>
          )}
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
      </section>

      <div className="module-grid">
        <section className="card" aria-label="Event participants">
          <div className="card-head spread">
            <div style={{ minWidth: 0 }}>
              <div className="eyebrow">Participants</div>
              <h3 className="display card-title">{detail.participants.length} participant record{detail.participants.length === 1 ? "" : "s"}</h3>
            </div>
          </div>
          <div className="module-chips" style={{ padding: "0 22px 12px" }}>
            {(["registered", "checked-in", "late", "withdrawn", "no-show", "waitlisted"] as const)
              .filter((status) => detail.participantCounts[status] > 0)
              .map((status) => (
                <span className="chip" key={status}>
                  {status.replace(/-/g, " ")} · {detail.participantCounts[status]}
                </span>
              ))}
          </div>
          {detail.participants.length === 0 ? (
            <p className="muted module-note" style={{ padding: "0 22px 18px" }}>No participants are registered for this event yet.</p>
          ) : (
            <div className="list-stack">
              {detail.participants.map(({ participant, playerName, divisionName }) => (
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
            Registration and attendance are managed in a later phase. Capacity is informational only.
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
    </div>
  );
}
