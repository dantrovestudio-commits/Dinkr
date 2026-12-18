import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import {
  CalendarDays,
  CheckCircle2,
  Home,
  Play,
  Settings as SettingsIcon,
  ShieldCheck,
  Swords,
  TriangleAlert,
  Trophy,
  Users,
  X,
} from "lucide-react";
import Dashboard from "./components/Dashboard";
import Dialog from "./components/Dialog";
import LiveSession from "./components/LiveSession";
import TournamentsPage from "./components/tournaments/TournamentsPage";
import EventsPage from "./components/events/EventsPage";
import RatingsPage from "./components/ratings/RatingsPage";
import OpenPlayPage from "./components/openPlay/OpenPlayPage";
import PlayersPage from "./components/players/PlayersPage";
import RecoveryScreen from "./components/RecoveryScreen";
import ResumeMatchBanner from "./components/ResumeMatchBanner";
import SettingsPage from "./components/settings/SettingsPage";
import UpdatePrompt from "./components/UpdatePrompt";
import { CommandState } from "./app/commandState";
import type { CommandResult } from "./domain/commands/result";
import type { ClubDatabase } from "./domain/types";
import type { ExecuteOutcome } from "./app/executeCommand";
import { MODULE_ROUTES, type ModuleRoute, useHashRoute } from "./hooks/useHashRoute";
import {
  applyClubBackup,
  CLUB_DB_KEY,
  createClubBackup,
  loadClubState,
  recoverToEmptyClubDatabase,
  saveClubDatabase,
  summarizeClubBackup,
  validateClubBackup,
  type ClubBackupV2,
  type ClubLoadResult,
  type RecoveryResult,
} from "./storage/clubDb";
import { preserveUnreadableLegacyLive, retireLegacyLiveSnapshot } from "./storage/legacyLive";
import { hasLiveMatchRaw, loadLiveMatch, type StoredLiveMatch } from "./storage";

type DataState = "new" | "stored" | "restored" | "recovered";

type ClubState =
  | {
      kind: "ready";
      db: ClubDatabase;
      source: DataState;
      persistedSave: boolean;
      saveWarning?: string;
    }
  | {
      kind: "corrupt";
      raw: string;
      issues: string[];
      rescueKey: string | null;
      rescueSaved: boolean;
      rescueError?: string;
    }
  | { kind: "unsupported"; schemaVersion: number; raw: string }
  | { kind: "unavailable"; error: string };

type Notice = { kind: "restored" | "recovered" | "warning"; text: string };

type RestoreDialogState =
  | { kind: "confirm"; backup: ClubBackupV2 }
  | { kind: "error"; message: string }
  | null;

interface Toast {
  id: string;
  msg: string;
  tone: "ok" | "error";
}

const NAV_ICONS: Record<ModuleRoute, typeof Home> = {
  dashboard: Home,
  players: Users,
  "open-play": Play,
  ratings: Trophy,
  events: CalendarDays,
  tournaments: Swords,
  settings: SettingsIcon,
};

function toClubState(result: ClubLoadResult): ClubState {
  switch (result.status) {
    case "ok":
      return {
        kind: "ready",
        db: result.db,
        source: result.source === "new" ? "new" : "stored",
        persistedSave: result.persisted,
        saveWarning: result.warning,
      };
    case "corrupt":
      return {
        kind: "corrupt",
        raw: result.raw,
        issues: result.issues,
        rescueKey: result.rescueKey,
        rescueSaved: result.rescueSaved,
        rescueError: result.rescueError,
      };
    case "unsupported":
      return { kind: "unsupported", schemaVersion: result.schemaVersion, raw: result.raw };
    case "unavailable":
      return { kind: "unavailable", error: result.error };
  }
}

function stampForFile(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
}

