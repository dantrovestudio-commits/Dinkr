import { useId, useState } from "react";
import { ArrowLeft, Lock, Pencil, Plus, Unlock, UserCog, UserPlus } from "lucide-react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { removeTournamentEntry, setTournamentRosterLock } from "../../domain/commands/tournaments";
import type { TournamentDetailView } from "../../domain/projections/tournamentBoard";
import type { ClubDatabase } from "../../domain/types";
import Dialog from "../Dialog";
import TournamentEntryDialog from "./TournamentEntryDialog";
import TournamentEntryOperationsDialog from "./TournamentEntryOperationsDialog";
import TournamentWalkInDialog from "./TournamentWalkInDialog";
import RoundRobinPanel from "./RoundRobinPanel";
import PoolPlayPanel from "./PoolPlayPanel";
import PoolQualificationCard from "./PoolQualificationCard";
import EliminationPanel from "./EliminationPanel";
import SwissPanel from "./SwissPanel";
import TournamentSchedulingCard from "./TournamentSchedulingCard";
import TournamentBracketView from "./TournamentBracketView";
import TournamentSnapshotsCard from "./TournamentSnapshotsCard";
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
  const [operationsEntryId, setOperationsEntryId] = useState<string | null>(null);
  const [walkInOpen, setWalkInOpen] = useState(false);
  const [lockOpen, setLockOpen] = useState(false);
  const [lockReason, setLockReason] = useState("");
  const [lockIssues, setLockIssues] = useState<CommandIssue[]>([]);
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

  const saveLock = () => {
    const outcome = runCommand((current) =>
      setTournamentRosterLock(
        current,
        { tournamentId: tournament.id, locked: tournament.rosterLockedAt === null, reason: lockReason },
        createCommandContext(),
      ),
    );
    if (outcome.status === "saved" || outcome.status === "unchanged") {
      setLockOpen(false);
      setLockIssues([]);
      return;
    }
    setLockIssues(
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
          <div className="row-actions">
            {tournament.status !== "completed" && tournament.status !== "cancelled" && (
              <button
                type="button"
                className="btn btn-ghost sm"
                onClick={() => { setLockOpen(true); setLockReason(""); setLockIssues([]); }}
              >
                {tournament.rosterLockedAt ? <Unlock size={14} /> : <Lock size={14} />}
                {tournament.rosterLockedAt ? "Unlock roster" : "Lock roster"}
              </button>
            )}
            {draft && (
              <button type="button" className="btn btn-ghost sm" onClick={onEdit}>
                <Pencil size={14} /> Edit tournament
              </button>
            )}
          </div>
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
        {tournament.tournamentFormat === "round-robin" && (
          <RoundRobinPanel db={db} detail={detail} runCommand={runCommand} />
        )}
        {tournament.tournamentFormat === "pool-play" && (
          <PoolPlayPanel db={db} detail={detail} runCommand={runCommand} />
        )}
        {tournament.tournamentFormat === "pool-play" && (
          <PoolQualificationCard db={db} detail={detail} runCommand={runCommand} />
        )}
        {(tournament.tournamentFormat === "single-elimination" ||
          tournament.tournamentFormat === "double-elimination") && (
          <EliminationPanel db={db} detail={detail} runCommand={runCommand} />
        )}
        {tournament.tournamentFormat === "swiss" && (
          <SwissPanel db={db} detail={detail} runCommand={runCommand} />
        )}
        <TournamentStandingsCard db={db} tournamentId={tournament.id} />
        <TournamentSchedulingCard db={db} tournamentId={tournament.id} runCommand={runCommand} />
        <TournamentBracketView db={db} tournamentId={tournament.id} />
        <TournamentSnapshotsCard db={db} tournamentId={tournament.id} runCommand={runCommand} />

        <section className="card" aria-label="Tournament entries">
          <div className="card-head spread">
            <div style={{ minWidth: 0 }}>
              <div className="eyebrow">Roster</div>
              <h3 className="display card-title">
                {detail.entryCount} entr{detail.entryCount === 1 ? "y" : "ies"} · {detail.seededCount} seeded · {detail.unseededCount} unseeded
              </h3>
            </div>
            <div className="row-actions">
              <button type="button" className="btn btn-ghost sm" onClick={() => setWalkInOpen(true)}>
                <UserPlus size={14} /> Walk-in
              </button>
              <button type="button" className="btn btn-primary sm" disabled={!draft} onClick={() => setEntryTarget({ entry: null })}>
                <Plus size={14} /> Add entry
              </button>
            </div>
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
                  <span className="chip">{entry.status}</span>
                  <div className="row-actions">
                    <button type="button" className="btn btn-ghost sm" onClick={() => setOperationsEntryId(entry.id)}>
                      <UserCog size={14} /> Manage
                    </button>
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

        <section className="card card-pad" aria-label="Tournament implementation status">
          <div className="eyebrow">Status</div>
          <h3 className="display card-title">Implemented and remaining</h3>
          <ul className="plain-list">
            <li><b>Implemented</b> — deterministic seeding/draw, pool play, Round Robin, single and double elimination with the mandatory Grand Final Reset, the optional consolation path, and Swiss rounds with explicit byes.</li>
            <li><b>Remaining</b> — competitive consequences for forfeits/withdrawals/walk-ins/disqualification, rest-aware scheduling with audited emergency overrides, snapshot pinning/retention/atomic restore, bracket visualization, and full E2E coverage.</li>
            <li><b>Corrections</b> — an upstream correction preserves every result version and flags dependent bracket matches for explicit host review; it never silently rebuilds the bracket.</li>
          </ul>
          <p className="muted module-note">
            Owner rules for §18.1–§18.13 are recorded in the addendum. A feature is never shown as complete just because a shell exists.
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

      {operationsEntryId &&
        (() => {
          const entry = detail.entries.find((row) => row.entry.id === operationsEntryId)?.entry ?? null;
          return entry ? (
            <TournamentEntryOperationsDialog
              db={db}
              tournament={tournament}
              entry={entry}
              runCommand={runCommand}
              onClose={() => setOperationsEntryId(null)}
            />
          ) : null;
        })()}

      {walkInOpen && (
        <TournamentWalkInDialog
          db={db}
          tournament={tournament}
          runCommand={runCommand}
          onClose={() => setWalkInOpen(false)}
        />
      )}

      {lockOpen && (
        <Dialog
          open
          onClose={() => setLockOpen(false)}
          eyebrow="Roster"
          title={tournament.rosterLockedAt ? "Unlock the roster?" : "Lock the roster?"}
        >
          <p className="dialog-text">
            {tournament.rosterLockedAt
              ? "Unlocking allows entry additions, edits, removals and walk-ins again. Operations that are already allowed on a locked roster (status changes, replacements, disqualifications) are not affected."
              : "Locking blocks entry additions, edits, removals and walk-ins. Status changes, replacements and disqualifications stay available through their audited workflows, as the PRD requires for operations on a locked roster."}
          </p>
          <div className="field">
            <label htmlFor="roster-lock-reason">Reason (optional)</label>
            <input id="roster-lock-reason" value={lockReason} onChange={(event) => setLockReason(event.target.value)} />
          </div>
          {lockIssues.length > 0 && (
            <div className="dialog-error" role="alert">
              {lockIssues.map((issue, index) => <p key={`${issue.path}-${index}`}>{issue.message}</p>)}
            </div>
          )}
          <div className="dialog-actions">
            <span className="dialog-spacer" />
            <button type="button" className="btn btn-ghost" onClick={() => setLockOpen(false)}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={saveLock}>
              {tournament.rosterLockedAt ? "Unlock roster" : "Lock roster"}
            </button>
          </div>
        </Dialog>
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
