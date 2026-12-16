import { useState } from "react";
import { Play, User, Users, X } from "lucide-react";
import { COURTS, type MatchConfig, type TeamId } from "../data";
import { Avatar } from "./ui";

export default function SetupModal({
  initialCourt,
  onClose,
  onStart,
}: {
  initialCourt?: string;
  onClose: () => void;
  onStart: (c: MatchConfig) => void;
}) {
  const [format, setFormat] = useState<"doubles" | "singles">("doubles");
  const [a1, setA1] = useState("Alex Rivera");
  const [a2, setA2] = useState("Jordan Park");
  const [b1, setB1] = useState("Maya Chen");
  const [b2, setB2] = useState("Sofia Reyes");
  const [court, setCourt] = useState(initialCourt ?? COURTS[0]);
  const [target, setTarget] = useState(11);
  const [winBy2, setWinBy2] = useState(true);
  const [firstServer, setFirstServer] = useState<TeamId>("A");

  const name = (v: string, fallback: string) => v.trim() || fallback;
  const pA = format === "doubles" ? [name(a1, "Player A1"), name(a2, "Player A2")] : [name(a1, "Player A1")];
  const pB = format === "doubles" ? [name(b1, "Player B1"), name(b2, "Player B2")] : [name(b1, "Player B1")];
  const teamName = (ps: string[], fallback: string) =>
    ps.map((p) => p.split(" ")[0]).join(" & ") || fallback;

  const start = () =>
    onStart({
      format,
      teamAName: teamName(pA, "Team A"),
      teamBName: teamName(pB, "Team B"),
      playersA: pA,
      playersB: pB,
      court,
      target,
      winBy2,
      firstServer,
    });

  // Plain render function (not a component) so inputs keep focus while typing.
  const teamInputs = ({
    label, v1, s1, v2, s2, accent,
  }: {
    label: string; v1: string; s1: (v: string) => void; v2: string; s2: (v: string) => void; accent: string;
  }) => (
    <div className="field">
      <label style={{ display: "flex", alignItems: "center", gap: 7 }}>
        <span style={{ width: 9, height: 9, borderRadius: 3, background: accent, display: "inline-block" }} /> {label}
      </label>
      <div className="field-grid" style={{ gridTemplateColumns: format === "doubles" ? "1fr 1fr" : "1fr" }}>
        <input type="text" value={v1} onChange={(e) => s1(e.target.value)} placeholder="Player 1 name" aria-label={`${label} player 1`} />
        {format === "doubles" && (
          <input type="text" value={v2} onChange={(e) => s2(e.target.value)} placeholder="Player 2 name" aria-label={`${label} player 2`} />
        )}
      </div>
    </div>
  );

  return (
    <div className="scrim" role="dialog" aria-modal="true" aria-label="Start a new session" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="spread">
          <div>
            <div className="eyebrow">New live session</div>
            <h2 style={{ marginTop: 5 }}>Set up your match</h2>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><X size={17} /></button>
        </div>

        <div className="field">
          <label>Format</label>
          <div className="seg" role="tablist" aria-label="Match format">
            <button className={format === "doubles" ? "active" : ""} onClick={() => setFormat("doubles")}><Users size={15} style={{ verticalAlign: -2, marginRight: 6 }} />Doubles</button>
            <button className={format === "singles" ? "active" : ""} onClick={() => setFormat("singles")}><User size={15} style={{ verticalAlign: -2, marginRight: 6 }} />Singles</button>
          </div>
        </div>

        {teamInputs({ label: "Team A", v1: a1, s1: setA1, v2: a2, s2: setA2, accent: "#a8d61f" })}
        {teamInputs({ label: "Team B", v1: b1, s1: setB1, v2: b2, s2: setB2, accent: "#ff6b4a" })}

        <div className="field-grid">
          <div className="field">
            <label htmlFor="court-select">Court</label>
            <select id="court-select" value={court} onChange={(e) => setCourt(e.target.value)}>
              {COURTS.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div className="field">
            <label>First serve</label>
            <div className="seg">
              <button className={firstServer === "A" ? "active" : ""} onClick={() => setFirstServer("A")}>{teamName(pA, "A").split(" & ")[0]}</button>
              <button className={firstServer === "B" ? "active" : ""} onClick={() => setFirstServer("B")}>{teamName(pB, "B").split(" & ")[0]}</button>
            </div>
          </div>
        </div>

        <div className="field">
          <label>Play to</label>
          <div className="seg" aria-label="Winning score">
            {[11, 15, 21].map((t) => (
              <button key={t} className={target === t ? "active" : ""} onClick={() => setTarget(t)}>{t} points</button>
            ))}
          </div>
        </div>

        <div className="switch-row">
          <div>
            <b style={{ fontSize: 14.5 }}>Win by 2</b>
            <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>Standard rule — must lead by two at the target score. Best of 3 games.</div>
          </div>
          <button className={`switch ${winBy2 ? "on" : ""}`} onClick={() => setWinBy2((w) => !w)} aria-label="Toggle win by two" aria-pressed={winBy2} />
        </div>

        <div className="card" style={{ marginTop: 16, padding: "14px 18px", background: "var(--ink)", color: "#fff", borderColor: "var(--ink)" }}>
          <div className="spread">
            <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <Avatar name={pA[0]} size="sm" />
              <span><b className="display" style={{ fontSize: 14.5 }}>{teamName(pA, "Team A")}</b>
                <span style={{ display: "block", fontSize: 11.5, color: "rgba(255,255,255,.55)" }}>{pA.join(" · ")}</span></span>
            </span>
            <span className="mono" style={{ fontWeight: 800, fontSize: 18 }}>0–0{format === "doubles" ? "–1" : ""}</span>
            <span style={{ display: "flex", gap: 8, alignItems: "center", textAlign: "right" }}>
              <span><b className="display" style={{ fontSize: 14.5 }}>{teamName(pB, "Team B")}</b>
                <span style={{ display: "block", fontSize: 11.5, color: "rgba(255,255,255,.55)" }}>{pB.join(" · ")}</span></span>
              <Avatar name={pB[0]} size="sm" />
            </span>
          </div>
        </div>

        <button className="btn btn-primary lg" style={{ width: "100%", marginTop: 18 }} onClick={start}>
          <Play size={17} strokeWidth={2.6} /> Start match at {court.split("·")[0].trim()}
        </button>
        <p className="muted" style={{ fontSize: 12.5, textAlign: "center", marginTop: 12 }}>
          Tap-to-score with serve tracking, faults, side-outs and a full referee feed. Keyboard: 1 / 2 to score.
        </p>
      </div>
    </div>
  );
}
