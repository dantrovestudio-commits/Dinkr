import { useRef, useState } from "react";
import {
  AlertTriangle,
  Download,
  HardDriveDownload,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Upload,
} from "lucide-react";
import Dialog from "./Dialog";

export type RecoveryScreenProps =
  | {
      kind: "corrupt";
      raw: string;
      issues: string[];
      rescueKey: string | null;
      rescueSaved: boolean;
      rescueError?: string;
      onDownloadRaw: () => void;
      onChooseBackup: (file: File) => void;
      onReset: (expectedRaw: string) => { ok: boolean; error?: string };
      onReload: () => void;
    }
  | {
      kind: "unsupported";
      schemaVersion: number;
      raw: string;
      onDownloadRaw: () => void;
      onChooseBackup: (file: File) => void;
      onReload: () => void;
    }
  | {
      kind: "unavailable";
      error: string;
      onReload: () => void;
    };

function BackupPicker({
  onChooseBackup,
  label = "Restore from backup",
  primary = false,
}: {
  onChooseBackup: (file: File) => void;
  label?: string;
  primary?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        className={`btn sm ${primary ? "btn-primary" : "btn-ghost"}`}
        onClick={() => inputRef.current?.click()}
      >
        <Upload size={14} /> {label}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="application/json,.json"
        hidden
        aria-label="Choose a Dinkr backup file to restore"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) onChooseBackup(file);
          event.target.value = "";
        }}
      />
    </>
  );
}

/**
 * Shown instead of the app when stored club data cannot be used safely
 * (PRD §14.5). Nothing is overwritten from this screen without an explicit
 * confirmation, and corrupted data is preserved in a rescue copy first.
 */
