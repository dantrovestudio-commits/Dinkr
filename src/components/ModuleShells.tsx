import type { ReactNode } from "react";
import {
  Activity,
  CalendarDays,
  Clock3,
  MapPin,
  Play,
  Settings as SettingsIcon,
  ShieldCheck,
  Swords,
  Trophy,
  Users,
} from "lucide-react";
import { deriveDashboardOverview, type RatingClassification } from "../domain/overview";
import type { ClubDatabase } from "../domain/types";
import BackupControls from "./BackupControls";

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

function formatTimestamp(iso: string | null): string {
  if (!iso) return "—";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function classificationLabel(count: number): RatingClassification {
  if (count >= 20) return "Established";
  if (count >= 9) return "Developing";
  return "Provisional";
}

function statusChip(status: string) {
  return <span className="chip">{status.replace(/-/g, " ")}</span>;
}

// ————— Players —————

export function PlayersView({ db }: { db: ClubDatabase }) {
  const overview = deriveDashboardOverview(db);
  const divisionById = new Map(db.settings.divisions.map((d) => [d.id, d]));

  return (
    <div className="view-enter">
      <ModuleHeader
        eyebrow="Module · Players"
        title="Players"
        intro="The club directory, divisions, status, and derived player summaries. Player management arrives in Phase 2; everything shown here is read from the club database on this device."
      >
        <span className="chip lime"><Users size={13} /> {overview.registeredPlayers} stored</span>
        <span className="chip">{overview.activePlayers} active</span>
        <span className="chip">{overview.inactivePlayers} inactive</span>
      </ModuleHeader>

      <div className="module-grid">
        <section className="card card-pad" aria-label="Player directory">
          <div className="eyebrow">Directory</div>
          <h2 className="display card-title">Stored players</h2>
          {db.players.length === 0 ? (
            <EmptyState
              icon={<Users size={18} />}
              title="No players stored yet"
              text="The club database starts empty. Adding players, editing profiles, deactivating players, and viewing full profiles and histories arrive in Phase 2."
            />
          ) : (
            <div className="list-stack">
              {db.players.map((player) => {
                const eligible = overview.ratingOverview.eligibleMatchCounts[player.id] ?? 0;
                return (
                  <div className="list-row static" key={player.id}>
                    <span className="list-main">
                      <b>{player.fullName}</b>
                      <span className="muted">
                        {divisionById.get(player.divisionId)?.name ?? "Unknown division"} · Rating {player.rating.toFixed(2)} ·{" "}
                        {classificationLabel(eligible)} ({eligible} eligible match{eligible === 1 ? "" : "es"})
                      </span>
                    </span>
                    <span className="chip">{player.status === "active" ? "Active" : "Inactive"}</span>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="card card-pad" aria-label="Division distribution">
          <div className="eyebrow">Divisions</div>
          <h2 className="display card-title">Default club divisions</h2>
          <p className="muted module-note">
            The six default divisions are club configuration, not demo records. Division management in Settings arrives in a later phase.
          </p>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Division</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="num">Players</th>
                </tr>
              </thead>
              <tbody>
                {overview.divisionDistribution.map((division) => (
                  <tr key={division.id}>
                    <td>{division.name}</td>
                    <td>{division.active ? "Active" : "Inactive"}</td>
                    <td className="num">{division.playerCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}

// ————— Open Play —————

export function OpenPlayView({ db }: { db: ClubDatabase }) {
  const overview = deriveDashboardOverview(db);
  const venueName = (id: string | null) =>
    id ? db.venues.find((venue) => venue.id === id)?.name ?? "Unknown venue" : "Venue not assigned";

  return (
    <div className="view-enter">
      <ModuleHeader
        eyebrow="Module · Open Play"
        title="Open Play"
        intro="Host-operated sessions, attendance, court boards, and independent live match snapshots. Session creation and match operations arrive in Phase 3."
      >
        <span className="chip lime"><Play size={13} /> {overview.plannedSessions} planned</span>
        <span className="chip">{overview.activeSessions} active</span>
        <span className="chip">{overview.inProgressMatches} in progress</span>
      </ModuleHeader>

      <div className="module-grid">
        <section className="card" aria-label="Open Play sessions">
          <div className="card-head spread">
            <div style={{ minWidth: 0 }}>
              <div className="eyebrow">Sessions</div>
              <h2 className="display card-title">Planned &amp; active sessions</h2>
            </div>
            <span className="chip">{db.openPlaySessions.length} total stored</span>
          </div>
          {db.openPlaySessions.length === 0 ? (
            <EmptyState
              icon={<Play size={18} />}
              title="No Open Play sessions stored yet"
              text="Nothing is pre-filled. Session setup, rosters, attendance states, court assignment, and independent court queues arrive in Phase 3. Automatic matchmaking stays blocked until the matchmaking policy (§18.2) is approved."
            />
          ) : (
            <div className="list-stack">
              {overview.sessions.concat(
                db.openPlaySessions
                  .filter((s) => s.status !== "planned" && s.status !== "active")
                  .map((s) => s),
              ).map((session) => (
                <div className="list-row static" key={session.id}>
                  <span className="event-date compact">
                    <b>{session.date.slice(8, 10) || "–"}</b>
                    <span>{formatLocalDate(session.date).slice(0, 3).toUpperCase()}</span>
                  </span>
                  <span className="list-main">
                    <b>{session.name}</b>
                    <span className="muted">
                      {formatLocalDate(session.date)} · {session.startTime}{session.endTime ? `–${session.endTime}` : ""} ·{" "}
                      {venueName(session.venueId)} · {session.format === "doubles" ? "Doubles" : "Singles"}
                    </span>
                  </span>
                  {statusChip(session.status)}
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="card card-pad" aria-label="Match status">
          <div className="eyebrow">Match lifecycle</div>
          <h2 className="display card-title">Stored matches</h2>
          {db.matches.length === 0 ? (
            <EmptyState
              icon={<Swords size={18} />}
              title="No matches recorded"
              text="Scheduled, in-progress, completed, and void matches are stored as canonical records. A scheduled or in-progress match is never counted as completed."
            />
          ) : (
            <div className="stat-grid">
              <div className="stat-box"><b>{overview.scheduledMatches}</b><span>Scheduled</span></div>
              <div className="stat-box"><b>{overview.inProgressMatches}</b><span>In progress</span></div>
              <div className="stat-box"><b>{overview.completedMatches}</b><span>Completed</span></div>
              <div className="stat-box"><b>{overview.voidMatches}</b><span>Void</span></div>
              <div className="stat-box"><b>{overview.eligibleCompletedMatches}</b><span>Rating-eligible</span></div>
              <div className="stat-box"><b>{db.liveMatchSnapshots.length}</b><span>Live snapshots</span></div>
            </div>
          )}
          <div className="rule-note">
            <b>Scoring:</b> traditional side-out only. Target score, win-by-two default, and best-of default are not configured in
            Settings because they are blocked on owner approval (§18.3).
          </div>
        </section>
      </div>
    </div>
  );
}

// ————— Ratings —————

export function RatingsView({ db }: { db: ClubDatabase }) {
  const overview = deriveDashboardOverview(db);
  const rating = overview.ratingOverview;
  const params = db.settings.ratingParameters;

  const ledgerNames = new Map(db.players.map((p) => [p.id, p.fullName]));

  return (
    <div className="view-enter">
      <ModuleHeader
        eyebrow="Module · Ratings"
        title="Ratings"
        intro="Rating overview, classifications, and the append-only rating ledger. The official rating formula is withheld until the owner resolves §18.1; no rating is calculated or changed in this build."
      >
        <span className="chip lime"><Trophy size={13} /> {db.ratingApplications.length} ledger entr{db.ratingApplications.length === 1 ? "y" : "ies"}</span>
        <span className="chip">Formula pending approval</span>
      </ModuleHeader>

      <div className="module-grid">
        <section className="card card-pad" aria-label="Rating overview">
          <div className="eyebrow">Overview</div>
          <h2 className="display card-title">Stored ratings &amp; classification</h2>
          {overview.registeredPlayers === 0 ? (
            <EmptyState
              icon={<Trophy size={18} />}
              title="No player ratings yet"
              text="There are no players in the club database, so there is nothing to rate. When players exist, classification is derived from rating-eligible completed matches only."
            />
          ) : (
            <>
              <div className="rating-overview-row">
                <div className="stat-box"><b>{rating.average === null ? "—" : rating.average.toFixed(2)}</b><span>Average</span></div>
                <div className="stat-box"><b>{rating.minimum === null ? "—" : rating.minimum.toFixed(2)}</b><span>Lowest</span></div>
                <div className="stat-box"><b>{rating.maximum === null ? "—" : rating.maximum.toFixed(2)}</b><span>Highest</span></div>
              </div>
              <div className="classification-row">
                <span className="chip">Provisional · {rating.classifications.Provisional}</span>
                <span className="chip">Developing · {rating.classifications.Developing}</span>
                <span className="chip">Established · {rating.classifications.Established}</span>
              </div>
            </>
          )}
          <div className="rule-note">
            <b>Classification:</b> Provisional 0–8 eligible completed matches · Developing 9–19 · Established 20+. Scheduled, in-progress,
            void, friendly, external-tournament, and other ineligible matches never increase this count.
          </div>
        </section>

        <section className="card card-pad" aria-label="Rating parameters">
          <div className="eyebrow">Stored configuration · inert</div>
          <h2 className="display card-title">Initial rating parameters</h2>
          <p className="muted module-note">
            These fixed §9.2 values are stored as configuration only. They are not applied by any formula in this build.
          </p>
          <dl className="kv-list">
            <div><dt>Starting rating</dt><dd>{params.startingRating.toFixed(2)}</dd></div>
            <div><dt>Minimum rating</dt><dd>{params.minimumRating.toFixed(2)}</dd></div>
            <div><dt>K-factor</dt><dd>{params.kFactor.toFixed(3)}</dd></div>
            <div><dt>Margin multiplier</dt><dd>{params.marginMultiplier.toFixed(3)}</dd></div>
            <div><dt>Expected-outcome divisor</dt><dd>{params.expectedOutcomeDivisor.toFixed(3)}</dd></div>
            <div><dt>Maximum rating change</dt><dd>{params.maximumRatingChange.toFixed(3)}</dd></div>
            <div><dt>Maximum rating</dt><dd>{params.maximumRating === null ? "Not set" : params.maximumRating.toFixed(2)}</dd></div>
            <div><dt>Formula version</dt><dd>{params.formulaVersion ?? "Not approved"}</dd></div>
          </dl>
        </section>

        <section className="card card-pad" aria-label="Rating ledger">
          <div className="eyebrow">Audit ledger</div>
          <h2 className="display card-title">Rating applications</h2>
          {db.ratingApplications.length === 0 ? (
            <EmptyState
              icon={<Activity size={18} />}
              title="No rating ledger entries"
              text="The append-only rating ledger is empty. Initial assessments, match applications, reversals, and replays will be recorded here once the rating phases begin."
            />
          ) : (
            <div className="list-stack">
              {db.ratingApplications.map((entry) => (
                <div className="list-row static" key={entry.id}>
                  <span className="list-main">
                    <b>{ledgerNames.get(entry.playerId) ?? entry.playerId}</b>
                    <span className="muted">
                      {entry.kind} · {entry.ratingBefore.toFixed(2)} → {entry.ratingAfter.toFixed(2)} (Δ {entry.delta >= 0 ? "+" : ""}{entry.delta.toFixed(3)})
                    </span>
                  </span>
                  <span className="chip">{formatTimestamp(entry.timestamp)}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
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

// ————— Settings —————

export function SettingsView({
  db,
  onExport,
  onImport,
  persisted,
}: {
  db: ClubDatabase;
  onExport: () => void;
  onImport: (file: File) => void;
  persisted: boolean | null;
}) {
  const settings = db.settings;
  const overview = deriveDashboardOverview(db);

  return (
    <div className="view-enter">
      <ModuleHeader
        eyebrow="Module · Settings"
        title="Settings"
        intro="Club configuration, defaults, and data management. Settings editing controls arrive in later phases; values shown here are the stored configuration on this device."
      >
        <span className="chip lime"><SettingsIcon size={13} /> Schema v{db.schemaVersion}</span>
        <span className="chip"><ShieldCheck size={13} /> Local-first</span>
      </ModuleHeader>

      <div className="module-grid">
        <section className="card card-pad" aria-label="Club details">
          <div className="eyebrow">Club</div>
          <h2 className="display card-title">Club details &amp; facilities</h2>
          <dl className="kv-list">
            <div><dt>Club name</dt><dd>{settings.clubName.trim() || "Not set"}</dd></div>
            <div><dt>Club details</dt><dd>{settings.clubDetails.trim() || "Not set"}</dd></div>
            <div><dt>Venues</dt><dd>{overview.venues} stored</dd></div>
            <div><dt>Courts</dt><dd>{overview.courts} stored</dd></div>
            <div><dt>Last settings update</dt><dd>{formatTimestamp(settings.updatedAt)}</dd></div>
          </dl>
          <p className="muted module-note">
            Venue, court, club detail, and division editing controls are not implemented in Phase 1.
          </p>
        </section>

        <section className="card card-pad" aria-label="Defaults">
          <div className="eyebrow">Defaults &amp; rules</div>
          <h2 className="display card-title">Ratings, scoring &amp; Open Play</h2>
          <dl className="kv-list">
            <div><dt>Default starting rating</dt><dd>{settings.defaultStartingRating.toFixed(2)}</dd></div>
            <div><dt>Minimum permitted rating</dt><dd>{settings.minimumRating.toFixed(2)}</dd></div>
            <div><dt>Open Play default format</dt><dd>{settings.openPlayDefaults.format === "doubles" ? "Doubles" : "Singles"}</dd></div>
            <div><dt>Max games per player</dt><dd>{settings.openPlayDefaults.maxGamesPerPlayer === null ? "Not set" : settings.openPlayDefaults.maxGamesPerPlayer}</dd></div>
            <div><dt>Scoring mode</dt><dd>Traditional side-out (fixed)</dd></div>
            <div><dt>Target score</dt><dd>{settings.scoringDefaults.targetScore === null ? "Not configured — §18.3" : settings.scoringDefaults.targetScore}</dd></div>
            <div><dt>Win by two</dt><dd>{settings.scoringDefaults.winByTwo === null ? "Not configured — §18.3" : settings.scoringDefaults.winByTwo ? "Yes" : "No"}</dd></div>
            <div><dt>Best of</dt><dd>{settings.scoringDefaults.bestOf === null ? "Not configured — §18.3" : settings.scoringDefaults.bestOf}</dd></div>
            <div><dt>Rating formula</dt><dd>Pending owner approval — §18.1</dd></div>
          </dl>
          <p className="muted module-note">
            Rating parameters are stored but inert. No rating formula, matchmaking rule, or unapproved scoring default is active in this build.
          </p>
        </section>

        <section className="card card-pad" aria-label="Divisions">
          <div className="eyebrow">Divisions</div>
          <h2 className="display card-title">Club divisions</h2>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Order</th>
                  <th scope="col">Name</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="num">Players</th>
                </tr>
              </thead>
              <tbody>
                {overview.divisionDistribution.map((division, index) => (
                  <tr key={division.id}>
                    <td>{index + 1}</td>
                    <td>{division.name}</td>
                    <td>{division.active ? "Active" : "Inactive"}</td>
                    <td className="num">{division.playerCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <BackupControls onExport={onExport} onImport={onImport} persisted={persisted} />
    </div>
  );
}
