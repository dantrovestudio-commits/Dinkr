import { useState } from "react";
import { ArrowLeft, Play, Plus } from "lucide-react";
import type { RunCommand } from "../../app/executeCommand";
import { deriveSessionDetail, deriveSessionList } from "../../domain/projections/sessionBoard";
import type { ClubDatabase, OpenPlaySession } from "../../domain/types";
import SessionDetail from "./SessionDetail";
import SessionFormDialog from "./SessionFormDialog";
import { formatSessionDate, formatTimeRange, sessionDateParts } from "./sessionFormat";

const STATUS_LABEL: Record<OpenPlaySession["status"], string> = {
  planned: "Planned",
  active: "Active",
  completed: "Completed",
  cancelled: "Cancelled",
};

export default function OpenPlayPage({
  db,
  runCommand,
  selectedSessionId,
  onSelectSession,
}: {
  db: ClubDatabase;
  runCommand: RunCommand;
  selectedSessionId: string | null;
  onSelectSession: (sessionId: string | null) => void;
}) {
  const [form, setForm] = useState<{ session: OpenPlaySession | null } | null>(null);
  const sessions = deriveSessionList(db);
  const detail = selectedSessionId ? deriveSessionDetail(db, selectedSessionId) : null;
  const activeCount = sessions.filter((row) => row.session.status === "active").length;
  const pausedCount = sessions.filter((row) => row.paused).length;

  return (
    <div className="view-enter">
      <header className="card card-pad module-head">
        <div className="eyebrow">Module · Open Play</div>
        <h1 className="display module-title">Open Play</h1>
        <p className="muted module-intro">
          Host-operated one-time sessions with explicit scoring rules. Attendance, court boards and live match queues
          arrive in later M5 phases; automatic matchmaking stays blocked until §18.2 is approved.
        </p>
        <div className="module-chips">
          <span className="chip lime"><Play size={13} /> {sessions.length} session{sessions.length === 1 ? "" : "s"}</span>
          <span className="chip">{activeCount} active</span>
          <span className="chip">{pausedCount} paused</span>
        </div>
      </header>

      {selectedSessionId ? (
        detail ? (
          <div style={{ marginTop: 18 }}>
            <SessionDetail
              detail={detail}
              db={db}
              runCommand={runCommand}
              onBack={() => onSelectSession(null)}
              onEdit={() => setForm({ session: detail.session })}
            />
          </div>
        ) : (
          <section className="card card-pad" aria-label="Session not found" style={{ marginTop: 18 }}>
            <div className="eyebrow">Open Play</div>
            <h2 className="display card-title">Session not found</h2>
            <p className="muted module-note">
              This link does not match any stored Open Play session. It may have been mistyped, or the session was
              never created on this device.
            </p>
            <button type="button" className="btn btn-primary" onClick={() => onSelectSession(null)}>
              <ArrowLeft size={15} /> Back to sessions
            </button>
          </section>
        )
      ) : (
        <section className="card" aria-label="Open Play sessions" style={{ marginTop: 18 }}>
          <div className="card-head spread">
            <div style={{ minWidth: 0 }}>
              <div className="eyebrow">Sessions</div>
              <h2 className="display card-title">One-time Open Play sessions</h2>
            </div>
            <button type="button" className="btn btn-primary sm" onClick={() => setForm({ session: null })}>
              <Plus size={14} /> New session
            </button>
          </div>

          {sessions.length === 0 ? (
            <div className="empty-block" role="status">
              <span className="empty-ico" aria-hidden><Play size={18} /></span>
              <div style={{ minWidth: 0 }}>
                <b className="display">No Open Play sessions stored yet</b>
                <p className="muted">
                  Create a one-time session to configure courts, players and scoring. Nothing is pre-filled, and no
                  recurring sessions are generated automatically.
                </p>
              </div>
            </div>
          ) : (
            <div className="list-stack">
              {sessions.map((row) => {
                const parts = sessionDateParts(row.session.date);
                return (
                  <button
                    type="button"
                    className="list-row"
                    key={row.session.id}
                    onClick={() => onSelectSession(row.session.id)}
                    aria-label={`Open session ${row.session.name}`}
                  >
                    <span className="event-date compact">
                      <b>{parts.day}</b>
                      <span>{parts.month}</span>
                    </span>
                    <span className="list-main">
                      <b>{row.session.name}</b>
                      <span className="muted">
                        {formatSessionDate(row.session.date)} · {formatTimeRange(row.session.startTime, row.session.endTime)} ·{" "}
                        {row.venueName ?? "No venue"} · {row.session.format === "doubles" ? "Doubles" : "Singles"} ·{" "}
                        {row.participantCount} rostered
                      </span>
                    </span>
                    <span className={`chip ${row.session.status === "active" ? "lime" : ""}`}>
                      {STATUS_LABEL[row.session.status]}
                    </span>
                    {row.paused && <span className="chip">Paused</span>}
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      {form && (
        <SessionFormDialog
          db={db}
          session={form.session}
          runCommand={runCommand}
          onClose={() => setForm(null)}
          onCreated={(sessionId) => onSelectSession(sessionId)}
        />
      )}
    </div>
  );
}
