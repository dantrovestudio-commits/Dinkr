import { Play, TriangleAlert, X } from "lucide-react";
import type { StoredLiveMatch } from "../storage";

function fmtTime(total: number) {
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export default function ResumeMatchBanner({
  snapshot,
  unreadable = false,
  onResume,
  onDiscard,
}: {
  snapshot: StoredLiveMatch | null;
  unreadable?: boolean;
  onResume: () => void;
  onDiscard: () => void;
}) {
  if (!snapshot && !unreadable) return null;

  if (!snapshot) {
    return (
      <div className="resume-banner warn" role="alert">
        <span className="rb-ico"><TriangleAlert size={18} /></span>
        <div className="rb-text">
          <b>Saved legacy match couldn't be read</b>
          <span>Damaged unfinished-match data exists on this device. You can discard it safely — a rescue copy is kept first, and the club database is not touched.</span>
        </div>
        <button type="button" className="btn btn-ghost sm" onClick={onDiscard}><X size={14} /> Discard</button>
      </div>
    );
  }

  const { config, core, elapsed } = snapshot;

  return (
    <div className="resume-banner" role="status">
      <span className="rb-ico"><Play size={18} /></span>
      <div className="rb-text">
        <b>Legacy unfinished match saved</b>
        <span>
          {config.teamAName} {core.a}–{core.b} {config.teamBName}
          {" · "}Games {core.gamesWonA}–{core.gamesWonB}
          {" · "}{fmtTime(elapsed)} played
          {" · "}{config.court}
        </span>
        <span>Transitional resume only · finishing it never writes to the club database.</span>
      </div>
      <button type="button" className="btn btn-primary sm" onClick={onResume}><Play size={14} /> Resume</button>
      <button type="button" className="btn btn-ghost sm" onClick={onDiscard}><X size={14} /> Discard</button>
    </div>
  );
}
