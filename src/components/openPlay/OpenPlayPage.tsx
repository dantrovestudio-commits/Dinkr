import { useState } from "react";
import { ArrowLeft, Play, Plus, Search } from "lucide-react";
import type { RunCommand } from "../../app/executeCommand";
import { deriveSessionDetail, deriveSessionList } from "../../domain/projections/sessionBoard";
import type { ClubDatabase, OpenPlaySession } from "../../domain/types";
import SessionDetail from "./SessionDetail";
import SessionFormDialog from "./SessionFormDialog";
import OpenPlaySeriesCard from "./OpenPlaySeriesCard";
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
  const [statusFilter, setStatusFilter] = useState<"all" | OpenPlaySession["status"]>("all");
  const [query, setQuery] = useState("");
  const sessions = deriveSessionList(db);
  const filteredSessions = sessions.filter((row) => {
    const matchesStatus = statusFilter === "all" || row.session.status === statusFilter;
    const needle = query.trim().toLowerCase();
    const matchesQuery =
      needle.length === 0 ||
      row.session.name.toLowerCase().includes(needle) ||
      (row.venueName ?? "").toLowerCase().includes(needle);
    return matchesStatus && matchesQuery;
  });
  const detail = selectedSessionId ? deriveSessionDetail(db, selectedSessionId) : null;
  const activeCount = sessions.filter((row) => row.session.status === "active").length;
  const pausedCount = sessions.filter((row) => row.paused).length;
  const statusCount = (status: "all" | OpenPlaySession["status"]) =>
    status === "all" ? sessions.length : sessions.filter((row) => row.session.status === status).length;

  return (
    <div className="view-enter">
      <header className="card card-pad module-head">
        <div className="eyebrow">Module · Open Play</div>
        <h1 className="display module-title">Open Play</h1>
        <p className="muted module-intro">
          Host-operated one-time sessions with explicit scoring rules. Rostering, attendance, court boards, match queues
          and automatic matchmaking are built in; the host confirms every pairing and result.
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

          <div className="player-toolbar">
            <div className="field">
              <label htmlFor="session-search">Search</label>
              <div className="search-box">
                <Search size={16} aria-hidden />
                <input
                  id="session-search"
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search sessions by name or venue"
                />
              </div>
            </div>
          </div>
          <div className="filter-row" style={{ padding: "0 22px 14px" }}>
            {(["all", "planned", "active", "completed", "cancelled"] as const).map((status) => (
              <button
                key={status}
                type="button"
                className={`filter-chip ${statusFilter === status ? "active" : ""}`}
                onClick={() => setStatusFilter(status)}
              >
                {status === "all" ? "All" : STATUS_LABEL[status]} ({statusCount(status)})
              </button>
            ))}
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
          ) : filteredSessions.length === 0 ? (
            <div className="empty-block" role="status">
              <span className="empty-ico" aria-hidden><Play size={18} /></span>
              <div style={{ minWidth: 0 }}>
                <b className="display">No sessions match these filters</b>
                <p className="muted">Try a different status or search, or clear both to see every session.</p>
                <button
                  type="button"
                  className="btn btn-ghost sm"
                  style={{ marginTop: 8 }}
                  onClick={() => { setStatusFilter("all"); setQuery(""); }}
                >
                  Clear filters
                </button>
              </div>
            </div>
          ) : (
            <div className="list-stack">
              {filteredSessions.map((row) => {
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

      <OpenPlaySeriesCard db={db} runCommand={runCommand} onOpenSeriesOccurrence={onSelectSession} />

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
