import { useMemo, useState } from "react";
import { Crown, Flame, Medal, Search, Trophy } from "lucide-react";
import { PLAYERS } from "../data";
import { Avatar, Trend } from "./ui";
import type { DerivedStats } from "./Dashboard";

export default function Leaderboard({ stats }: { stats: DerivedStats }) {
  const [query, setQuery] = useState("");

  const ranked = useMemo(() => {
    const withStats = PLAYERS.map((p) => (p.you ? { ...p, rating: stats.rating, wins: stats.wins, losses: stats.losses } : p));
    return [...withStats].sort((a, b) => b.rating - a.rating);
  }, [stats]);

  const youRank = ranked.findIndex((p) => p.you) + 1;
  const above = ranked[youRank - 2];
  const filtered = ranked.filter((p) => p.name.toLowerCase().includes(query.toLowerCase()));

  const podiumOrder = [ranked[1], ranked[0], ranked[2]].filter(Boolean);

  return (
    <div className="view-enter">
      <div className="spread" style={{ alignItems: "flex-end", flexWrap: "wrap", marginBottom: 18 }}>
        <div>
          <div className="eyebrow" style={{ display: "flex", gap: 6, alignItems: "center" }}><Trophy size={13} color="var(--lime-deep)" /> Riverside ladder · December</div>
          <h1 className="display" style={{ fontSize: "clamp(30px,4vw,42px)", letterSpacing: "-.04em", marginTop: 6 }}>Leaderboard</h1>
          <p className="muted" style={{ marginTop: 8, maxWidth: 520, lineHeight: 1.55 }}>
            Ratings update after every scored session on Dinkr. You're ranked <b style={{ color: "var(--ink)" }}>#{youRank}</b>
            {above
              ? above.rating - stats.rating < 0.005
                ? <> — level with {above.name.split(" ")[0]} on points. One win breaks the tie.</>
                : <> — {above.name.split(" ")[0]} is {((above.rating - stats.rating) * 100).toFixed(0)} points ahead.</>
              : " — top of the ladder."}
          </p>
        </div>
        <span className="search-box">
          <Search size={16} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search players…" aria-label="Search players" />
        </span>
      </div>

      <div className="podium">
        {podiumOrder.map((p) => {
          const rank = ranked.indexOf(p) + 1;
          const first = rank === 1;
          return (
            <section key={p.id} className={`card podium-card ${first ? "first" : ""}`}>
              {first && <span className="pod-crown"><Crown size={20} /></span>}
              {rank === 3 && <span style={{ position: "absolute", top: 14, right: 16, color: "#d97c1e" }}><Medal size={20} /></span>}
              <div style={{ display: "flex", justifyContent: "center" }}>
                <Avatar name={p.name} size={first ? "xl" : "lg"} color={p.color} ring={first} />
              </div>
              <div className="pod-place" style={{ marginTop: 12 }}>#{rank} · {p.handle}</div>
              <h3 className="display" style={{ fontSize: first ? 22 : 18, letterSpacing: "-.02em", marginTop: 5 }}>
                {p.name} {p.you && <span className="chip lime" style={{ verticalAlign: 3, marginLeft: 4 }}>YOU</span>}
              </h3>
              <div style={{ display: "flex", justifyContent: "center", gap: 12, alignItems: "center", marginTop: 8 }}>
                <span className="mono" style={{ fontWeight: 800, fontSize: 19 }}>{p.rating.toFixed(2)}</span>
                <span className="muted" style={{ fontSize: 12.5, fontWeight: 600 }}>{p.wins}W · {p.losses}L</span>
                <Trend value={p.trend} />
              </div>
              <div style={{ display: "flex", gap: 4, justifyContent: "center", marginTop: 12 }}>
                {p.form.map((f, i) => <span key={i} className={`form-pill ${f === "W" ? "w" : "l"}`}>{f}</span>)}
              </div>
            </section>
          );
        })}
      </div>

      <section className="card lb-table" aria-label="Full rankings">
        <div className="lb-head-row">
          <span>#</span><span>Player</span><span>Rating</span><span className="lb-hide">Record</span><span className="lb-hide">Win %</span><span style={{ textAlign: "right" }}>Form</span>
        </div>
        {filtered.length === 0 && (
          <div style={{ padding: "30px 22px", textAlign: "center" }} className="muted">No players match “{query}”.</div>
        )}
        {filtered.map((p) => {
          const rank = ranked.indexOf(p) + 1;
          return (
            <div key={p.id} className={`lb-full-row ${p.you ? "me" : ""}`}>
              <span className={`lb-rank ${rank <= 3 ? "top" : ""}`}>{rank}</span>
              <span className="row" style={{ minWidth: 0 }}>
                <Avatar name={p.name} size="md" color={p.color} />
                <span style={{ minWidth: 0 }}>
                  <b style={{ fontSize: 14.5, display: "block", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {p.name} {p.you && <span className="chip lime" style={{ padding: "1px 7px", fontSize: 10, verticalAlign: 2 }}>YOU</span>}
                    {seriesStreak(p.streak)}
                  </b>
                  <span className="muted" style={{ fontSize: 12 }}>{p.handle}</span>
                </span>
              </span>
              <span className="mono" style={{ fontWeight: 800, fontSize: 15.5 }}>{p.rating.toFixed(2)}</span>
              <span className="lb-hide mono" style={{ fontSize: 13.5, fontWeight: 600 }}>{p.wins}W – {p.losses}L</span>
              <span className="lb-hide">
                <span className="row" style={{ gap: 8 }}>
                  <span className="spotbar" style={{ width: 64 }}><i style={{ width: `${Math.round((p.wins / (p.wins + p.losses)) * 100)}%` }} /></span>
                  <span className="mono" style={{ fontSize: 12.5, fontWeight: 700 }}>{Math.round((p.wins / (p.wins + p.losses)) * 100)}%</span>
                </span>
              </span>
              <span style={{ display: "flex", gap: 4, justifyContent: "flex-end", alignItems: "center" }}>
                <span className="lb-hide"><Trend value={p.trend} /></span>
                {p.form.slice(0, 5).map((f, i) => <span key={i} className={`form-pill ${f === "W" ? "w" : "l"}`}>{f}</span>)}
              </span>
            </div>
          );
        })}
      </section>

      <p className="muted" style={{ fontSize: 12.5, marginTop: 14, textAlign: "center" }}>
        Ratings use a Dinkr points system across singles and doubles. Score a live session to move the ladder.
      </p>
    </div>
  );
}

function seriesStreak(streak: number) {
  if (streak >= 3) return <span className="trend" style={{ color: "#e64f2e", marginLeft: 6 }}><Flame size={13} /> {streak}</span>;
  if (streak <= -2) return <span className="trend muted" style={{ marginLeft: 6 }}>{streak}</span>;
  return null;
}
