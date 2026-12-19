import { useMemo } from "react";
import { ShieldAlert } from "lucide-react";
import { deriveMatchmakingReadiness } from "../../domain/matchmaking/readiness";
import { MATCHMAKING_POLICY_NOTE } from "../../domain/matchmaking/types";
import type { ClubDatabase } from "../../domain/types";

function waiting(ms: number | null): string {
  if (ms === null) return "unknown";
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes}m`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/**
 * Read-only matchmaking readiness. It reports the eligible pool, capacity and
 * raw priority data; it never ranks players or offers a generate/reroll action.
 */
export default function MatchmakingReadinessCard({
  db,
  sessionId,
}: {
  db: ClubDatabase;
  sessionId: string;
}) {
  const readiness = useMemo(
    // eslint-disable-next-line react/purity -- one clock read for a read-only waiting-time display; nothing mutates.
    () => deriveMatchmakingReadiness(db, sessionId, new Date()),
    [db, sessionId],
  );
  if (!readiness) return null;

  const { pool, metrics, maxGamesPerPlayer, blockedReasons, notComputable } = readiness;
  const metricById = new Map(metrics.map((metric) => [metric.playerId, metric]));
  const unavailable = pool.players.filter((player) => !player.assignable);

  return (
    <section className="card card-pad" aria-label="Matchmaking readiness">
      <div className="spread" style={{ alignItems: "flex-start" }}>
        <div style={{ minWidth: 0 }}>
          <div className="eyebrow">Matchmaking</div>
          <h3 className="display card-title">Readiness data</h3>
        </div>
        <span className="chip"><ShieldAlert size={12} /> Generator available</span>
      </div>

      <div className="rule-note" style={{ marginTop: 12 }}>{MATCHMAKING_POLICY_NOTE}</div>
      <p className="muted module-note">
        Generation runs from the “Generate the next match” card, which never invents a tiebreak: exact top-score ties
        require an explicit host choice. This card only reports the eligible pool and raw metrics.
      </p>

      <div className="stat-grid">
        <div className="stat-box"><b>{pool.availablePlayers.length}</b><span>Available players</span></div>
        <div className="stat-box"><b>{pool.availableCourts.length}</b><span>Free courts</span></div>
        <div className="stat-box"><b>{pool.roundCapacity}</b><span>Round capacity</span></div>
        <div className="stat-box"><b>{maxGamesPerPlayer ?? "Not set"}</b><span>Max games (advisory)</span></div>
      </div>

      <div className="eyebrow" style={{ marginTop: 16 }}>Available players · raw metrics</div>
      {pool.availablePlayers.length === 0 ? (
        <p className="muted module-note">No player is currently available for a new match.</p>
      ) : (
        <div className="list-stack">
          {pool.availablePlayers.map((player) => {
            const metric = metricById.get(player.playerId);
            return (
              <div className="list-row static" key={player.playerId}>
                <span className="list-main">
                  <b>{player.playerName}</b>
                  <span className="muted">
                    {metric?.completedMatches ?? 0} completed matches · {metric?.gamesPlayed ?? 0} games
                    ({metric?.gamesWon ?? 0} won) · waited {waiting(metric?.waitingSinceArrivalMs ?? null)} since arrival /{" "}
                    {waiting(metric?.waitingSinceLastMatchMs ?? null)} since last match
                  </span>
                  <span className="muted">
                    Partners: {metric?.partnerCounts.length ?? 0} unique · Opponents:{" "}
                    {metric?.opponentCounts.length ?? 0} unique · Rating {player.rating.toFixed(2)}
                  </span>
                </span>
                {metric?.maxGamesReached && <span className="chip">Max games reached</span>}
              </div>
            );
          })}
        </div>
      )}

      <div className="eyebrow" style={{ marginTop: 16 }}>Unavailable players</div>
      {unavailable.length === 0 ? (
        <p className="muted module-note">Every rostered player is currently available.</p>
      ) : (
        <div className="list-stack">
          {unavailable.map((player) => (
            <div className="list-row static" key={player.playerId}>
              <span className="list-main">
                <b>{player.playerName}</b>
                <span className="muted">
                  {player.unavailableReason ??
                    (pool.sessionStatus !== "active" ? "Session is not Active" : pool.paused ? "Session is paused" : "Not assignable")}
                </span>
              </span>
              <span className="chip">{player.attendance.replace(/-/g, " ")}</span>
            </div>
          ))}
        </div>
      )}

      <div className="eyebrow" style={{ marginTop: 16 }}>Courts</div>
      {pool.courts.length === 0 ? (
        <p className="muted module-note">No courts are selected for this session.</p>
      ) : (
        <div className="list-stack">
          {pool.courts.map((court) => (
            <div className="list-row static" key={court.courtId}>
              <span className="list-main"><b>{court.name}</b></span>
              <span className="chip">{court.lockedByMatchId ? "In progress" : "Free"}</span>
            </div>
          ))}
        </div>
      )}

      <div className="eyebrow" style={{ marginTop: 16 }}>Not yet computable</div>
      <ul className="plain-list">
        {notComputable.map((item) => <li key={item}>{item}</li>)}
      </ul>

      {blockedReasons.length > 0 && (
        <div className="rule-note">
          <b>Operational blockers:</b> {blockedReasons.join(" ")}
        </div>
      )}
    </section>
  );
}
