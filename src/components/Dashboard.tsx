import { useEffect, useMemo, useState } from "react";
import {
  Activity, ArrowRight, CalendarDays, ChevronRight, Clock3, Eye, Flame, MapPin,
  Play, Radio, Sparkles, Swords, Target, Trophy, Users, Zap,
} from "lucide-react";
import {
  EVENTS, HERO_PHOTO, LIVE_PRESETS, PLAYERS, WEEK_ACTIVITY, YOU,
  type LiveGamePreset, type RecordedMatch,
} from "../data";
import { Avatar, AvatarStack, RatingRing, Sparkline, Trend } from "./ui";

export interface DerivedStats {
  rating: number;
  winRate: number;
  sessions: number;
  streak: number;
  wins: number;
  losses: number;
}

function useCountdown() {
  const target = useMemo(() => {
    const t = new Date();
    t.setHours(19, 0, 0, 0);
    if (t.getTime() <= Date.now()) t.setDate(t.getDate() + 1);
    return t;
  }, []);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const diff = Math.max(0, target.getTime() - now);
  const h = Math.floor(diff / 3_600_000);
  const m = Math.floor((diff % 3_600_000) / 60_000);
  const s = Math.floor((diff % 60_000) / 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

export default function Dashboard({
  stats, history, onNewSession, onWatchLive, goEvents, goLeaderboard, toast,
}: {
  stats: DerivedStats;
  history: RecordedMatch[];
  onNewSession: () => void;
  onWatchLive: (p: LiveGamePreset) => void;
  goEvents: () => void;
  goLeaderboard: () => void;
  toast: (msg: string) => void;
}) {
  const countdown = useCountdown();
  const [selDay, setSelDay] = useState<number | null>(null);
  const todayIdx = (new Date().getDay() + 6) % 7;
  const totalMinutes = WEEK_ACTIVITY.reduce((s, d) => s + d.minutes, 0);
  const bestDay = WEEK_ACTIVITY.reduce((a, d) => (d.minutes > a.minutes ? d : a), WEEK_ACTIVITY[0]);
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const firstName = YOU.name.split(" ")[0];

  return (
    <div className="view-enter">
      {/* ——— Hero + next session ——— */}
      <div className="hero">
        <section className="hero-main" aria-label="Welcome">
          <svg className="hero-court-lines" width="340" height="260" viewBox="0 0 340 260" fill="none" aria-hidden>
            <rect x="10" y="10" width="320" height="240" rx="6" stroke="#fff" strokeWidth="3" />
            <line x1="170" y1="10" x2="170" y2="250" stroke="#fff" strokeWidth="3" />
            <line x1="62" y1="10" x2="62" y2="250" stroke="#fff" strokeWidth="3" />
            <line x1="278" y1="10" x2="278" y2="250" stroke="#fff" strokeWidth="3" />
            <line x1="10" y1="130" x2="330" y2="130" stroke="#fff" strokeWidth="3" />
          </svg>
          <div>
            <span className="chip lime" style={{ marginBottom: 16 }}>
              <Flame size={13} /> {stats.streak}-match win streak
            </span>
            <h1>{greeting}, {firstName}.<br />Ready to <span className="hl">dink</span>?</h1>
            <p className="sub">Your next run is tonight at Riverside. Track every rally live, keep your rating climbing, and never miss a match point.</p>
            <div className="hero-actions">
              <button className="btn btn-primary lg" onClick={onNewSession}>
                <Play size={17} strokeWidth={2.6} /> Start live session
              </button>
              <button className="btn lg" style={{ background: "rgba(255,255,255,.12)", color: "#fff", borderColor: "rgba(255,255,255,.2)" }} onClick={goEvents}>
                <CalendarDays size={17} /> Browse events
              </button>
            </div>
          </div>
          <div className="hero-meta">
            <div className="hm"><b>{stats.rating.toFixed(2)} <TrendingUpSmall /></b><span>Dinkr rating</span></div>
            <div className="hm"><b>{Math.round(stats.winRate * 100)}%</b><span>Win rate</span></div>
            <div className="hm"><b>{stats.wins}W · {stats.losses}L</b><span>Career record</span></div>
            <div className="hm"><b>{Math.floor(totalMinutes / 60)}h {totalMinutes % 60}m</b><span>On court this week</span></div>
          </div>
        </section>

        <section className="card next-card" aria-label="Next session">
          <div className="next-photo">
            <img src={HERO_PHOTO} alt="Outdoor pickleball courts" loading="lazy"
              onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }} />
            <div className="next-datebadge"><b>16</b><span>DEC · TUE</span></div>
            <span className="chip lime" style={{ position: "absolute", top: 12, right: 12, zIndex: 2 }}>
              <Users size={12} /> RSVP'd
            </span>
          </div>
          <div style={{ padding: "16px 20px 18px", display: "flex", flexDirection: "column", gap: 12, flex: 1 }}>
            <div className="spread">
              <div>
                <div className="eyebrow">Next session</div>
                <h3 className="display" style={{ fontSize: 19, letterSpacing: "-.02em", marginTop: 4 }}>Tuesday Night Dink-Off</h3>
              </div>
              <span className="countdown" title="Starts at 7:00 PM">
                <Clock3 size={13} style={{ verticalAlign: -2, marginRight: 5 }} />{countdown}
              </span>
            </div>
            <div className="event-meta" style={{ marginTop: 0 }}>
              <span><MapPin size={14} /> Riverside Courts · 7:00 – 9:30 PM</span>
              <span><Users size={14} /> Hosted by Maya Chen · 3 courts booked</span>
            </div>
            <div>
              <div className="spread" style={{ marginBottom: 7 }}>
                <span style={{ fontSize: 12.5, fontWeight: 700 }}>13 of 16 spots filled</span>
                <span className="almost-full">3 spots left</span>
              </div>
              <div className="spotbar"><i style={{ width: "81%" }} /></div>
            </div>
            <div style={{ borderTop: "1px dashed var(--line)", paddingTop: 12, display: "flex", flexDirection: "column", gap: 8 }}>
              <div className="eyebrow">Tonight's rotation</div>
              {[
                { court: "Court 3 · 7:20 PM", match: "You + Maya vs Priya + Sam" },
                { court: "Court 1 · 7:40 PM", match: "Jordan + Sofia vs Kenji + Diego" },
              ].map((r) => (
                <div key={r.court} className="spread" style={{ fontSize: 13 }}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 7, fontWeight: 700 }}>
                    <span style={{ width: 8, height: 8, borderRadius: 3, background: "var(--lime-deep)", display: "inline-block" }} />{r.match}
                  </span>
                  <span className="muted mono" style={{ fontSize: 11.5, fontWeight: 700 }}>{r.court}</span>
                </div>
              ))}
            </div>
            <div className="spread" style={{ marginTop: "auto" }}>
              <AvatarStack players={[PLAYERS[0], PLAYERS[1], PLAYERS[3], YOU]} max={4} />
              <button className="btn btn-ink sm" onClick={() => toast("You're on the list — court assignments post at 6:30 PM.")}>
                View details <ArrowRight size={14} />
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* ——— KPIs ——— */}
      <div className="kpi-grid">
        <div className="card kpi">
          <div className="k-head">
            <span className="k-ico" style={{ background: "#eefbcc", color: "#5d7d08" }}><Target size={18} /></span>
            <span className="k-delta up">▲ 0.08</span>
          </div>
          <div className="k-label">Dinkr rating</div>
          <div className="k-value">{stats.rating.toFixed(2)}</div>
          <span className="spark"><Sparkline points={[3.9, 4.0, 3.98, 4.1, 4.05, 4.18, 4.25]} /></span>
        </div>
        <div className="card kpi">
          <div className="k-head">
            <span className="k-ico" style={{ background: "#fff1ec", color: "#e64f2e" }}><Trophy size={18} /></span>
            <span className="k-delta up">▲ 2.1%</span>
          </div>
          <div className="k-label">Win rate</div>
          <div className="k-value">{Math.round(stats.winRate * 100)}%</div>
          <span className="spark"><Sparkline points={[58, 62, 60, 65, 63, 66, 68]} color="#ff6b4a" /></span>
        </div>
        <div className="card kpi">
          <div className="k-head">
            <span className="k-ico" style={{ background: "#e8f3ff", color: "#2b7de0" }}><Activity size={18} /></span>
            <span className="k-delta up">▲ 4 this mo</span>
          </div>
          <div className="k-label">Sessions played</div>
          <div className="k-value">{stats.sessions}</div>
          <span className="spark"><Sparkline points={[96, 104, 110, 108, 118, 124, 128]} color="#4aa8ff" /></span>
        </div>
        <div className="card kpi">
          <div className="k-head">
            <span className="k-ico" style={{ background: "#241b00", color: "#ffb020" }}><Flame size={18} /></span>
            <span className="k-delta up">Personal best 6</span>
          </div>
          <div className="k-label">Current streak</div>
          <div className="k-value">{stats.streak} <span style={{ fontSize: 16, color: "var(--faint)", fontWeight: 600 }}>wins</span></div>
          <span style={{ display: "flex", gap: 4, marginTop: 2 }}>
            {YOU.form.map((f, i) => <span key={i} className={`form-pill ${f === "W" ? "w" : "l"}`}>{f}</span>)}
          </span>
        </div>
      </div>

      {/* ——— Quick actions ——— */}
      <div className="section-title">
        <h2><span className="sec-ico"><Zap size={16} /></span> Jump back in</h2>
      </div>
      <div className="quick-grid">
        <button className="quick-tile" onClick={onNewSession}>
          <span className="q-ico" style={{ background: "var(--lime)", color: "var(--ink)" }}><Play size={19} /></span>
          <span><b>Start a session</b><p>Score a live game with tap-to-rally scoring and court view.</p></span>
        </button>
        <button className="quick-tile" onClick={() => onWatchLive(LIVE_PRESETS[0])}>
          <span className="q-ico" style={{ background: "#ffe4da", color: "#e64f2e" }}><Radio size={19} /></span>
          <span><b>Watch live</b><p>Maya &amp; Sofia are mid-battle on the show court right now.</p></span>
        </button>
        <button className="quick-tile" onClick={goEvents}>
          <span className="q-ico" style={{ background: "#e8f3ff", color: "#2b7de0" }}><CalendarDays size={19} /></span>
          <span><b>Find events</b><p>Socials, ladders and tournaments near you this week.</p></span>
        </button>
        <button className="quick-tile" onClick={goLeaderboard}>
          <span className="q-ico" style={{ background: "#241b00", color: "#ffb020" }}><Swords size={19} /></span>
          <span><b>Challenge a rival</b><p>Climb the Riverside ladder — you're 3 spots from Priya.</p></span>
        </button>
      </div>

      {/* ——— Live now ——— */}
      <div className="section-title">
        <h2><span className="sec-ico"><Radio size={16} /></span> Live now</h2>
        <button className="linkish" onClick={() => onWatchLive(LIVE_PRESETS[0])}>Watch show court <ChevronRight size={15} /></button>
      </div>
      <div className="live-strip">
        {LIVE_PRESETS.map((g) => (
          <button key={g.id} className="card live-card" onClick={() => onWatchLive(g)} aria-label={`Watch ${g.title}`}>
            <div className="spread">
              <span className="chip coral"><span className="live-dot" /> LIVE · {g.title}</span>
              <span className="chip"><Eye size={12} /> {g.watchers} watching</span>
            </div>
            <div className="live-vs">
              <div className="team-mini">
                <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <Avatar name={g.config.playersA[0]} size="sm" />
                  <b>{g.config.teamAName}</b>
                </span>
                <span>{g.config.playersA.join(" · ")}</span>
              </div>
              <div className="live-score">
                {g.startScore.a}<span style={{ color: "var(--faint)", margin: "0 4px" }}>–</span>{g.startScore.b}
              </div>
              <div className="team-mini" style={{ alignItems: "flex-end", textAlign: "right" }}>
                <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <b>{g.config.teamBName}</b>
                  <Avatar name={g.config.playersB[0]} size="sm" />
                </span>
                <span>{g.config.playersB.join(" · ")}</span>
              </div>
            </div>
            <div className="spread" style={{ marginTop: 14 }}>
              <span className="muted" style={{ fontSize: 12.5, fontWeight: 600, display: "inline-flex", gap: 5, alignItems: "center" }}>
                <MapPin size={13} /> {g.court} · {g.elapsedLabel}
              </span>
              <span className="btn btn-ink sm" style={{ pointerEvents: "none" }}><Play size={13} /> Watch</span>
            </div>
          </button>
        ))}
      </div>

      {/* ——— Activity + recent / leaderboard ——— */}
      <div className="dash-grid">
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <section className="card chart-wrap" aria-label="Weekly activity">
            <div className="spread">
              <div>
                <div className="eyebrow">Weekly activity</div>
                <h3 className="display" style={{ fontSize: 20, letterSpacing: "-.02em", marginTop: 4 }}>
                  {Math.floor(totalMinutes / 60)}h {totalMinutes % 60}m on court
                </h3>
              </div>
              <span className="chip lime"><Sparkles size={12} /> Best day · {bestDay.day} ({bestDay.minutes}m)</span>
            </div>
            <div className="week-bars">
              {WEEK_ACTIVITY.map((d, i) => (
                <div
                  key={d.day}
                  className={`wb ${i === todayIdx ? "today" : ""} ${selDay === i ? "sel" : ""}`}
                  onMouseEnter={() => setSelDay(i)} onMouseLeave={() => setSelDay(null)}
                  onClick={() => setSelDay(i)}
                  role="img" aria-label={`${d.day}: ${d.minutes} minutes`}
                >
                  <div className="bar" style={{ height: `${Math.max(6, (d.minutes / 150) * 100)}%` }}>
                    <span className="bar-tip">{d.minutes} min</span>
                  </div>
                  <span className="day">{d.day}</span>
                </div>
              ))}
            </div>
            <p className="muted" style={{ fontSize: 12.5, marginTop: 10 }}>
              {selDay !== null
                ? `${WEEK_ACTIVITY[selDay].day} — ${WEEK_ACTIVITY[selDay].minutes} minutes. ${WEEK_ACTIVITY[selDay].minutes >= 90 ? "Big session energy." : WEEK_ACTIVITY[selDay].minutes >= 45 ? "Solid run." : "Light day — tonight fixes that."}`
                : "Hover a day to see your court time. Saturday was your longest session."}
            </p>
          </section>

          <section className="card" aria-label="Recent matches" style={{ overflow: "hidden" }}>
            <div className="spread" style={{ padding: "18px 22px 8px" }}>
              <h3 className="display" style={{ fontSize: 18, letterSpacing: "-.02em" }}>Recent matches</h3>
              <span className="chip">{history.filter((h) => h.winner === "A").length}W – {history.filter((h) => h.winner === "B").length}L shown</span>
            </div>
            {history.slice(0, 5).map((m) => (
              <div className="match-row" key={m.id}>
                <span className={`result-badge ${m.winner === "A" ? "w" : "l"}`}>{m.winner === "A" ? "W" : "L"}</span>
                <Avatar name={m.opponentShort.split("/")[0].trim()} size="md" color={m.color} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 14.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{m.opponent}</div>
                  <div className="muted" style={{ fontSize: 12.5 }}>{m.meta} · {m.gamesLabel}</div>
                </div>
                <div className="match-score">
                  {m.detail}
                  <small>{m.dateLabel}</small>
                </div>
              </div>
            ))}
          </section>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <section className="card" aria-label="Leaderboard preview" style={{ overflow: "hidden" }}>
            <div className="spread" style={{ padding: "18px 22px 10px" }}>
              <h3 className="display" style={{ fontSize: 18, letterSpacing: "-.02em" }}>Riverside ladder</h3>
              <button className="linkish" onClick={goLeaderboard}>Full ranking <ChevronRight size={15} /></button>
            </div>
            {PLAYERS.slice(0, 5).map((p, i) => (
              <div className="lb-row" key={p.id} style={p.you ? { background: "#f6ffdf" } : undefined}>
                <span className={`lb-rank ${i < 3 ? "top" : ""}`}>{i + 1}</span>
                <Avatar name={p.name} size="md" color={p.color} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 14, display: "flex", gap: 6, alignItems: "center" }}>
                    {p.name} {p.you && <span className="chip lime" style={{ padding: "2px 8px", fontSize: 10 }}>YOU</span>}
                  </div>
                  <div className="muted" style={{ fontSize: 12 }}>{p.wins}W · {p.losses}L · {Math.round((p.wins / (p.wins + p.losses)) * 100)}%</div>
                </div>
                <Trend value={p.trend} />
                <span className="mono" style={{ fontWeight: 800, fontSize: 15, width: 38, textAlign: "right" }}>{p.rating.toFixed(2)}</span>
              </div>
            ))}
            <div className="lb-row" style={{ background: "var(--paper)", borderTop: "1px solid var(--line)" }}>
              <span className="lb-rank top">7</span>
              <Avatar name={YOU.name} size="md" color={YOU.color} />
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 700, fontSize: 14 }}>Alex Rivera <span className="muted" style={{ fontWeight: 600 }}>(you)</span></div>
                <div className="muted" style={{ fontSize: 12 }}>
                  {stats.rating >= 4.31 ? "Level with Priya — one win breaks the tie" : `${Math.max(0, Math.round((4.31 - stats.rating) * 100))} points behind Priya Nair`}
                </div>
              </div>
              <RatingRing rating={stats.rating} />
            </div>
          </section>

          <section className="card card-pad" aria-label="Coming up">
            <div className="spread">
              <h3 className="display" style={{ fontSize: 18, letterSpacing: "-.02em" }}>Coming up</h3>
              <button className="linkish" onClick={goEvents}>All events <ChevronRight size={15} /></button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 14, marginTop: 14 }}>
              {EVENTS.slice(0, 3).map((e) => (
                <button key={e.id} className="row" style={{ textAlign: "left", width: "100%" }} onClick={goEvents}>
                  <span className="event-date" style={{ width: 48, height: 52, borderRadius: 13 }}>
                    <b style={{ fontSize: 19 }}>{e.date}</b><span>{e.month}</span>
                  </span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ fontWeight: 700, fontSize: 14, display: "block", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{e.title}</span>
                    <span className="muted" style={{ fontSize: 12.5, display: "block" }}>{e.time} · {e.court}</span>
                  </span>
                  <ChevronRight size={16} color="var(--faint)" />
                </button>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

function TrendingUpSmall() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#c6f135" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <polyline points="22 7 13.5 15.5 8.5 10.5 2 17" /><polyline points="16 7 22 7 22 13" />
    </svg>
  );
}
