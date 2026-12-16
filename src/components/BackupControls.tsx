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
    <section className="card card-pad backup-card" aria-label="Your data and backups">
      <div className="spread" style={{ flexWrap: "wrap", gap: 12 }}>
        <div>
          <div className="eyebrow">Your data · stays on this device</div>
          <h3 className="display" style={{ fontSize: 18, letterSpacing: "-.02em", marginTop: 3 }}>Backups</h3>
          <p className="muted" style={{ fontSize: 12.5, marginTop: 6, maxWidth: 520, lineHeight: 1.5 }}>
            Save one file with your matches, rating, RSVPs and unfinished match. Restore it anytime, or move it to your phone.
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="btn btn-ink sm" onClick={onExport}><Download size={14} /> Save backup</button>
          <button className="btn btn-ghost sm" onClick={() => inputRef.current?.click()}><Upload size={14} /> Restore backup</button>
          <input
            ref={inputRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onImport(file);
              e.target.value = "";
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
