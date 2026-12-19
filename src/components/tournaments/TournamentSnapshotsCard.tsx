import { useState } from "react";
import { ArchiveRestore, Pin, PinOff, Trash2 } from "lucide-react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import {
  deleteTournamentSnapshot,
  previewTournamentSnapshot,
  pruneTournamentSnapshots,
  restoreTournamentSnapshot,
  setTournamentSnapshotPinned,
  tournamentSnapshotProtection,
  type TournamentSnapshotPreview,
} from "../../domain/commands/tournaments";
import type { ClubDatabase, ID, TournamentSnapshot } from "../../domain/types";
import Dialog from "../Dialog";

/**
 * Snapshot inspection and recovery for one tournament (SN-1–SN-3). Protected
 * snapshots cannot be deleted; a restore always preserves the pre-restore state
 * as a new recovery snapshot.
 */
export default function TournamentSnapshotsCard({
  db,
  tournamentId,
  runCommand,
}: {
  db: ClubDatabase;
  tournamentId: ID;
  runCommand: RunCommand;
}) {
  const [issues, setIssues] = useState<CommandIssue[]>([]);
  const [preview, setPreview] = useState<TournamentSnapshotPreview | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<TournamentSnapshot | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TournamentSnapshot | null>(null);
  const snapshots = db.tournamentSnapshots
    .filter((snapshot) => snapshot.tournamentId === tournamentId)
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp) || b.id.localeCompare(a.id));
  const [now] = useState(() => new Date().toISOString());

  const report = (outcome: ReturnType<RunCommand>) => {
    if (outcome.status === "saved" || outcome.status === "unchanged") {
      setIssues([]);
      setRestoreTarget(null);
      setDeleteTarget(null);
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

  const togglePin = (snapshot: TournamentSnapshot) => {
    report(
      runCommand((current) =>
        setTournamentSnapshotPinned(current, { snapshotId: snapshot.id, pinned: !snapshot.pinned }, createCommandContext()),
      ),
    );
  };

  const prune = () => {
    report(runCommand((current) => pruneTournamentSnapshots(current, { tournamentId }, createCommandContext())));
  };

  const restore = (snapshot: TournamentSnapshot) => {
    report(
      runCommand((current) =>
        restoreTournamentSnapshot(current, { snapshotId: snapshot.id, confirm: true }, createCommandContext()),
      ),
    );
  };

  const remove = (snapshot: TournamentSnapshot) => {
    report(
      runCommand((current) =>
        deleteTournamentSnapshot(current, { snapshotId: snapshot.id, confirm: true }, createCommandContext()),
      ),
    );
  };

  return (
    <section className="card" aria-label="Tournament snapshots">
      <div className="card-head spread">
        <div style={{ minWidth: 0 }}>
          <div className="eyebrow">Recovery</div>
          <h3 className="display card-title">Snapshots</h3>
        </div>
        <span className="chip">{snapshots.length}</span>
      </div>

      {issues.length > 0 && (
        <div className="dialog-error" role="alert" style={{ margin: "0 22px 12px" }}>
          {issues.map((issue, index) => <p key={`${issue.path}-${index}`}>{issue.message}</p>)}
        </div>
      )}

      {snapshots.length === 0 ? (
        <p className="muted module-note" style={{ padding: "0 22px 18px" }}>
          No snapshots yet. A snapshot is saved automatically before a bracket regeneration, pool rebuild or other
          protected operation.
        </p>
      ) : (
        <>
          <div className="list-stack">
            {snapshots.map((snapshot) => {
              const protection = tournamentSnapshotProtection(db, snapshot, now);
              return (
                <div className="list-row settings-row" key={snapshot.id}>
                  <span className="list-main">
                    <b>{snapshot.reason}</b>
                    <span className="muted">
                      {new Date(snapshot.timestamp).toLocaleString()} · {snapshot.operation}
                      {snapshot.pinned ? " · pinned" : ""}
                      {snapshot.knownGood ? " · known good" : ""}
                      {protection.protected && !snapshot.pinned && !snapshot.knownGood ? " · retained" : ""}
                    </span>
                  </span>
                  <div className="row-actions">
                    <button type="button" className="btn btn-ghost sm" onClick={() => togglePin(snapshot)}>
                      {snapshot.pinned ? <PinOff size={13} /> : <Pin size={13} />}
                      {snapshot.pinned ? "Unpin" : "Pin"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost sm"
                      onClick={() => setPreview(previewTournamentSnapshot(db, snapshot.id))}
                    >
                      Preview
                    </button>
                    <button type="button" className="btn btn-primary sm" onClick={() => setRestoreTarget(snapshot)}>
                      <ArchiveRestore size={13} /> Restore
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost sm"
                      disabled={protection.protected}
                      title={protection.reason ?? undefined}
                      onClick={() => setDeleteTarget(snapshot)}
                    >
                      <Trash2 size={13} /> Delete
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          <div style={{ padding: "12px 22px 16px" }}>
            <button type="button" className="btn btn-ghost sm" onClick={prune}>
              Prune eligible snapshots
            </button>
            <span className="muted" style={{ fontSize: 12.5, marginLeft: 10 }}>
              Keeps the latest 50, the latest 10, everything under 180 days, pinned and known-good snapshots.
            </span>
          </div>
        </>
      )}

      {preview && (
        <Dialog open onClose={() => setPreview(null)} eyebrow="Snapshot preview" title={preview.tournamentName}>
          <div className="dialog-text">
            <p>{preview.snapshot.reason} · {new Date(preview.snapshot.timestamp).toLocaleString()}</p>
            <ul className="plain-list">
              <li>{preview.entries} entr{preview.entries === 1 ? "y" : "ies"}</li>
              <li>{preview.pools} pool(s)</li>
              <li>{preview.matches} match(es)</li>
              <li>{preview.matchReferences} bracket reference(s)</li>
              <li>{preview.resultVersions} result version(s)</li>
            </ul>
            {preview.validationIssues.length > 0 ? (
              <div className="dialog-error" role="alert">
                {preview.validationIssues.map((issue, index) => <p key={index}>{issue}</p>)}
              </div>
            ) : (
              <p className="muted">The snapshot payload validates against the current schema.</p>
            )}
          </div>
          <div className="dialog-actions">
            <span className="dialog-spacer" />
            <button type="button" className="btn btn-ghost" onClick={() => setPreview(null)}>Close</button>
          </div>
        </Dialog>
      )}

      {restoreTarget && (
        <Dialog
          open
          onClose={() => setRestoreTarget(null)}
          eyebrow="Restore snapshot"
          title="Replace the current tournament state?"
        >
          <p className="dialog-text">
            The tournament is restored from <b>{restoreTarget.reason}</b>. Only tournament-owned records are
            replaced; players, settings and other tournaments remain. A recovery snapshot of the current state is
            saved first, and the restore is atomic.
          </p>
          <div className="dialog-actions">
            <span className="dialog-spacer" />
            <button type="button" className="btn btn-ghost" onClick={() => setRestoreTarget(null)}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={() => restore(restoreTarget)}>Restore</button>
          </div>
        </Dialog>
      )}

      {deleteTarget && (
        <Dialog
          open
          onClose={() => setDeleteTarget(null)}
          eyebrow="Delete snapshot"
          title="Delete this snapshot permanently?"
        >
          <p className="dialog-text">
            <b>{deleteTarget.reason}</b> will be removed. This cannot be undone. Protected snapshots are rejected
            by the domain command even if the dialog is reached.
          </p>
          <div className="dialog-actions">
            <span className="dialog-spacer" />
            <button type="button" className="btn btn-ghost" onClick={() => setDeleteTarget(null)}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={() => remove(deleteTarget)}>Delete</button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