function downloadText(text: string, filename: string, type: string) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function App() {
  const { route, params, navigate } = useHashRoute();

  const [initial] = useState(() => {
    const loaded = toClubState(loadClubState());
    let raw: string | null = null;
    try {
      raw = typeof localStorage === "undefined" ? null : localStorage.getItem(CLUB_DB_KEY);
    } catch {
      raw = null;
    }
    return { loaded, raw };
  });
  const [club, setClub] = useState<ClubState>(initial.loaded);
  // Single authoritative command state: database and expected-raw baseline move
  // together, so stale callbacks can never mix an old database with a new baseline.
  const [commandState] = useState(
    () =>
      new CommandState(
        initial.loaded.kind === "ready" ? { db: initial.loaded.db, baselineRaw: initial.raw } : null,
      ),
  );
  const [notice, setNotice] = useState<Notice | null>(() =>
    initial.loaded.kind === "ready" && initial.loaded.saveWarning
      ? { kind: "warning", text: initial.loaded.saveWarning }
      : null,
  );
  const [restoreDialog, setRestoreDialog] = useState<RestoreDialogState>(null);
  const restoreCancelRef = useRef<HTMLButtonElement>(null);

  const [legacy, setLegacy] = useState<{ snapshot: StoredLiveMatch | null; rawPresent: boolean }>(() => ({
    snapshot: loadLiveMatch(),
    rawPresent: hasLiveMatchRaw(),
  }));
  // Keeps the resumed legacy session mounted even after its snapshot is
  // retired on finish, so the user can read the summary and leave deliberately.
  const [activeLegacy, setActiveLegacy] = useState<StoredLiveMatch | null>(() =>
    route === "live" ? loadLiveMatch() : null,
  );
  const legacyDiscardUnreadable = legacy.rawPresent && !legacy.snapshot;
  const [legacyDiscardOpen, setLegacyDiscardOpen] = useState(false);

  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastTimers = useRef<number[]>([]);

  const refreshLegacy = useCallback(() => {
    setLegacy({ snapshot: loadLiveMatch(), rawPresent: hasLiveMatchRaw() });
  }, []);

  const toast = useCallback((msg: string, tone: "ok" | "error" = "ok") => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setToasts((current) => [...current.slice(-2), { id, msg, tone }]);
    const timer = window.setTimeout(() => {
      setToasts((current) => current.filter((item) => item.id !== id));
    }, tone === "error" ? 5600 : 3800);
    toastTimers.current.push(timer);
  }, []);

  useEffect(
    () => () => {
      toastTimers.current.forEach((timer) => window.clearTimeout(timer));
    },
    [],
  );

  /**
   * Single command runner (PRD §15.2): a command produces a fully validated
   * next database, which is persisted with an expected-raw concurrency check
   * before any in-memory state is published. Failures keep the previous state.
   */
  const runCommand = useCallback(
    <T,>(command: (db: ClubDatabase) => CommandResult<T>): ExecuteOutcome<T> => {
      const outcome = commandState.run(command, (db, expectedRaw) =>
        saveClubDatabase(db, undefined, { expectedRaw }),
      );
      if (outcome.status === "saved") {
        const current = commandState.current();
        if (current) {
          setClub((clubState) =>
            clubState.kind === "ready"
              ? { ...clubState, db: current.db, persistedSave: true }
              : clubState,
          );
        }
      }
      if (outcome.status === "save-failed") toast(outcome.error, "error");
      return outcome;
    },
    [commandState, toast],
  );

  useEffect(() => {
    window.scrollTo(0, 0);
    if (route !== "live") {
      setActiveLegacy(null);
      refreshLegacy();
      return;
    }
    // Direct navigation/reload on #/live reopens an existing valid snapshot.
    setActiveLegacy((current) => current ?? loadLiveMatch());
  }, [route, refreshLegacy]);

  // Ask the browser to keep this app's storage. Best effort, never a guarantee.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (!navigator.storage?.persisted) {
          if (!cancelled) setPersisted(null);
          return;
        }
        let ok = await navigator.storage.persisted();
        if (!ok && navigator.storage.persist) ok = await navigator.storage.persist();
        if (!cancelled) setPersisted(ok);
      } catch {
        if (!cancelled) setPersisted(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // ————— Backup export —————

  const exportBackup = useCallback(() => {
    if (club.kind !== "ready") return;
    try {
      const backup = createClubBackup(club.db);
      downloadText(JSON.stringify(backup, null, 2), `dinkr-club-backup-${stampForFile()}.json`, "application/json");
      toast("Backup saved to your downloads");
    } catch (error) {
      toast(error instanceof Error ? error.message : "The backup could not be created.", "error");
    }
  }, [club, toast]);

  // ————— Backup validation + restore confirmation —————

  const importBackup = useCallback(async (file: File) => {
    let content: string;
    try {
      content = await file.text();
    } catch {
      setRestoreDialog({ kind: "error", message: "That file couldn't be read. Nothing was changed." });
      return;
    }
    // Read-only validation: nothing in storage is touched until the host confirms.
    const check = validateClubBackup(content);
    if (!check.ok) {
      setRestoreDialog({ kind: "error", message: check.error });
      return;
    }
    setRestoreDialog({ kind: "confirm", backup: check.backup });
  }, []);

  const confirmRestore = useCallback(() => {
    if (restoreDialog?.kind !== "confirm") return;
    const summary = summarizeClubBackup(restoreDialog.backup);
    const result = applyClubBackup(restoreDialog.backup);
    if (!result.ok || !result.db) {
      setRestoreDialog({ kind: "error", message: result.error ?? "The restore failed. Nothing was changed." });
      return;
    }
    commandState.reset({ db: result.db, baselineRaw: JSON.stringify(result.db) });
    setClub({ kind: "ready", db: result.db, source: "restored", persistedSave: true });
    setRestoreDialog(null);
    setNotice({
      kind: "restored",
      text: `Restored state: Dinkr is using the backup exported ${summary.exportedAtLabel}${
        summary.parts.length > 0 ? ` (${summary.parts.join(", ")})` : " (empty club database — configuration only)"
      }. A safety copy of the previous database was verified on this device before the replacement.`,
    });
    toast("Backup restored");
  }, [restoreDialog, commandState, toast]);

  // ————— Corruption recovery —————

  const downloadRaw = useCallback(
    (raw: string, label: "damaged" | "stored") => {
      downloadText(raw, `dinkr-${label}-club-data-${stampForFile()}.txt`, "text/plain");
      toast(label === "damaged" ? "Damaged data download started" : "Stored data download started");
    },
    [toast],
  );

  const resetCorruptToEmpty = useCallback(
    (expectedRaw: string): RecoveryResult => {
      const result = recoverToEmptyClubDatabase(expectedRaw);
      if (!result.ok || !result.db) return result;
      commandState.reset({ db: result.db, baselineRaw: JSON.stringify(result.db) });
      setClub({ kind: "ready", db: result.db, source: "recovered", persistedSave: true });
      setNotice({
        kind: "recovered",
        text: `Recovered state: Dinkr is using a new empty club database. The unreadable data was preserved in a rescue copy on this device${
          result.rescueKey ? ` (${result.rescueKey})` : ""
        } before the reset.`,
      });
      toast("Recovered with a new empty club database");
      return result;
    },
    [commandState, toast],
  );

  // ————— Transitional legacy live match —————

  const resumeLegacy = useCallback(() => {
    const snapshot = loadLiveMatch();
    setLegacy({ snapshot, rawPresent: hasLiveMatchRaw() });
    if (!snapshot) return;
    setActiveLegacy(snapshot);
    navigate("live");
  }, [navigate]);

  const requestDiscardLegacy = useCallback(() => setLegacyDiscardOpen(true), []);

  const exitLegacySession = useCallback(() => {
    setActiveLegacy(null);
    refreshLegacy();
    navigate("dashboard");
  }, [navigate, refreshLegacy]);

  const confirmDiscardLegacy = useCallback(() => {
    if (legacyDiscardUnreadable) {
      if (!preserveUnreadableLegacyLive()) {
        toast("A rescue copy of the unreadable legacy snapshot couldn't be saved, so it was left untouched.", "error");
        return;
      }
    }
    const removed = retireLegacyLiveSnapshot();
    if (!removed.ok) {
      toast(removed.error ?? "The legacy snapshot couldn't be removed from this device.", "error");
      return;
    }
    setLegacyDiscardOpen(false);
    refreshLegacy();
    toast(
      legacyDiscardUnreadable
        ? "Unreadable legacy snapshot saved in a rescue copy and cleared"
        : "Legacy unfinished match discarded",
    );
  }, [legacyDiscardUnreadable, refreshLegacy, toast]);

  const finishLegacyMatch = useCallback((): boolean => {
    // Legacy completion never writes to the v2 club database and never touches
    // v1 history/stats/RSVPs. It only retires `dinkr.live.v1` after a verified
    // removal; if removal fails, the snapshot stays so it remains recoverable.
    const removed = retireLegacyLiveSnapshot();
    if (!removed.ok) {
      toast(
        `${removed.error ?? "The finished legacy match snapshot couldn't be removed."} It is still saved on this device so you can try again. Nothing was written to the club database.`,
        "error",
      );
      return false;
    }
    refreshLegacy();
    toast("Legacy match finished. The saved snapshot was cleared; nothing was added to the club database.");
    return true;
  }, [refreshLegacy, toast]);

  // ————— Recovery / unavailable states —————

  if (club.kind !== "ready") {
    return (
      <>
        {club.kind === "corrupt" && (
          <RecoveryScreen
            kind="corrupt"
            raw={club.raw}
            issues={club.issues}
            rescueKey={club.rescueKey}
            rescueSaved={club.rescueSaved}
            rescueError={club.rescueError}
            onDownloadRaw={() => downloadRaw(club.raw, "damaged")}
            onChooseBackup={importBackup}
            onReset={resetCorruptToEmpty}
            onReload={() => window.location.reload()}
          />
        )}
        {club.kind === "unsupported" && (
          <RecoveryScreen
            kind="unsupported"
            schemaVersion={club.schemaVersion}
            raw={club.raw}
            onDownloadRaw={() => downloadRaw(club.raw, "stored")}
            onChooseBackup={importBackup}
            onReload={() => window.location.reload()}
          />
        )}
        {club.kind === "unavailable" && (
          <RecoveryScreen kind="unavailable" error={club.error} onReload={() => window.location.reload()} />
        )}
        {/* Recovery states participate in update coordination too: a pending
            restore must not be reloaded away by another tab's confirmation. */}
        <UpdatePrompt workActive={false} criticalWritePending={restoreDialog !== null} />
        <RestoreDialog
          state={restoreDialog}
          cancelRef={restoreCancelRef}
          onClose={() => setRestoreDialog(null)}
          onConfirm={confirmRestore}
        />
        <ToastStack toasts={toasts} />
      </>
    );
  }

  const db = club.db;
  const dataState: DataState = club.source;

  return (
    <div className="shell">
      <header className="topbar">
        <button type="button" className="brand" onClick={() => navigate("dashboard")} aria-label="Dinkr dashboard">
          <span className="brand-ball" aria-hidden />
          Dinkr<em>.</em>
        </button>

        <nav className="nav-pill" aria-label="Primary">
          {MODULE_ROUTES.map((item) => {
            const Icon = NAV_ICONS[item.id];
            const active = route === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={active ? "active" : ""}
                onClick={() => navigate(item.id)}
                aria-current={active ? "page" : undefined}
              >
                <Icon size={15} aria-hidden /> {item.label}
              </button>
            );
          })}
        </nav>
      </header>

      {notice && (
        <div className={`notice-banner ${notice.kind}`} role="status">
          {notice.kind === "warning" ? <TriangleAlert size={17} aria-hidden /> : <ShieldCheck size={17} aria-hidden />}
          <div className="notice-text">{notice.text}</div>
          <button type="button" className="icon-btn notice-close" aria-label="Dismiss notice" onClick={() => setNotice(null)}>
            <X size={15} />
          </button>
        </div>
      )}

      {route !== "live" && (legacy.snapshot || legacy.rawPresent) && (
        <ResumeMatchBanner
          snapshot={legacy.snapshot}
          unreadable={!legacy.snapshot && legacy.rawPresent}
          onResume={resumeLegacy}
          onDiscard={requestDiscardLegacy}
        />
      )}

      <main id="main-content">
        {route === "dashboard" && (
          <Dashboard db={db} navigate={navigate} runCommand={runCommand} dataState={dataState} />
        )}
        {route === "players" && (
          <PlayersPage db={db} runCommand={runCommand} initialPlayerId={params.player || null} />
        )}
        {route === "open-play" && (
          <OpenPlayPage
            db={db}
            runCommand={runCommand}
            selectedSessionId={params.session || null}
            onSelectSession={(sessionId) =>
              navigate("open-play", sessionId ? { session: sessionId } : undefined)
            }
          />
        )}
        {route === "ratings" && <RatingsPage db={db} runCommand={runCommand} />}
        {route === "events" && (
          <EventsPage
            db={db}
            runCommand={runCommand}
            selectedEventId={params.event || null}
            onSelectEvent={(eventId) => navigate("events", eventId ? { event: eventId } : undefined)}
          />
        )}
        {route === "tournaments" && (
          <TournamentsPage
            db={db}
            runCommand={runCommand}
            selectedTournamentId={params.tournament || null}
            onSelectTournament={(tournamentId) =>
              navigate("tournaments", tournamentId ? { tournament: tournamentId } : undefined)
            }
          />
        )}
        {route === "settings" && (
          <SettingsPage
            db={db}
            runCommand={runCommand}
            onExport={exportBackup}
            onImport={importBackup}
            persisted={persisted}
          />
        )}
        {route === "live" &&
          (activeLegacy ? (
            <LiveSession
              key={activeLegacy.savedAt || "legacy"}
              config={activeLegacy.config}
              startScore={activeLegacy.startScore}
              resume={activeLegacy}
              onExit={exitLegacySession}
              onFinish={finishLegacyMatch}
              toast={toast}
            />
          ) : (
            <div className="view-enter">
              <section className="card card-pad empty-hero" aria-label="Legacy live match">
                <span className="empty-ico" aria-hidden><Play size={20} /></span>
                <div className="eyebrow">Transitional route · Legacy live match</div>
                <h1 className="display module-title">No resumable legacy match</h1>
                <p className="muted module-intro">
                  This transitional route only reopens an existing valid legacy unfinished match saved on this device. Creating new
                  legacy matches is disabled, and nothing was changed or migrated into the club database.
                </p>
                {legacy.rawPresent && (
                  <p className="recovery-detail">
                    <b>Unreadable legacy snapshot:</b> unfinished-match data exists on this device but can't be read. Return to the
                    dashboard to discard it safely — a rescue copy is saved first, and the club database is not touched.
                  </p>
                )}
                <div className="dialog-actions">
                  <button type="button" className="btn btn-primary" onClick={() => navigate("dashboard")}>
                    Back to dashboard
                  </button>
                </div>
              </section>
            </div>
          ))}
      </main>

      {route !== "live" && (
        <footer className="site-footer muted">
          <span className="display">Dinkr.</span>
          <span> Local-first pickleball club operations. Data stays on this device.</span>
        </footer>
      )}

      <nav className="mobile-nav" aria-label="Modules">
        <div className="mn-grid">
          {MODULE_ROUTES.map((item) => {
            const Icon = NAV_ICONS[item.id];
            const active = route === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`mn-item ${active ? "active" : ""}`}
                onClick={() => navigate(item.id)}
                aria-current={active ? "page" : undefined}
              >
                <Icon size={19} aria-hidden />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <UpdatePrompt
        workActive={route === "live" && activeLegacy !== null}
        workLabel="match"
        criticalWritePending={restoreDialog !== null}
      />

      <RestoreDialog
        state={restoreDialog}
        cancelRef={restoreCancelRef}
        onClose={() => setRestoreDialog(null)}
        onConfirm={confirmRestore}
      />

      <Dialog
        open={legacyDiscardOpen}
        onClose={() => setLegacyDiscardOpen(false)}
        eyebrow="Legacy match"
        title={legacyDiscardUnreadable ? "Clear the unreadable legacy snapshot?" : "Discard the legacy unfinished match?"}
      >
        {legacyDiscardUnreadable ? (
          <>
            <p className="dialog-text">
              The unfinished legacy match on this device can't be read. A raw rescue copy will be saved on this device under{" "}
              <code>dinkr.unreadable.dinkr.live.v1</code> before the unreadable snapshot is cleared. If the rescue copy can't be
              saved, the snapshot is left untouched.
            </p>
            <p className="dialog-text">Legacy history, RSVPs, stats, and the club database are not changed.</p>
          </>
        ) : (
          <>
            <p className="dialog-text">
              This removes the saved legacy live-match snapshot from this device. It does not change the club database or any legacy
              history, RSVPs, or stats.
            </p>
            <p className="dialog-text">This cannot be undone.</p>
          </>
        )}
        <div className="dialog-actions">
          <span className="dialog-spacer" />
          <button type="button" className="btn btn-ghost" onClick={() => setLegacyDiscardOpen(false)}>
            Cancel
          </button>
          <button type="button" className="btn btn-danger" onClick={confirmDiscardLegacy}>
            {legacyDiscardUnreadable ? "Save rescue copy & clear" : "Discard legacy match"}
          </button>
        </div>
      </Dialog>

      <ToastStack toasts={toasts} />
    </div>
  );
}

function RestoreDialog({
  state,
  cancelRef,
  onClose,
  onConfirm,
}: {
  state: RestoreDialogState;
  cancelRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onConfirm: () => void;
}) {
  if (!state) return null;

  if (state.kind === "error") {
    return (
      <Dialog open onClose={onClose} eyebrow="Backup not restored" title="That backup couldn't be restored">
        <div className="dialog-error" role="alert">{state.message}</div>
        <div className="dialog-actions">
          <span className="dialog-spacer" />
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Close
          </button>
        </div>
      </Dialog>
    );
  }

  const summary = summarizeClubBackup(state.backup);
  return (
    <Dialog
      open
      onClose={onClose}
      eyebrow="Restore club database"
      title="Restore this backup?"
      initialFocusRef={cancelRef}
    >
      <dl className="kv-list dialog-kv">
        <div><dt>Backup exported</dt><dd>{summary.exportedAtLabel}</dd></div>
        <div><dt>Format / schema</dt><dd>Format {state.backup.format} · Schema v{state.backup.schemaVersion}</dd></div>
        <div>
          <dt>Contents</dt>
          <dd>
            {summary.parts.length > 0
              ? summary.parts.join(", ")
              : "Empty club database (default configuration and six divisions, no club records)"}
          </dd>
        </div>
      </dl>
      <p className="dialog-text">
        Restoring replaces the single club database stored on this device. A safety copy of the current database is written and
        verified first; the backup is then applied, read back, and validated. If any step fails, Dinkr restores the exact previous
        database and reports the failure. Nothing is merged by name.
      </p>
      <div className="dialog-actions">
        <span className="dialog-spacer" />
        <button ref={cancelRef} type="button" className="btn btn-ghost" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn btn-primary" onClick={onConfirm}>
          Restore backup
        </button>
      </div>
    </Dialog>
  );
}

function ToastStack({ toasts }: { toasts: Toast[] }) {
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((item) => (
        <div key={item.id} className={`toast ${item.tone === "error" ? "error" : ""}`} role={item.tone === "error" ? "alert" : "status"}>
          {item.tone === "error" ? <TriangleAlert size={17} /> : <CheckCircle2 size={17} />} {item.msg}
        </div>
      ))}
    </div>
  );
}
