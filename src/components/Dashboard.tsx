import { useMemo, useState, type ReactNode } from "react";
import {
  Activity,
  ArrowRight,
  CalendarDays,
  ChevronRight,
  MapPin,
  Play,
  Plus,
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
import type { RunCommand } from "../app/executeCommand";
import { deriveClubDashboard } from "../domain/projections/dashboard";
import type { ClubDatabase } from "../domain/types";
import type { ModuleRoute, RouteParams } from "../hooks/useHashRoute";
import MatchesCard from "./matches/MatchesCard";
import MatchHost from "./matches/MatchHost";
import MatchSetupDialog from "./matches/MatchSetupDialog";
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

function formatTimestamp(iso: string | null): string {
  if (!iso) return "";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function formatDayTime(date: string, startTime: string): string {
  const parsed = new Date(`${date}T${startTime}`);
  if (Number.isNaN(parsed.getTime())) return date;
  return parsed.toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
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

const CLASSIFICATION_BANDS = [
  { label: "Provisional", range: "0–8 eligible matches" },
  { label: "Developing", range: "9–19 eligible matches" },
  { label: "Established", range: "20+ eligible matches" },
] as const;

export default function Dashboard({
  db,
  navigate,
  runCommand,
  dataState = "stored",
}: {
  db: ClubDatabase;
  navigate: (route: ModuleRoute, params?: RouteParams) => void;
  runCommand: RunCommand;
  dataState?: DashboardDataState;
}) {
  const dashboard = useMemo(() => deriveClubDashboard(db), [db]);
  const { overview, orderedDivisions, recentPlayers, unassessedPlayers, recentActivity } = dashboard;
  const [greeting] = useState(() => {
    const hour = new Date().getHours();
    return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  });
  const [activeMatchId, setActiveMatchId] = useState<string | null>(null);
  const [matchSetupOpen, setMatchSetupOpen] = useState(false);

  if (activeMatchId) {
    return (
      <MatchHost
        db={db}
        matchId={activeMatchId}
        runCommand={runCommand}
        onExit={() => setActiveMatchId(null)}
      />
    );
  }

  const clubName = dashboard.clubName.trim();
  const rating = overview.ratingOverview;
  const assessedPlayers = overview.registeredPlayers - unassessedPlayers.length;
  const venueName = (venueId: string | null) => (venueId ? db.venues.find((venue) => venue.id === venueId)?.name ?? null : null);
  const nextSession = overview.sessions[0] ?? null;
  const nextEvent = overview.upcomingEventList[0] ?? null;

  const isEmptyClub =
    overview.registeredPlayers === 0 &&
    overview.completedMatches === 0 &&
    overview.eventsTotal === 0 &&
    overview.tournamentsTotal === 0 &&
    overview.sessions.length === 0 &&
    overview.venues === 0 &&
    overview.courts === 0;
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
        ? "Showing the records restored from your backup file. Every number on this screen is derived from the canonical records stored on this device."
        : isEmptyClub
          ? "No demo players, matches, events or ratings are pre-filled. Register your first player or configure your club in Settings — every number here is derived from what is stored on this device."
          : "Every number on this screen is derived from the club records stored on this device. Nothing is pre-filled or estimated.";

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
      text: `${overview.registeredPlayers} registered · ${overview.activePlayers} active`,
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
      text: "Club details, divisions, facilities and backups",
      icon: <Settings size={19} />,
      background: "var(--paper-2)",
      color: "var(--ink-soft)",
    },
  ];

  return (
    <div className="view-enter">
      {/* ——— Hero + club record ——— */}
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
                onClick={() => navigate("settings")}
              >
                <Settings size={17} /> Club settings
              </button>
            </div>
          </div>
          <div className="hero-meta">
            <div className="hm"><b>{overview.registeredPlayers}</b><span>Registered players</span></div>
            <div className="hm"><b>{overview.activePlayers}</b><span>Active players</span></div>
            <div className="hm"><b>{dashboard.activeDivisionCount}</b><span>Active divisions</span></div>
            <div className="hm"><b>{overview.courts}</b><span>Courts stored</span></div>
          </div>
        </section>

        <section className="card next-card" aria-label="Club details">
          <div className="next-photo">
            <img
              src={heroPhoto}
              alt="Pickleball court"
              loading="lazy"
              onError={(event) => { (event.target as HTMLImageElement).style.display = "none"; }}
            />
            <span className="chip lime next-photo-chip"><ShieldCheck size={12} /> Club record</span>
          </div>
          <div className="next-body">
            <div className="eyebrow">Club on this device</div>
            <h3 className="display next-title">{clubName || "Your club"}</h3>
            <p className="muted next-empty-text">
              {dashboard.clubDetails.trim() || "No club details set yet. Add a club name and description in Settings."}
            </p>
            <div className="event-meta" style={{ marginTop: 0 }}>
              <span><Users size={14} /> {overview.registeredPlayers} registered</span>
              <span><MapPin size={14} /> {overview.venues} venue{overview.venues === 1 ? "" : "s"} · {overview.courts} court{overview.courts === 1 ? "" : "s"}</span>
              <span><Trophy size={14} /> {dashboard.activeDivisionCount} active division{dashboard.activeDivisionCount === 1 ? "" : "s"}</span>
            </div>
            <button className="btn btn-ink sm next-action" onClick={() => navigate("settings")}>
              Open settings <ArrowRight size={14} />
            </button>
          </div>
        </section>
      </div>

      {/* ——— KPIs (derived only) ——— */}
      <div className="kpi-grid">
        <div className="card kpi">
          <div className="k-head">
            <span className="k-ico" style={{ background: "#eefbcc", color: "#5d7d08" }}><Users size={18} /></span>
            <span className="k-delta neutral">{overview.inactivePlayers} inactive</span>
          </div>
          <div className="k-label">Active players</div>
          <div className="k-value">{overview.activePlayers}</div>
          <div className="k-note">Inactive players are kept, with history, and excluded from new selection.</div>
        </div>
        <div className="card kpi">
          <div className="k-head">
            <span className="k-ico" style={{ background: "#e8f3ff", color: "#2b7de0" }}><Volleyball size={18} /></span>
            <span className="k-delta neutral">Derived</span>
          </div>
          <div className="k-label">Provisional players</div>
          <div className="k-value">{rating.classifications.Provisional}</div>
          <div className="k-note">Developing {rating.classifications.Developing} · Established {rating.classifications.Established}</div>
        </div>
        <div className="card kpi">
          <div className="k-head">
            <span className="k-ico" style={{ background: "#fff1ec", color: "#e64f2e" }}><Zap size={18} /></span>
            <span className="k-delta neutral">{dashboard.activeDivisionCount} active</span>
          </div>
          <div className="k-label">Divisions with active players</div>
          <div className="k-value">{dashboard.divisionsWithActivePlayers}</div>
          <div className="k-note">Of {orderedDivisions.length} configured divisions. Host-assigned, never inferred from rating.</div>
        </div>
        <div className="card kpi">
          <div className="k-head">
            <span className="k-ico" style={{ background: "#241b00", color: "#ffb020" }}><ShieldCheck size={18} /></span>
            <span className="k-delta neutral">{unassessedPlayers.length === 0 ? "All assessed" : `${unassessedPlayers.length} unassessed`}</span>
          </div>
          <div className="k-label">Players with a baseline</div>
          <div className="k-value">{assessedPlayers}</div>
          <div className="k-note">Initial assessments are baselines, never match results.</div>
        </div>
      </div>

      {(nextSession || nextEvent) && (
        <section className="nextup" aria-label="Next up">
          {nextSession && (
            <button
              type="button"
              className="nextup-card"
              onClick={() => navigate("open-play", { session: nextSession.id })}
            >
              <span className="nu-ico lime"><Play size={17} /></span>
              <span className="nu-main">
                <span className="eyebrow">Open Play · {nextSession.status}</span>
                <b>{nextSession.name}</b>
                <span className="muted">
                  {formatDayTime(nextSession.date, nextSession.startTime)} · {venueName(nextSession.venueId) ?? "No venue"}
                </span>
              </span>
              <ArrowRight size={16} aria-hidden />
            </button>
          )}
          {nextEvent && (
            <button
              type="button"
              className="nextup-card"
              onClick={() => navigate("events", { event: nextEvent.id })}
            >
              <span className="nu-ico" style={{ background: "#ffe4da", color: "#e64f2e" }}>
                <CalendarDays size={17} />
              </span>
              <span className="nu-main">
                <span className="eyebrow">Event · {nextEvent.status}</span>
                <b>{nextEvent.name}</b>
                <span className="muted">
                  {formatDayTime(nextEvent.date, nextEvent.startTime)} · {venueName(nextEvent.venueId) ?? "No venue"}
                </span>
              </span>
              <ArrowRight size={16} aria-hidden />
            </button>
          )}
        </section>
      )}

      {/* ——— Club detail grid ——— */}
      <div className="dash-grid">
        <div className="dash-col">
          <MatchesCard db={db} runCommand={runCommand} onOpenMatch={setActiveMatchId} />

          <section className="card card-pad" aria-label="Player classification distribution">
            <div className="spread" style={{ alignItems: "flex-start" }}>
              <div style={{ minWidth: 0 }}>
                <div className="eyebrow">All registered players</div>
                <h3 className="display card-title">Provisional · Developing · Established</h3>
              </div>
              <span className="chip">Eligible matches only</span>
            </div>
            {overview.registeredPlayers === 0 ? (
              <EmptyBlock
                icon={<Volleyball size={18} />}
                title="No players to classify yet"
                text="Classification is derived from eligible completed matches once players and match records exist. Nothing is estimated."
              />
            ) : (
              <div className="list-stack">
                {CLASSIFICATION_BANDS.map((band) => (
                  <div className="list-row static" key={band.label}>
                    <span className="list-main">
                      <b>{band.label}</b>
                      <span className="muted">{band.range}</span>
                    </span>
                    <span className="chip">{rating.classifications[band.label]}</span>
                  </div>
                ))}
              </div>
            )}
            <p className="muted module-note">
              Classification comes from eligible completed matches, never from numerical rating or club division.
              {unassessedPlayers.length > 0
                ? ` ${unassessedPlayers.length} player${unassessedPlayers.length === 1 ? "" : "s"} have no baseline assessment yet.`
                : " Every registered player has a baseline assessment."}
            </p>
          </section>

          <section className="card" aria-label="Division distribution">
            <div className="card-head spread">
              <div style={{ minWidth: 0 }}>
                <div className="eyebrow">Divisions</div>
                <h3 className="display card-title">Players by club division</h3>
              </div>
              <button className="linkish" onClick={() => navigate("settings")}>
                Manage <ChevronRight size={15} />
              </button>
            </div>
            <div className="list-stack">
              {orderedDivisions.map((division, index) => (
                <div className="list-row static" key={division.id}>
                  <span className="mono" style={{ fontWeight: 800, color: "var(--faint)", width: 18 }}>{index + 1}</span>
                  <span className="list-main">
                    <b>{division.name}</b>
                    <span className="muted">
                      {division.activePlayers === 0 ? "No active players" : `${division.activePlayers} active`}
                      {" · "}
                      {division.inactivePlayers} inactive
                    </span>
                  </span>
                  {!division.active && <span className="chip">Division inactive</span>}
                </div>
              ))}
            </div>
            <p className="muted module-note" style={{ padding: "0 22px 18px" }}>
              Divisions are assigned by the host. A player&apos;s numerical rating or classification never changes their division.
            </p>
          </section>

          <section className="card" aria-label="Recently registered players">
            <div className="card-head spread">
              <div style={{ minWidth: 0 }}>
                <div className="eyebrow">Players</div>
                <h3 className="display card-title">Recently registered</h3>
              </div>
              <button className="linkish" onClick={() => navigate("players")}>
                Directory <ChevronRight size={15} />
              </button>
            </div>
            {recentPlayers.length === 0 ? (
              <EmptyBlock
                icon={<Users size={18} />}
                title="No players stored yet"
                text="Register the first club member from the Players module. Nothing is pre-filled."
              />
            ) : (
              recentPlayers.map((row) => (
                <button
                  className="list-row"
                  key={row.player.id}
                  onClick={() => navigate("players", { player: row.player.id })}
                  aria-label={`Open profile for ${row.player.fullName}`}
                >
                  <Avatar name={row.player.fullName} size="md" src={row.player.avatarUrl || null} />
                  <span className="list-main">
                    <b>{row.player.fullName}</b>
                    <span className="muted">
                      {row.divisionName ?? "Unknown division"} · Rating {row.player.rating.toFixed(2)} ·{" "}
                      {row.classification} ({row.eligibleMatchCount} eligible)
                    </span>
                  </span>
                  <span className={`chip ${row.player.status === "active" ? "lime" : ""}`}>
                    {row.player.status === "active" ? "Active" : "Inactive"}
                  </span>
                </button>
              ))
            )}
          </section>
        </div>

        <div className="dash-col">
          <section className="card card-pad" aria-label="Quick actions">
            <div className="eyebrow">Quick actions</div>
            <h3 className="display card-title">Keep the club moving</h3>
            <div className="filter-row" style={{ padding: 0, margin: "12px 0 0" }}>
              <button type="button" className="btn btn-primary sm" onClick={() => navigate("players")}>
                <Users size={14} /> Add player
              </button>
              <button type="button" className="btn btn-ghost sm" onClick={() => navigate("open-play")}>
                <Play size={14} /> Start Open Play
              </button>
              <button type="button" className="btn btn-ghost sm" onClick={() => navigate("events")}>
                <CalendarDays size={14} /> Create event
              </button>
              <button type="button" className="btn btn-ghost sm" onClick={() => navigate("tournaments")}>
                <Swords size={14} /> Create tournament
              </button>
              <button type="button" className="btn btn-ghost sm" onClick={() => setMatchSetupOpen(true)}>
                <Plus size={14} /> Record result
              </button>
            </div>
          </section>

          <section className="card" aria-label="Recent club activity">
            <div className="card-head spread">
              <div style={{ minWidth: 0 }}>
                <div className="eyebrow">Audit trail</div>
                <h3 className="display card-title">Recent activity</h3>
              </div>
              <span className="chip">{db.activityLog.length} entr{db.activityLog.length === 1 ? "y" : "ies"}</span>
            </div>
            {recentActivity.length === 0 ? (
              <EmptyBlock
                icon={<Activity size={18} />}
                title="No activity yet"
                text="Changes made in Dinkr are recorded here with real timestamps. This database starts with no fake history."
              />
            ) : (
              recentActivity.map(({ entry, target }) => {
                const content = (
                  <>
                    <span className="activity-dot" aria-hidden />
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="activity-summary">{entry.summary || entry.action}</div>
                      <div className="muted match-sub">{entry.action} · {formatTimestamp(entry.timestamp)}</div>
                    </div>
                    {target && <ChevronRight size={15} aria-hidden />}
                  </>
                );
                return target ? (
                  <button
                    className="activity-row activity-link"
                    key={entry.id}
                    onClick={() => navigate(target.route, target.playerId ? { player: target.playerId } : undefined)}
                    aria-label={`Open ${target.route === "players" ? "player" : "settings"} for activity: ${entry.summary || entry.action}`}
                  >
                    {content}
                  </button>
                ) : (
                  <div className="activity-row" key={entry.id}>{content}</div>
                );
              })
            )}
          </section>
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

      <p className="rule-note" style={{ marginTop: 18 }}>
        <b>Data local-first.</b> Every figure on this page is derived from the club database on this device. Nothing is
        pre-filled, estimated, or simulated.
      </p>

      {matchSetupOpen && (
        <MatchSetupDialog
          db={db}
          runCommand={runCommand}
          onClose={() => setMatchSetupOpen(false)}
          onOpenMatch={(matchId) => {
            setMatchSetupOpen(false);
            setActiveMatchId(matchId);
          }}
        />
      )}
    </div>
  );
}
