import { useState } from "react";
import { ArrowLeft, Plus, Swords } from "lucide-react";
import type { RunCommand } from "../../app/executeCommand";
import { deriveTournamentDetail, deriveTournamentList } from "../../domain/projections/tournamentBoard";
import type { ClubDatabase, Tournament } from "../../domain/types";
import TournamentDetail from "./TournamentDetail";
import TournamentFormDialog from "./TournamentFormDialog";
import {
  ENTRY_MODE_LABEL,
  TOURNAMENT_FORMAT_LABEL,
  TOURNAMENT_STATUS_LABEL,
  formatTournamentDate,
  tournamentDateParts,
} from "./tournamentFormat";

export default function TournamentsPage({
  db,
  runCommand,
  selectedTournamentId,
  onSelectTournament,
}: {
  db: ClubDatabase;
  runCommand: RunCommand;
  selectedTournamentId: string | null;
  onSelectTournament: (tournamentId: string | null) => void;
}) {
  const [form, setForm] = useState<{ tournament: Tournament | null } | null>(null);
  const rows = deriveTournamentList(db);
  const detail = selectedTournamentId ? deriveTournamentDetail(db, selectedTournamentId) : null;
  const draftCount = rows.filter((row) => row.tournament.status === "draft").length;

  return (
    <div className="view-enter">
      <header className="card card-pad module-head">
        <div className="eyebrow">Module · Tournaments</div>
        <h1 className="display module-title">Tournaments</h1>
        <p className="muted module-intro">
          Tournament setup, rosters and manual seeds. Fixtures, brackets, standings and scheduling stay blocked until
          the corresponding PRD §18 rules are approved.
        </p>
        <div className="module-chips">
          <span className="chip lime"><Swords size={13} /> {rows.length} stored</span>
          <span className="chip">{draftCount} drafts</span>
          <span className="chip">{db.tournamentEntries.length} entries</span>
        </div>
      </header>

      {selectedTournamentId ? (
        detail ? (
          <div style={{ marginTop: 18 }}>
            <TournamentDetail
              db={db}
              detail={detail}
              runCommand={runCommand}
              onBack={() => onSelectTournament(null)}
              onEdit={() => setForm({ tournament: detail.tournament })}
            />
          </div>
        ) : (
          <section className="card card-pad" aria-label="Tournament not found" style={{ marginTop: 18 }}>
            <div className="eyebrow">Tournaments</div>
            <h2 className="display card-title">Tournament not found</h2>
            <p className="muted module-note">
              This link does not match any stored tournament. It may have been mistyped, or the tournament was never
              created on this device.
            </p>
            <button type="button" className="btn btn-primary" onClick={() => onSelectTournament(null)}>
              <ArrowLeft size={15} /> Back to tournaments
            </button>
          </section>
        )
      ) : (
        <section className="card" aria-label="Stored tournaments" style={{ marginTop: 18 }}>
          <div className="card-head spread">
            <div style={{ minWidth: 0 }}>
              <div className="eyebrow">Tournaments</div>
              <h2 className="display card-title">All stored tournaments</h2>
            </div>
            <button type="button" className="btn btn-primary sm" onClick={() => setForm({ tournament: null })}>
              <Plus size={14} /> New tournament
            </button>
          </div>

          {rows.length === 0 ? (
            <div className="empty-block" role="status">
              <span className="empty-ico" aria-hidden><Swords size={18} /></span>
              <div style={{ minWidth: 0 }}>
                <b className="display">No tournaments stored yet</b>
                <p className="muted">
                  Create a draft tournament with its venue, courts, format and roster. Nothing is pre-filled.
                </p>
              </div>
            </div>
          ) : (
            <div className="list-stack">
              {rows.map((row) => {
                const parts = tournamentDateParts(row.tournament.date);
                return (
                  <button
                    type="button"
                    className="list-row"
                    key={row.tournament.id}
                    onClick={() => onSelectTournament(row.tournament.id)}
                    aria-label={`Open tournament ${row.tournament.name}`}
                  >
                    <span className="event-date compact">
                      <b>{parts.day}</b>
                      <span>{parts.month}</span>
                    </span>
                    <span className="list-main">
                      <b>{row.tournament.name}</b>
                      <span className="muted">
                        {formatTournamentDate(row.tournament.date)} · {row.tournament.startTime} ·{" "}
                        {row.venueName ?? "No venue"} · {TOURNAMENT_FORMAT_LABEL[row.tournament.tournamentFormat]} ·{" "}
                        {ENTRY_MODE_LABEL[row.tournament.entryMode]} · {row.entryCount} entr{row.entryCount === 1 ? "y" : "ies"} (
                        {row.seededCount} seeded)
                        {row.linkedEventNames.length > 0 ? ` · ${row.linkedEventNames.join(", ")}` : ""}
                      </span>
                    </span>
                    <span className={`chip ${row.tournament.status === "in-progress" ? "lime" : ""}`}>
                      {TOURNAMENT_STATUS_LABEL[row.tournament.status]}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      {form && (
        <TournamentFormDialog
          db={db}
          tournament={form.tournament}
          runCommand={runCommand}
          onClose={() => setForm(null)}
          onCreated={(tournamentId) => onSelectTournament(tournamentId)}
        />
      )}
    </div>
  );
}
