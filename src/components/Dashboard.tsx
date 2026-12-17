import { useMemo, useState, type ReactNode } from "react";
import {
  Activity,
  ArrowRight,
  CalendarDays,
  ChevronRight,
  Clock3,
  MapPin,
  Play,
  Settings,
  ShieldCheck,
  Sparkles,
  Swords,
  Trophy,
  Users,
  Volleyball,
  Zap,
} from "lucide-react";
import heroPhoto from "../assets/hero-court.jpg";
import { deriveDashboardOverview } from "../domain/overview";
import type { ClubDatabase, Event, Match, OpenPlaySession } from "../domain/types";
import type { ModuleRoute } from "../hooks/useHashRoute";
import { Avatar } from "./ui";

/**
 * Legacy type kept so the quarantined pre-v2 Leaderboard component still
 * compiles. It is not used by the new club experience.
 */
export interface DerivedStats {
  rating: number;
  winRate: number;
  sessions: number;
  streak: number;
  wins: number;
  losses: number;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

function parseLocalDate(date: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function eventDateParts(date: string): { day: string; month: string; weekday: string } {
  const parsed = parseLocalDate(date);
  if (!parsed) return { day: "–", month: "", weekday: "" };
  return {
    day: String(parsed.getDate()),
    month: MONTHS[parsed.getMonth()] ?? "",
    weekday: WEEKDAYS[parsed.getDay()] ?? "",
  };
}

function formatLocalDate(date: string): string {
  const parsed = parseLocalDate(date);
  if (!parsed) return date;
  return parsed.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

function formatTimestamp(iso: string | null): string {
  if (!iso) return "";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function sideName(match: Match, side: "A" | "B"): string {
  const names = match.sides[side].players.map((player) => player.name.trim()).filter(Boolean);
  if (names.length > 0) return names.join(" & ");
  const label = match.sides[side].label.trim();
  return label || `Side ${side}`;
}

function gamesSummary(match: Match): string {
  if (match.games.length === 0) return "No games recorded";
  return match.games
    .slice()
    .sort((a, b) => a.gameNumber - b.gameNumber)
    .map((game) => `${game.scoreA}–${game.scoreB}`)
    .join(", ");
}

function EmptyBlock({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return (
    <div className="empty-block">
      <span className="empty-ico" aria-hidden>{icon}</span>
      <div style={{ minWidth: 0 }}>
        <b className="display">{title}</b>
        <p className="muted">{text}</p>
      </div>
    </div>
  );
}

export type DashboardDataState = "new" | "stored" | "restored" | "recovered";

export default function Dashboard({
  db,
  navigate,
  dataState = "stored",
}: {
  db: ClubDatabase;
  navigate: (route: ModuleRoute) => void;
  dataState?: DashboardDataState;
}) {
  const overview = useMemo(() => deriveDashboardOverview(db), [db]);
  const nextSession = overview.sessions[0] ?? null;
  const [greeting] = useState(() => {
    const hour = new Date().getHours();
    return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  });
  const clubName = db.settings.clubName.trim();

  const venueName = (venueId: string | null): string => {
    if (!venueId) return "Venue not assigned";
    return db.venues.find((venue) => venue.id === venueId)?.name ?? "Venue not assigned";
  };

  const sessionVenue = (session: OpenPlaySession): string => venueName(session.venueId);
  const eventVenue = (event: Event): string => venueName(event.venueId);

  const rating = overview.ratingOverview;
  const isEmptyClub =
    overview.registeredPlayers === 0 &&
    overview.completedMatches === 0 &&
    overview.eventsTotal === 0 &&
    overview.tournamentsTotal === 0 &&
    overview.sessions.length === 0;
  const stateChip =
    dataState === "recovered"
      ? "Recovered · empty club database"
      : dataState === "restored"
        ? "Restored from backup"
        : dataState === "new"
          ? "New empty club database"
          : isEmptyClub
            ? "Empty club database on this device"
            : "Local-first club database";
  const heroSub =
    dataState === "recovered"
      ? "This new empty club database was created during recovery. The unreadable data was preserved in a rescue copy on this device first."
      : dataState === "restored"
        ? "Showing the records restored from your backup file. Every metric on this screen is derived from the canonical records stored on this device."
        : isEmptyClub
          ? "No demo players, matches, events or ratings are pre-filled. Add real records as each module becomes available — everything on this screen is derived from what is stored on this device."
          : "Every metric on this screen is derived from the canonical records stored on this device. Nothing is pre-filled or estimated.";

  const modules: Array<{
    id: ModuleRoute;
    title: string;
    text: string;
    icon: ReactNode;
    background: string;
    color: string;
  }> = [
    {
      id: "players",
      title: "Players",
      text: `${overview.registeredPlayers} stored · club directory and divisions`,
      icon: <Users size={19} />,
      background: "var(--lime)",
      color: "var(--ink)",
    },
    {
      id: "open-play",
      title: "Open Play",
      text: `${overview.plannedSessions + overview.activeSessions} planned or active session${overview.plannedSessions + overview.activeSessions === 1 ? "" : "s"} stored`,
      icon: <Play size={19} />,
      background: "#ffe4da",
      color: "#e64f2e",
    },
    {
      id: "ratings",
      title: "Ratings",
      text: `${db.ratingApplications.length} rating ledger entr${db.ratingApplications.length === 1 ? "y" : "ies"} stored`,
      icon: <Trophy size={19} />,
      background: "#e8f3ff",
      color: "#2b7de0",
    },
    {
      id: "events",
      title: "Events",
      text: `${overview.eventsTotal} event${overview.eventsTotal === 1 ? "" : "s"} stored`,
      icon: <CalendarDays size={19} />,
      background: "#241b00",
      color: "#ffb020",
    },
    {
      id: "tournaments",
      title: "Tournaments",
      text: `${overview.tournamentsTotal} tournament${overview.tournamentsTotal === 1 ? "" : "s"} stored`,
      icon: <Swords size={19} />,
      background: "#eefbcc",
      color: "#5d7d08",
    },
    {
      id: "settings",
      title: "Settings",
      text: "Club configuration, default divisions and backups",
      icon: <Settings size={19} />,
      background: "var(--paper-2)",
      color: "var(--ink-soft)",
    },
  ];

  return (
    <div className="view-enter">
      {/* ——— Hero + next session ——— */}
      <div className="hero">
        <section className="hero-main" aria-label="Club overview">
          <svg className="hero-court-lines" width="340" height="260" viewBox="0 0 340 260" fill="none" aria-hidden>
            <rect x="10" y="10" width="320" height="240" rx="6" stroke="#fff" strokeWidth="3" />
            <line x1="170" y1="10" x2="170" y2="250" stroke="#fff" strokeWidth="3" />
            <line x1="62" y1="10" x2="62" y2="250" stroke="#fff" strokeWidth="3" />
            <line x1="278" y1="10" x2="278" y2="250" stroke="#fff" strokeWidth="3" />
            <line x1="10" y1="130" x2="330" y2="130" stroke="#fff" strokeWidth="3" />
          </svg>
          <div>
            <span className="chip lime" style={{ marginBottom: 16 }}>
              {isEmptyClub || dataState === "restored" || dataState === "recovered" ? <ShieldCheck size={13} /> : <Sparkles size={13} />}
              {stateChip}
            </span>
            <h1>{greeting}, host.<br />Run your <span className="hl">club</span> here.</h1>
            <p className="sub">
              {clubName ? `${clubName} · ` : ""}
              {heroSub}
            </p>
            <div className="hero-actions">
              <button className="btn btn-primary lg" onClick={() => navigate("players")}>
                <Users size={17} strokeWidth={2.6} /> Open players
              </button>
              <button
                className="btn lg"
                style={{ background: "rgba(255,255,255,.12)", color: "#fff", borderColor: "rgba(255,255,255,.2)" }}
                onClick={() => navigate("open-play")}
              >
                <Play size={17} /> Open Play
              </button>
            </div>
          </div>
          <div className="hero-meta">
            <div className="hm"><b>{overview.registeredPlayers}</b><span>Registered players</span></div>
            <div className="hm"><b>{overview.activePlayers}</b><span>Active players</span></div>
            <div className="hm"><b>{overview.completedMatches}</b><span>Completed matches</span></div>
            <div className="hm"><b>{overview.upcomingEvents}</b><span>Upcoming events</span></div>
          </div>
        </section>

        <section className="card next-card" aria-label="Next Open Play session">
          <div className="next-photo">
            <img
              src={heroPhoto}
              alt="Pickleball court"
              loading="lazy"
              onError={(event) => { (event.target as HTMLImageElement).style.display = "none"; }}
            />
            <span className="chip lime next-photo-chip"><CalendarDays size={12} /> Open Play</span>
          </div>
          <div className="next-body">
            {nextSession ? (
              <>
                <div className="spread" style={{ alignItems: "flex-start" }}>
                  <div style={{ minWidth: 0 }}>
                    <div className="eyebrow">Next Open Play session</div>
                    <h3 className="display next-title">{nextSession.name}</h3>
                  </div>
                  <span className="chip">{nextSession.status === "active" ? "Active" : "Planned"}</span>
                </div>
                <div className="event-meta" style={{ marginTop: 0 }}>
                  <span><Clock3 size={14} /> {formatLocalDate(nextSession.date)} · {nextSession.startTime}{nextSession.endTime ? `–${nextSession.endTime}` : ""}</span>
                  <span><MapPin size={14} /> {sessionVenue(nextSession)}</span>
                  <span><Users size={14} /> {nextSession.format === "doubles" ? "Doubles" : "Singles"}</span>
                </div>
                <button className="btn btn-ink sm next-action" onClick={() => navigate("open-play")}>
                  Open Open Play <ArrowRight size={14} />
                </button>
              </>
            ) : (
              <>
                <div>
                  <div className="eyebrow">Next session</div>
                  <h3 className="display next-title">Nothing scheduled yet</h3>
                </div>
                <p className="muted next-empty-text">
                  No sessions are pre-filled. Planned and active Open Play sessions will appear here once session
                  creation is available.
                </p>
                <button className="btn btn-ink sm next-action" onClick={() => navigate("open-play")}>
                  Open Open Play <ArrowRight size={14} />
                </button>
              </>
            )}
          </div>
        </section>
      </div>

      {/* ——— KPIs (derived only) ——— */}
      <div className="kpi-grid">
        <div className="card kpi">
          <div className="k-head">
            <span className="k-ico" style={{ background: "#eefbcc", color: "#5d7d08" }}><Users size={18} /></span>
            <span className="k-delta neutral">{overview.activePlayers} active</span>
          </div>
          <div className="k-label">Registered players</div>
          <div className="k-value">{overview.registeredPlayers}</div>
          <div className="k-note">
            {overview.registeredPlayers === 0
              ? "No players stored yet"
              : `${overview.inactivePlayers} inactive · ${overview.venues} venue${overview.venues === 1 ? "" : "s"}`}
          </div>
        </div>
        <div className="card kpi">
          <div className="k-head">
            <span className="k-ico" style={{ background: "#fff1ec", color: "#e64f2e" }}><Trophy size={18} /></span>
            <span className="k-delta neutral">{overview.eligibleCompletedMatches} rating-eligible</span>
          </div>
          <div className="k-label">Completed matches</div>
          <div className="k-value">{overview.completedMatches}</div>
          <div className="k-note">
            {overview.completedMatches === 0
              ? "No results recorded yet"
              : `${overview.scheduledMatches} scheduled · ${overview.inProgressMatches} in progress`}
          </div>
        </div>
        <div className="card kpi">
          <div className="k-head">
            <span className="k-ico" style={{ background: "#e8f3ff", color: "#2b7de0" }}><CalendarDays size={18} /></span>
            <span className="k-delta neutral">{overview.eventsTotal} total</span>
          </div>
          <div className="k-label">Upcoming events</div>
          <div className="k-value">{overview.upcomingEvents}</div>
          <div className="k-note">
            {overview.eventsTotal === 0 ? "No events stored yet" : `${overview.upcomingEvents} planned or active from today`}
          </div>
        </div>
        <div className="card kpi">
          <div className="k-head">
            <span className="k-ico" style={{ background: "#241b00", color: "#ffb020" }}><Activity size={18} /></span>
            <span className="k-delta neutral">{overview.liveMatchSnapshots} live snapshot{overview.liveMatchSnapshots === 1 ? "" : "s"}</span>
          </div>
          <div className="k-label">Active matches</div>
          <div className="k-value">{overview.inProgressMatches}</div>
          <div className="k-note">
            {overview.inProgressMatches === 0 ? "No courts in play" : `${overview.plannedSessions} planned session${overview.plannedSessions === 1 ? "" : "s"}`}
          </div>
        </div>
      </div>

      {/* ——— Module navigation ——— */}
      <div className="section-title">
        <h2><span className="sec-ico"><Zap size={16} /></span> Club modules</h2>
      </div>
      <div className="quick-grid quick-grid-modules">
        {modules.map((module) => (
          <button key={module.id} className="quick-tile" onClick={() => navigate(module.id)}>
            <span className="q-ico" style={{ background: module.background, color: module.color }}>{module.icon}</span>
            <span style={{ minWidth: 0 }}>
              <b>{module.title}</b>
              <p>{module.text}</p>
            </span>
          </button>
        ))}
      </div>

      {/* ——— Operational overview ——— */}
      <div className="dash-grid">
        <div className="dash-col">
          <section className="card" aria-label="Recent completed matches">
            <div className="card-head spread">
              <div style={{ minWidth: 0 }}>
                <div className="eyebrow">Match results</div>
                <h3 className="display card-title">Recent completed matches</h3>
              </div>
              <span className="chip">{overview.completedMatches} total</span>
            </div>
            {overview.recentMatches.length === 0 ? (
              <EmptyBlock
                icon={<Swords size={18} />}
                title="No completed matches yet"
                text="Completed match results will appear here once match scoring is connected to the club database. Scheduled and in-progress matches never count as played."
              />
            ) : (
              overview.recentMatches.map((match) => (
                <div className="match-row" key={match.id}>
                  <span className={`result-badge ${match.winner === "A" ? "w" : "l"}`} aria-label={`Side ${match.winner ?? "A"} won`}>
                    {match.winner ?? "–"}
                  </span>
                  <Avatar name={sideName(match, "A")} size="md" />
                  <div className="match-main">
                    <div className="match-title">{sideName(match, "A")} vs {sideName(match, "B")}</div>
                    <div className="muted match-sub">
                      {match.format === "doubles" ? "Doubles" : "Singles"} · {match.games.length} game{match.games.length === 1 ? "" : "s"}
                      {match.ratingEligibility.eligible ? " · Rating-eligible" : " · Not rating-eligible"}
                    </div>
                  </div>
                  <div className="match-score">
                    {gamesSummary(match)}
                    <small>{formatTimestamp(match.completedAt)}</small>
                  </div>
                </div>
              ))
            )}
          </section>

          <section className="card card-pad" aria-label="Rating overview">
            <div className="spread" style={{ alignItems: "flex-start" }}>
              <div style={{ minWidth: 0 }}>
                <div className="eyebrow">Rating overview</div>
                <h3 className="display card-title">Classification distribution</h3>
              </div>
              <span className="chip">Official formula pending approval</span>
            </div>
            {overview.registeredPlayers === 0 ? (
              <EmptyBlock
                icon={<Volleyball size={18} />}
                title="No player ratings yet"
                text="When players exist, classification is derived from rating-eligible completed matches: Provisional 0–8, Developing 9–19, Established 20+. No rating formula is active in this build."
              />
            ) : (
              <>
                <div className="rating-overview-row">
                  <div className="stat-box">
                    <b>{rating.average === null ? "—" : rating.average.toFixed(2)}</b>
                    <span>Average rating</span>
                  </div>
                  <div className="stat-box">
                    <b>{rating.minimum === null ? "—" : rating.minimum.toFixed(2)}</b>
                    <span>Lowest stored</span>
                  </div>
                  <div className="stat-box">
                    <b>{rating.maximum === null ? "—" : rating.maximum.toFixed(2)}</b>
                    <span>Highest stored</span>
                  </div>
                </div>
                <div className="classification-row">
                  <span className="chip">Provisional · {rating.classifications.Provisional}</span>
                  <span className="chip">Developing · {rating.classifications.Developing}</span>
                  <span className="chip">Established · {rating.classifications.Established}</span>
                </div>
              </>
            )}
          </section>

          <section className="card" aria-label="Recent activity">
            <div className="card-head spread">
              <div style={{ minWidth: 0 }}>
                <div className="eyebrow">Audit trail</div>
                <h3 className="display card-title">Recent activity</h3>
              </div>
              <span className="chip">{db.activityLog.length} entr{db.activityLog.length === 1 ? "y" : "ies"}</span>
            </div>
            {overview.recentActivity.length === 0 ? (
              <EmptyBlock
                icon={<Activity size={18} />}
                title="No activity yet"
                text="Activity entries are recorded as the host makes changes in Dinkr. This database starts with no fake history."
              />
            ) : (
              overview.recentActivity.map((entry) => (
                <div className="activity-row" key={entry.id}>
                  <span className="activity-dot" aria-hidden />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="activity-summary">{entry.summary || entry.action}</div>
                    <div className="muted match-sub">{entry.action} · {entry.entityType}{entry.entityId ? ` · ${entry.entityId}` : ""}</div>
                  </div>
                  <time className="activity-time">{formatTimestamp(entry.timestamp)}</time>
                </div>
              ))
            )}
          </section>
        </div>

        <div className="dash-col">
          <section className="card" aria-label="Planned and active Open Play sessions">
            <div className="card-head spread">
              <div style={{ minWidth: 0 }}>
                <div className="eyebrow">Sessions</div>
                <h3 className="display card-title">Planned &amp; active Open Play</h3>
              </div>
              <button className="linkish" onClick={() => navigate("open-play")}>
                Module <ChevronRight size={15} />
              </button>
            </div>
            {overview.sessions.length === 0 ? (
              <EmptyBlock
                icon={<Play size={18} />}
                title="No Open Play sessions yet"
                text="Planned and active sessions will appear here. Session setup and court operations arrive with a later phase."
              />
            ) : (
              overview.sessions.slice(0, 4).map((session) => {
                const date = eventDateParts(session.date);
                return (
                  <button key={session.id} className="row list-row" onClick={() => navigate("open-play")}>
                    <span className="event-date compact"><b>{date.day}</b><span>{date.month}</span></span>
                    <span className="list-main">
                      <b>{session.name}</b>
                      <span className="muted">{session.startTime}{session.endTime ? `–${session.endTime}` : ""} · {sessionVenue(session)}</span>
                    </span>
                    <span className="chip">{session.status === "active" ? "Active" : "Planned"}</span>
                  </button>
                );
              })
            )}
          </section>

          <section className="card" aria-label="Upcoming events">
            <div className="card-head spread">
              <div style={{ minWidth: 0 }}>
                <div className="eyebrow">Events</div>
                <h3 className="display card-title">Upcoming events</h3>
              </div>
              <button className="linkish" onClick={() => navigate("events")}>
                Module <ChevronRight size={15} />
              </button>
            </div>
            {overview.upcomingEventList.length === 0 ? (
              <EmptyBlock
                icon={<CalendarDays size={18} />}
                title="No upcoming events yet"
                text="Events you add will appear here. No sample events are loaded, and capacity or waitlist rules are not enforced yet."
              />
            ) : (
              overview.upcomingEventList.slice(0, 4).map((event) => {
                const date = eventDateParts(event.date);
                return (
                  <button key={event.id} className="row list-row" onClick={() => navigate("events")}>
                    <span className="event-date compact"><b>{date.day}</b><span>{date.month}</span></span>
                    <span className="list-main">
                      <b>{event.name}</b>
                      <span className="muted">{event.startTime} · {eventVenue(event)}</span>
                    </span>
                    <span className="chip">{event.status === "active" ? "Active" : "Planned"}</span>
                  </button>
                );
              })
            )}
          </section>

          <section className="card card-pad" aria-label="Tournament progress">
            <div className="spread" style={{ alignItems: "flex-start" }}>
              <div style={{ minWidth: 0 }}>
                <div className="eyebrow">Tournaments</div>
                <h3 className="display card-title">Tournament progress</h3>
              </div>
              <button className="linkish" onClick={() => navigate("tournaments")}>
                Module <ChevronRight size={15} />
              </button>
            </div>
            {overview.tournamentsTotal === 0 ? (
              <EmptyBlock
                icon={<Trophy size={18} />}
                title="No tournaments yet"
                text="Tournament records, brackets and snapshots will appear here when tournament operations are implemented."
              />
            ) : (
              <div className="tournament-summary">
                <div className="stat-box"><b>{overview.tournamentsTotal}</b><span>Total</span></div>
                <div className="stat-box"><b>{overview.tournamentsInProgress}</b><span>In progress</span></div>
                <div className="stat-box"><b>{overview.tournamentsDraft}</b><span>Draft</span></div>
                <div className="stat-box"><b>{db.tournamentSnapshots.length}</b><span>Snapshots</span></div>
              </div>
            )}
          </section>

          <section className="card card-pad" aria-label="Venues and courts">
            <div className="eyebrow">Facilities</div>
            <h3 className="display card-title">Venues &amp; courts</h3>
            {overview.venues === 0 && overview.courts === 0 ? (
              <EmptyBlock
                icon={<MapPin size={18} />}
                title="No venues or courts yet"
                text="Venues and courts you add in Settings will be available for sessions, events and tournaments."
              />
            ) : (
              <p className="muted" style={{ fontSize: 13, marginTop: 10, lineHeight: 1.5 }}>
                {overview.venues} venue{overview.venues === 1 ? "" : "s"} and {overview.courts} court{overview.courts === 1 ? "" : "s"} stored on this device.
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
