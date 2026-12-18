import type { ReactNode } from "react";
import {
  CalendarDays,
  Clock3,
  MapPin,
  Swords,
} from "lucide-react";
import { deriveDashboardOverview } from "../domain/overview";
import type { ClubDatabase } from "../domain/types";

function ModuleHeader({
  eyebrow,
  title,
  intro,
  children,
}: {
  eyebrow: string;
  title: string;
  intro: string;
  children?: ReactNode;
}) {
  return (
    <header className="card card-pad module-head">
      <div className="eyebrow">{eyebrow}</div>
      <h1 className="display module-title">{title}</h1>
      <p className="muted module-intro">{intro}</p>
      {children && <div className="module-chips">{children}</div>}
    </header>
  );
}

function EmptyState({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return (
    <div className="empty-block" role="status">
      <span className="empty-ico" aria-hidden>{icon}</span>
      <div style={{ minWidth: 0 }}>
        <b className="display">{title}</b>
        <p className="muted">{text}</p>
      </div>
    </div>
  );
}

function formatLocalDate(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return date;
  const parsed = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(parsed.getTime())) return date;
  return parsed.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
}

function statusChip(status: string) {
  return <span className="chip">{status.replace(/-/g, " ")}</span>;
}

// ————— Events —————

export function EventsView({ db }: { db: ClubDatabase }) {
  const overview = deriveDashboardOverview(db);
  const venueName = (id: string | null) =>
    id ? db.venues.find((venue) => venue.id === id)?.name ?? "Unknown venue" : "Venue not assigned";

  return (
    <div className="view-enter">
      <ModuleHeader
        eyebrow="Module · Events"
        title="Events"
        intro="Club gatherings, friendly games, practice sessions, mini-tournaments, and special events. Event creation, participants, and attendance arrive in Phase 5."
      >
        <span className="chip lime"><CalendarDays size={13} /> {overview.eventsTotal} stored</span>
        <span className="chip">{overview.upcomingEvents} upcoming</span>
      </ModuleHeader>

      <section className="card" aria-label="Stored events">
        <div className="card-head spread">
          <div style={{ minWidth: 0 }}>
            <div className="eyebrow">Events</div>
            <h2 className="display card-title">All stored events</h2>
          </div>
          <span className="chip">{db.eventParticipants.length} participant record{db.eventParticipants.length === 1 ? "" : "s"}</span>
        </div>
        {db.events.length === 0 ? (
          <EmptyState
            icon={<CalendarDays size={18} />}
            title="No events stored yet"
            text="No sample events are loaded. Event creation, registration, check-in, and attendance history arrive in Phase 5. Capacity and waitlist enforcement stay blocked until the event capacity policy (§18.4) is approved."
          />
        ) : (
          <div className="list-stack">
            {db.events.map((event) => (
              <div className="list-row static" key={event.id}>
                <span className="event-date compact">
                  <b>{event.date.slice(8, 10) || "–"}</b>
                  <span>{formatLocalDate(event.date).slice(0, 3).toUpperCase()}</span>
                </span>
                <span className="list-main">
                  <b>{event.name}</b>
                  <span className="muted">
                    <Clock3 size={12} /> {formatLocalDate(event.date)} · {event.startTime}
                    {event.endTime ? `–${event.endTime}` : ""} · <MapPin size={12} /> {venueName(event.venueId)}
                    {event.type ? ` · ${event.type}` : ""}
                  </span>
                </span>
                {statusChip(event.status)}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

// ————— Tournaments —————

export function TournamentsView({ db }: { db: ClubDatabase }) {
  const overview = deriveDashboardOverview(db);

  return (
    <div className="view-enter">
      <ModuleHeader
        eyebrow="Module · Tournaments"
        title="Tournaments"
        intro="Tournament records, entries, pools, brackets, and recovery snapshots. Tournament setup and operations arrive in Phase 6 after the blocked competition rules are resolved."
      >
        <span className="chip lime"><Swords size={13} /> {overview.tournamentsTotal} stored</span>
        <span className="chip">{overview.tournamentsInProgress} in progress</span>
        <span className="chip">{db.tournamentSnapshots.length} snapshot{db.tournamentSnapshots.length === 1 ? "" : "s"}</span>
      </ModuleHeader>

      <div className="module-grid">
        <section className="card" aria-label="Stored tournaments">
          <div className="card-head spread">
            <div style={{ minWidth: 0 }}>
              <div className="eyebrow">Tournaments</div>
              <h2 className="display card-title">All stored tournaments</h2>
            </div>
            <span className="chip">{db.tournamentEntries.length} entr{db.tournamentEntries.length === 1 ? "y" : "ies"}</span>
          </div>
          {db.tournaments.length === 0 ? (
            <EmptyState
              icon={<Swords size={18} />}
              title="No tournaments stored yet"
              text="No tournament history is pre-populated. Creation, roster operations, scheduling, and bracket views arrive with the tournament phases once the owner approves the missing rules."
            />
          ) : (
            <div className="list-stack">
              {db.tournaments.map((tournament) => (
                <div className="list-row static" key={tournament.id}>
                  <span className="list-main">
                    <b>{tournament.name}</b>
                    <span className="muted">
                      {formatLocalDate(tournament.date)} · {tournament.startTime} · {tournament.tournamentFormat.replace(/-/g, " ")} ·{" "}
                      {tournament.format === "doubles" ? "Doubles" : "Singles"}
                    </span>
                  </span>
                  {statusChip(tournament.status)}
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="card card-pad" aria-label="Blocked tournament rules">
          <div className="eyebrow">Release gates</div>
          <h2 className="display card-title">Not generated in this build</h2>
          <ul className="plain-list">
            <li><b>Seeding, pools &amp; byes</b> — blocked (§18.5); no automatic seeding or pool distribution is assumed.</li>
            <li><b>Double elimination</b> — final reset rule unresolved (§18.6).</li>
            <li><b>Consolation</b> — structure and eligibility unresolved (§18.7).</li>
            <li><b>Swiss</b> — rounds, pairing, byes, and scoring unresolved (§18.8).</li>
            <li><b>Tournament operations</b> — forfeits, withdrawals, replacements, and bracket consequences unresolved (§18.9).</li>
            <li><b>Scheduling &amp; rest</b> — no guaranteed rest optimization until approved (§18.10).</li>
            <li><b>Snapshots</b> — retained without automatic pruning until a retention policy is approved (§18.11).</li>
          </ul>
        </section>
      </div>
    </div>
  );
}
