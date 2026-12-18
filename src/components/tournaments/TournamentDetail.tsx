import { useId, useState } from "react";
import { ArrowLeft, Pencil, Plus } from "lucide-react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { removeTournamentEntry } from "../../domain/commands/tournaments";
import type { TournamentDetailView } from "../../domain/projections/tournamentBoard";
import type { ClubDatabase } from "../../domain/types";
import Dialog from "../Dialog";
import TournamentEntryDialog from "./TournamentEntryDialog";
import RoundRobinPanel from "./RoundRobinPanel";
import TournamentSchedulingCard from "./TournamentSchedulingCard";
import TournamentStandingsCard from "./TournamentStandingsCard";
import {
  ENTRY_MODE_LABEL,
  TOURNAMENT_FORMAT_LABEL,
  TOURNAMENT_STATUS_LABEL,
  formatTimestamp,
  formatTournamentDate,
} from "./tournamentFormat";

export default function TournamentDetail({
  db,
  detail,
  runCommand,
  onBack,
  onEdit,
}: {
  db: ClubDatabase;
  detail: TournamentDetailView;
  runCommand: RunCommand;
  onBack: () => void;
  onEdit: () => void;
}) {
  const { tournament } = detail;
  const draft = tournament.status === "draft";
  const [entryTarget, setEntryTarget] = useState<{ entry: TournamentDetailView["entries"][number]["entry"] | null } | null>(null);
  const [removeTarget, setRemoveTarget] = useState<string | null>(null);
  const [removeIssues, setRemoveIssues] = useState<CommandIssue[]>([]);
  const removeMessageId = useId();

  const removeNow = () => {
    if (!removeTarget) return;
    const outcome = runCommand((current) =>
      removeTournamentEntry(current, { entryId: removeTarget }, createCommandContext()),
    );
    if (outcome.status === "saved" || outcome.status === "unchanged") {
      setRemoveTarget(null);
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
          <ArrowLeft size={15} /> All tournaments
        </button>
      </div>

      <section className="card card-pad" aria-label="Tournament details">
        <div className="spread" style={{ alignItems: "flex-start" }}>
          <div style={{ minWidth: 0 }}>
            <div className="eyebrow">Tournament</div>
            <h2 className="display card-title">{tournament.name}</h2>
            <div className="module-chips">
              <span className={`chip ${tournament.status === "in-progress" ? "lime" : ""}`}>
                {TOURNAMENT_STATUS_LABEL[tournament.status]}
              </span>
              <span className="chip">{tournament.format === "doubles" ? "Doubles" : "Singles"}</span>
              <span className="chip">{ENTRY_MODE_LABEL[tournament.entryMode]}</span>
              <span className="chip">{TOURNAMENT_FORMAT_LABEL[tournament.tournamentFormat]}</span>
            </div>
          </div>
          {draft && (
            <button type="button" className="btn btn-ghost sm" onClick={onEdit}>
              <Pencil size={14} /> Edit tournament
            </button>
          )}
        </div>

        <dl className="kv-list">
          <div><dt>Date</dt><dd>{formatTournamentDate(tournament.date)}</dd></div>
          <div><dt>Start time</dt><dd>{tournament.startTime}</dd></div>
          <div><dt>Venue</dt><dd>{detail.venueName ?? "Not assigned"}</dd></div>
          <div><dt>Courts</dt><dd>{detail.courts.length === 0 ? "None selected" : detail.courts.map((court) => court.name).join(", ")}</dd></div>
          <div><dt>Match format</dt><dd>{tournament.format === "doubles" ? "Doubles" : "Singles"}</dd></div>
          <div><dt>Tournament format</dt><dd>{TOURNAMENT_FORMAT_LABEL[tournament.tournamentFormat]}</dd></div>
          <div><dt>Entry mode</dt><dd>{ENTRY_MODE_LABEL[tournament.entryMode]}</dd></div>
          <div>
            <dt>Scoring</dt>
            <dd>
              {tournament.scoringSnapshot
                ? `Target ${tournament.scoringSnapshot.targetScore} · Best of ${tournament.scoringSnapshot.bestOf} · ${tournament.scoringSnapshot.winByTwo ? "Win by 2" : "No win by 2"}`
                : "Not configured (§18.3)"}
            </dd>
          </div>
          <div><dt>Roster lock</dt><dd>{tournament.rosterLockedAt ? formatTimestamp(tournament.rosterLockedAt) : "Not locked"}</dd></div>
          <div><dt>Notes</dt><dd>{tournament.notes.trim() || "None"}</dd></div>
          <div><dt>Created</dt><dd>{formatTimestamp(tournament.createdAt)}</dd></div>
          <div><dt>Last updated</dt><dd>{formatTimestamp(tournament.updatedAt)}</dd></div>
        </dl>
      </section>

      <div className="module-grid">
        <RoundRobinPanel db={db} detail={detail} runCommand={runCommand} />
        <TournamentStandingsCard db={db} tournamentId={tournament.id} />
        <TournamentSchedulingCard db={db} tournamentId={tournament.id} runCommand={runCommand} />

        <section className="card" aria-label="Tournament entries">
          <div className="card-head spread">
            <div style={{ minWidth: 0 }}>
              <div className="eyebrow">Roster</div>
              <h3 className="display card-title">
                {detail.entryCount} entr{detail.entryCount === 1 ? "y" : "ies"} · {detail.seededCount} seeded · {detail.unseededCount} unseeded
              </h3>
            </div>
            <button type="button" className="btn btn-primary sm" disabled={!draft} onClick={() => setEntryTarget({ entry: null })}>
              <Plus size={14} /> Add entry
            </button>
          </div>
          {detail.entries.length === 0 ? (
            <p className="muted module-note" style={{ padding: "0 22px 18px" }}>
              No entries yet. Add singles entries or fixed doubles teams while the tournament is a draft.
            </p>
          ) : (
            <div className="list-stack">
              {detail.entries.map(({ entry, playerNames, seeded }) => (
                <div className="list-row settings-row" key={entry.id}>
                  <span className={`chip ${seeded ? "lime" : ""}`}>{seeded ? `Seed ${entry.seed}` : "Unseeded"}</span>
                  <span className="list-main">
                    <b>{entry.name}</b>
                    <span className="muted">{playerNames.join(" & ")}</span>
                  </span>
                  <div className="row-actions">
                    <button type="button" className="btn btn-ghost sm" disabled={!draft} onClick={() => setEntryTarget({ entry })}>
                      Edit
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost sm"
                      disabled={!draft}
                      onClick={() => {
                        setRemoveIssues([]);
                        setRemoveTarget(entry.id);
                      }}
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="card card-pad" aria-label="Linked events">
          <div className="eyebrow">Events</div>
          <h3 className="display card-title">Linked events</h3>
          {detail.linkedEvents.length === 0 ? (
            <p className="muted module-note">No events are linked to this tournament.</p>
          ) : (
            <div className="list-stack">
              {detail.linkedEvents.map((event) => (
                <div className="list-row static" key={event.id}>
                  <span className="list-main">
                    <b>{event.name}</b>
                    <span className="muted">{formatTournamentDate(event.date)} · {event.status}</span>
                  </span>
                </div>
              ))}
            </div>
          )}
          <p className="muted module-note">
            Links are managed from tournament setup or the Events module. No matches, attendance or ratings are changed.
          </p>
        </section>

        <section className="card card-pad" aria-label="Blocked tournament generation">
          <div className="eyebrow">Release gates</div>
          <h3 className="display card-title">Not generated in this build</h3>
          <ul className="plain-list">
            <li><b>Seeding &amp; pools</b> — §18.5: no automatic seeding, pool distribution, sizes, qualifiers or byes.</li>
            <li><b>Double elimination</b> — §18.6: grand-final reset policy unresolved.</li>
            <li><b>Consolation</b> — §18.7: structure and eligibility unresolved.</li>
            <li><b>Swiss</b> — §18.8: rounds, pairings, byes and scoring unresolved.</li>
            <li><b>Operations</b> — §18.9: forfeits, withdrawals, replacements and bracket consequences unresolved.</li>
            <li><b>Scheduling</b> — §18.10: rest guarantees unresolved.</li>
          </ul>
          <p className="muted module-note">
            No fixtures, brackets, standings or schedule are generated. Manual seeds are host-assigned only.
            {detail.poolCount > 0 || detail.matches.length > 0
              ? ` Stored data: ${detail.poolCount} pool(s), ${detail.matches.length} linked match(es).`
              : ""}
          </p>
        </section>
      </div>

      {entryTarget && (
        <TournamentEntryDialog
          db={db}
          tournament={tournament}
          entry={entryTarget.entry}
          runCommand={runCommand}
          onClose={() => setEntryTarget(null)}
        />
      )}

      {removeTarget && (
        <Dialog
          open
          onClose={() => setRemoveTarget(null)}
          eyebrow="Roster"
          title="Remove this entry?"
          ariaDescribedBy={removeMessageId}
        >
          <p id={removeMessageId} className="dialog-text">
            The draft entry is removed from this tournament. Club player records are not changed.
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
            <button type="button" className="btn btn-ghost" onClick={() => setRemoveTarget(null)}>Cancel</button>
            <button type="button" className="btn btn-danger" onClick={removeNow}>Remove entry</button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