export default function RecoveryScreen(props: RecoveryScreenProps) {
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  if (props.kind === "unavailable") {
    return (
      <div className="shell">
        <div className="recovery-wrap">
          <section className="card card-pad recovery-card" role="alert">
            <span className="recovery-ico warn" aria-hidden><HardDriveDownload size={22} /></span>
            <div className="eyebrow">Storage unavailable</div>
            <h1 className="display recovery-title">Local storage is unavailable</h1>
            <p className="muted recovery-text">
              Dinkr is local-first and keeps the club database in this browser on this device. Storage could not be opened, so
              no club data was loaded or changed.
            </p>
            <p className="recovery-detail"><b>Details:</b> {props.error}</p>
            <div className="dialog-actions">
              <button type="button" className="btn btn-primary" onClick={props.onReload}>
                <RefreshCw size={15} /> Reload Dinkr
              </button>
            </div>
          </section>
        </div>
      </div>
    );
  }

  if (props.kind === "unsupported") {
    return (
      <div className="shell">
        <div className="recovery-wrap">
          <section className="card card-pad recovery-card" role="alert">
            <span className="recovery-ico warn" aria-hidden><ShieldAlert size={22} /></span>
            <div className="eyebrow">Newer database version</div>
            <h1 className="display recovery-title">This device has club data from a newer Dinkr version</h1>
            <p className="muted recovery-text">
              The stored club database uses schema version <b>{props.schemaVersion}</b>, but this build reads schema version{" "}
              <b>2</b>. The stored data was left untouched — it was not loaded, migrated, or overwritten.
            </p>
            <p className="recovery-detail">
              <b>Current state:</b> Dinkr is not using any club data right now. Use a Dinkr version that supports schema version{" "}
              {props.schemaVersion}, or restore a compatible format-2 backup below (a safety copy of the stored data is kept first).
            </p>
            <div className="dialog-actions">
              <BackupPicker onChooseBackup={props.onChooseBackup} primary />
              <button type="button" className="btn btn-ghost sm" onClick={props.onDownloadRaw}>
                <Download size={14} /> Download stored data
              </button>
              <button type="button" className="btn btn-ghost sm" onClick={props.onReload}>
                <RefreshCw size={14} /> Reload
              </button>
            </div>
          </section>
        </div>
      </div>
    );
  }

  const { raw, issues, rescueKey, rescueSaved, rescueError } = props;

  return (
    <div className="shell">
      <div className="recovery-wrap">
        <section className="card card-pad recovery-card" role="alert">
          <span className="recovery-ico warn" aria-hidden><AlertTriangle size={22} /></span>
          <div className="eyebrow">Recovery required</div>
          <h1 className="display recovery-title">The club database on this device couldn't be read</h1>
          <p className="muted recovery-text">
            Dinkr is not using your club data right now. The stored data was <b>not overwritten</b> with an empty database — it is
            still in place until you choose one of the actions below.
          </p>

          <div className="recovery-issues">
            <b>Why it was rejected</b>
            <ul>
              {issues.slice(0, 5).map((issue, index) => (
                <li key={index}>{issue}</li>
              ))}
              {issues.length > 5 && <li>…and {issues.length - 5} more validation issue{issues.length - 5 === 1 ? "" : "s"}.</li>}
            </ul>
          </div>

          {rescueSaved ? (
            <div className="recovery-rescue ok" role="status">
              <ShieldCheck size={16} />
              <span>
                <b>Rescue copy saved.</b> The raw damaged data was preserved on this device
                {rescueKey ? <> under <code>{rescueKey}</code></> : null} before any recovery attempt. Nothing has been discarded.
              </span>
            </div>
          ) : (
            <div className="recovery-rescue warn" role="alert">
              <ShieldAlert size={16} />
              <span>
                <b>Rescue copy could not be saved.</b> The damaged data is still untouched in its original storage key. Resetting is
                disabled until a rescue copy can be saved.{rescueError ? ` (${rescueError})` : ""}
              </span>
            </div>
          )}

          <div className="recovery-actions">
            <BackupPicker onChooseBackup={props.onChooseBackup} primary />
            <button type="button" className="btn btn-ghost sm" onClick={props.onDownloadRaw}>
              <Download size={14} /> Download damaged data
            </button>
            <button
              type="button"
              className="btn btn-danger sm"
              disabled={!rescueSaved}
              onClick={() => {
                setResetError(null);
                setConfirmReset(true);
              }}
            >
              <RotateCcw size={14} /> Reset to empty club database
            </button>
            <button type="button" className="btn btn-ghost sm" onClick={props.onReload}>
              <RefreshCw size={14} /> Reload
            </button>
          </div>
          <p className="muted recovery-foot">
            Restoring a backup validates the whole file first, keeps a safety copy of the current data, then replaces the single
            club database and reads it back to verify. If anything fails, the previous data is put back.
          </p>
        </section>
      </div>

      <Dialog
        open={confirmReset}
        onClose={() => setConfirmReset(false)}
        eyebrow="Destructive action"
        title="Reset to an empty club database?"
        initialFocusRef={cancelRef}
      >
        <p className="dialog-text">
          This replaces the unreadable club database on this device with a new, completely empty club database. The unusable data
          in the active database will be replaced; the raw rescue copy described below stays preserved on this device.
        </p>
        <p className="dialog-text">
          <b>Current backup recommendation:</b> download a copy of the damaged data first so you have an off-device copy for
          safekeeping or support.
        </p>
        {rescueKey && (
          <p className="dialog-meta">
            Rescue copy on this device: <code>{rescueKey}</code>
          </p>
        )}
        {resetError && (
          <div className="save-warning" role="alert" style={{ marginTop: 14 }}>
            <AlertTriangle size={16} />
            <span>{resetError}</span>
          </div>
        )}
        <div className="dialog-actions">
          <button type="button" className="btn btn-ghost sm" onClick={props.onDownloadRaw}>
            <Download size={14} /> Download damaged data
          </button>
          <span className="dialog-spacer" />
          <button ref={cancelRef} type="button" className="btn btn-ghost" onClick={() => setConfirmReset(false)}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-danger"
            onClick={() => {
              const result = props.onReset(raw);
              if (!result.ok) setResetError(result.error ?? "The reset failed. Nothing was changed.");
            }}
          >
            <RotateCcw size={15} /> Reset to empty database
          </button>
        </div>
      </Dialog>
    </div>
  );
}
