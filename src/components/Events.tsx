import { useMemo, useState } from "react";
import { CalendarDays, Check, Clock3, Gauge, MapPin, Play, Search, Sparkles } from "lucide-react";
import { COURTS, EVENTS, type GameEvent } from "../data";
import { AvatarStack } from "./ui";

const FILTERS = ["All", "Competitive", "Social", "Beginner Friendly", "Tournament"] as const;

export default function Events({
  rsvps,
  onToggleRsvp,
  onStartAtCourt,
}: {
  rsvps: Record<string, boolean>;
  onToggleRsvp: (ev: GameEvent) => void;
  onStartAtCourt: (court: string) => void;
}) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("All");
  const [query, setQuery] = useState("");

  const list = useMemo(
    () =>
      EVENTS.filter(
        (e) =>
          (filter === "All" || e.category === filter) &&
          (e.title.toLowerCase().includes(query.toLowerCase()) || e.court.toLowerCase().includes(query.toLowerCase()))
      ),
    [filter, query]
  );

  const startAt = (ev: GameEvent) => {
    const match = COURTS.find((c) => c.toLowerCase().includes(ev.court.split(" ")[0].toLowerCase())) ?? COURTS[0];
    onStartAtCourt(match);
  };

  return (
    <div className="view-enter">
      <div className="spread" style={{ alignItems: "flex-end", flexWrap: "wrap", marginBottom: 6 }}>
        <div>
          <div className="eyebrow" style={{ display: "flex", gap: 6, alignItems: "center" }}><CalendarDays size={13} color="var(--lime-deep)" /> Events &amp; open play</div>
          <h1 className="display" style={{ fontSize: "clamp(30px,4vw,42px)", letterSpacing: "-.04em", marginTop: 6 }}>Find your next run</h1>
          <p className="muted" style={{ marginTop: 8, maxWidth: 520, lineHeight: 1.55 }}>
            Ladders, socials and tournaments around Riverside. RSVP in one tap, then launch a live scored session right from the court.
          </p>
        </div>
        <span className="search-box">
          <Search size={16} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search events or courts…" aria-label="Search events" />
        </span>
      </div>

      <div className="filter-row" role="tablist" aria-label="Event category">
        {FILTERS.map((f) => (
          <button key={f} className={`filter-chip ${filter === f ? "active" : ""}`} onClick={() => setFilter(f)} role="tab" aria-selected={filter === f}>
            {f === "All" ? <Sparkles size={14} style={{ verticalAlign: -2, marginRight: 6 }} /> : null}{f}
          </button>
        ))}
        <span className="muted" style={{ alignSelf: "center", fontSize: 13, fontWeight: 600, marginLeft: 4 }}>{list.length} events</span>
      </div>

      {list.length === 0 ? (
        <div className="card card-pad" style={{ textAlign: "center", padding: "44px 20px" }}>
          <h3 className="display" style={{ fontSize: 19 }}>No events match that search</h3>
          <p className="muted" style={{ marginTop: 8 }}>Try a different filter — new sessions drop every Monday.</p>
          <button className="btn btn-ink sm" style={{ marginTop: 16 }} onClick={() => { setFilter("All"); setQuery(""); }}>Reset filters</button>
        </div>
      ) : (
        <div className="events-grid">
          {list.map((ev) => {
            const going = !!rsvps[ev.id];
            const taken = ev.spotsTaken + (going ? 1 : 0);
            const left = ev.spotsTotal - taken;
            const pct = Math.round((taken / ev.spotsTotal) * 100);
            return (
              <article className="card event-card" key={ev.id}>
                <div className="event-head">
                  <span className="event-date"><b>{ev.date}</b><span>{ev.month}</span></span>
                  <div style={{ minWidth: 0 }}>
                    <span className="chip" style={{ fontSize: 11 }}>{ev.category}</span>
                    <h3 style={{ marginTop: 7 }}>{ev.title}</h3>
                  </div>
                </div>
                <div style={{ padding: "0 20px" }}>
                  <div className="event-meta">
                    <span><Clock3 size={14} /> {ev.day} · {ev.time}</span>
                    <span><MapPin size={14} /> {ev.court}</span>
                    <span><Gauge size={14} /> Level {ev.level} · Hosted by {ev.host}</span>
                  </div>
                  <div style={{ marginTop: 14 }}>
                    <div className="spread" style={{ marginBottom: 7 }}>
                      <span style={{ fontSize: 12.5, fontWeight: 700 }}>{taken} of {ev.spotsTotal} going</span>
                      {left <= 3 ? <span className="almost-full">Only {left} left</span> : <span className="muted" style={{ fontSize: 12.5, fontWeight: 600 }}>{left} spots left</span>}
                    </div>
                    <div className="spotbar"><i style={{ width: `${pct}%`, background: left <= 3 ? "linear-gradient(90deg,#e64f2e,#ff6b4a)" : undefined }} /></div>
                  </div>
                </div>
                <div className="event-foot">
                  <AvatarStack players={ev.players} max={4} />
                  <span className="mono" style={{ fontWeight: 800, fontSize: 14 }}>{ev.price}</span>
                  <span style={{ flex: 1 }} />
                  <button className="btn btn-ghost sm" onClick={() => startAt(ev)} title="Start a scored session at this court"><Play size={13} /> Session</button>
                  <button className={`btn sm ${going ? "btn-primary" : "btn-ink"}`} onClick={() => onToggleRsvp(ev)} aria-pressed={going}>
                    {going ? <><Check size={14} strokeWidth={3} /> Going</> : "RSVP"}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
