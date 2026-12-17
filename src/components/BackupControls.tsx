import { useRef } from "react";
import { Download, HardDriveDownload, ShieldAlert, ShieldCheck, Upload } from "lucide-react";

export default function BackupControls({
  onExport,
  onImport,
  persisted,
}: {
  onExport: () => void;
  onImport: (file: File) => void;
  persisted: boolean | null;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <section className="card card-pad backup-card" aria-label="Club database backups">
      <div className="spread" style={{ flexWrap: "wrap", gap: 12 }}>
        <div style={{ minWidth: 0 }}>
          <div className="eyebrow">Your data · stays on this device</div>
          <h3 className="display" style={{ fontSize: 18, letterSpacing: "-.02em", marginTop: 3 }}>Club database backups</h3>
          <p className="muted" style={{ fontSize: 12.5, marginTop: 6, maxWidth: 590, lineHeight: 1.5 }}>
            Save one versioned file with the whole club database: settings, players, venues and courts, sessions,
            matches, rating ledger, events, tournaments, activity and live match snapshots. A restore validates the
            entire file and keeps a safety copy of the current database on this device before replacing it.
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="btn btn-ink sm" onClick={onExport}>
            <Download size={14} /> Save backup
          </button>
          <button type="button" className="btn btn-ghost sm" onClick={() => inputRef.current?.click()}>
            <Upload size={14} /> Restore backup
          </button>
          <input
            ref={inputRef}
            type="file"
            accept="application/json,.json"
            hidden
            aria-label="Choose a Dinkr backup file to restore"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) onImport(file);
              event.target.value = "";
            }}
          />
        </div>
      </div>
      <div className="backup-status">
        {persisted === true && (
          <span className="bk-ok"><ShieldCheck size={14} /> Storage protection: on</span>
        )}
        {persisted === false && (
          <span className="bk-warn"><ShieldAlert size={14} /> Storage protection: off</span>
        )}
        {persisted === null && (
          <span className="muted"><HardDriveDownload size={14} /> Storage protection: not supported here</span>
        )}
        <span className="muted">Best effort only — keep a backup file somewhere safe.</span>
      </div>
    </section>
  );
}
