import { useState } from "react";
import { ArrowLeft, CalendarDays, Plus } from "lucide-react";
import type { RunCommand } from "../../app/executeCommand";
import { deriveEventDetail, deriveEventList } from "../../domain/projections/eventBoard";
import type { ClubDatabase, Event } from "../../domain/types";
import EventDetail from "./EventDetail";
import EventFormDialog from "./EventFormDialog";
import { EVENT_STATUS_LABEL, eventDateParts, formatEventDate } from "./eventFormat";

export default function EventsPage({
  db,
  runCommand,
  selectedEventId,
  onSelectEvent,
}: {
  db: ClubDatabase;
  runCommand: RunCommand;
  selectedEventId: string | null;
  onSelectEvent: (eventId: string | null) => void;
}) {
  const [form, setForm] = useState<{ event: Event | null } | null>(null);
  const rows = deriveEventList(db);
  const detail = selectedEventId ? deriveEventDetail(db, selectedEventId) : null;
  const upcoming = rows.filter((row) => row.upcoming).length;

  return (
    <div className="view-enter">
      <header className="card card-pad module-head">
        <div className="eyebrow">Module · Events</div>
        <h1 className="display module-title">Events</h1>
        <p className="muted module-intro">
          Club gatherings, friendly games, practice sessions, mini-tournaments and special events. Registration,
          attendance and capacity rules arrive in later phases.
        </p>
        <div className="module-chips">
          <span className="chip lime"><CalendarDays size={13} /> {rows.length} stored</span>
          <span className="chip">{upcoming} upcoming</span>
          <span className="chip">{db.eventParticipants.length} participant record{db.eventParticipants.length === 1 ? "" : "s"}</span>
        </div>
      </header>

      {selectedEventId ? (
        detail ? (
          <div style={{ marginTop: 18 }}>
            <EventDetail
              detail={detail}
              onBack={() => onSelectEvent(null)}
              onEdit={() => setForm({ event: detail.event })}
            />
          </div>
        ) : (
          <section className="card card-pad" aria-label="Event not found" style={{ marginTop: 18 }}>
            <div className="eyebrow">Events</div>
            <h2 className="display card-title">Event not found</h2>
            <p className="muted module-note">
              This link does not match any stored event. It may have been mistyped, or the event was never created on
              this device.
            </p>
            <button type="button" className="btn btn-primary" onClick={() => onSelectEvent(null)}>
              <ArrowLeft size={15} /> Back to events
            </button>
          </section>
        )
      ) : (
        <section className="card" aria-label="Stored events" style={{ marginTop: 18 }}>
          <div className="card-head spread">
            <div style={{ minWidth: 0 }}>
              <div className="eyebrow">Events</div>
              <h2 className="display card-title">All stored events</h2>
            </div>
            <button type="button" className="btn btn-primary sm" onClick={() => setForm({ event: null })}>
              <Plus size={14} /> New event
            </button>
          </div>

          {rows.length === 0 ? (
            <div className="empty-block" role="status">
              <span className="empty-ico" aria-hidden><CalendarDays size={18} /></span>
              <div style={{ minWidth: 0 }}>
                <b className="display">No events stored yet</b>
                <p className="muted">
                  Create a club gathering, practice session or mini-tournament. Nothing is pre-filled.
                </p>
              </div>
            </div>
          ) : (
            <div className="list-stack">
              {rows.map((row) => {
                const parts = eventDateParts(row.event.date);
                return (
                  <button
                    type="button"
                    className="list-row"
                    key={row.event.id}
                    onClick={() => onSelectEvent(row.event.id)}
                    aria-label={`Open event ${row.event.name}`}
                  >
                    <span className="event-date compact">
                      <b>{parts.day}</b>
                      <span>{parts.month}</span>
                    </span>
                    <span className="list-main">
                      <b>{row.event.name}</b>
                      <span className="muted">
                        {formatEventDate(row.event.date)} · {row.event.startTime}
                        {row.event.endTime ? `–${row.event.endTime}` : ""} · {row.venueName ?? "No venue"} ·{" "}
                        {row.participantCount} participant{row.participantCount === 1 ? "" : "s"}
                        {row.linkedTournamentName ? ` · ${row.linkedTournamentName}` : ""}
                      </span>
                    </span>
                    <span className={`chip ${row.event.status === "active" ? "lime" : ""}`}>
                      {EVENT_STATUS_LABEL[row.event.status]}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      {form && (
        <EventFormDialog
          db={db}
          event={form.event}
          runCommand={runCommand}
          onClose={() => setForm(null)}
          onCreated={(eventId) => onSelectEvent(eventId)}
        />
      )}
    </div>
  );
}
