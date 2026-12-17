import type { Match } from "../../domain/types";
import Dialog from "../Dialog";

function stamp(iso: string | null): string {
  if (!iso) return "Not recorded";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

export default function MatchSummaryDialog({ match, onClose }: { match: Match; onClose: () => void }) {
  return (
    <Dialog
      open
      onClose={onClose}
      eyebrow="Match record"
      title={`${match.sides.A.label} vs ${match.sides.B.label}`}
    >
      <div className="stat-grid">
        <div className="stat-box">
          <b>{match.games.filter((game) => game.winner === "A").length}</b>
          <span>Side A games</span>
        </div>
        <div className="stat-box">
          <b>{match.games.filter((game) => game.winner === "B").length}</b>
          <span>Side B games</span>
        </div>
      </div>

      <dl className="kv-list">
        <div><dt>Status</dt><dd>{match.status.replace(/-/g, " ")}</dd></div>
        <div><dt>Winner</dt><dd>{match.winner ? match.sides[match.winner].label : "Not decided"}</dd></div>
        <div>
          <dt>Rating</dt>
          <dd>{match.ratingEligibility.eligible ? "Eligible" : "Not eligible"} · {match.ratingEligibility.reason}</dd>
        </div>
        <div><dt>Started</dt><dd>{stamp(match.startedAt)}</dd></div>
        <div><dt>Completed</dt><dd>{stamp(match.completedAt)}</dd></div>
        {match.status === "void" && <div><dt>Void reason</dt><dd>{match.voidReason ?? "Not recorded"}</dd></div>}
        {match.notes && <div><dt>Notes</dt><dd>{match.notes}</dd></div>}
      </dl>

      <div className="eyebrow" style={{ marginTop: 16 }}>Games</div>
      {match.games.length === 0 ? (
        <p className="muted module-note">No completed games are recorded for this match.</p>
      ) : (
        <div className="list-stack">
          {match.games.map((game) => (
            <div className="list-row static" key={game.gameNumber}>
              <span className="list-main">
                <b>Game {game.gameNumber}</b>
                <span className="muted">Won by Side {game.winner}</span>
              </span>
              <span className="chip mono">{game.scoreA}–{game.scoreB}</span>
            </div>
          ))}
        </div>
      )}

      <div className="dialog-actions">
        <span className="dialog-spacer" />
        <button type="button" className="btn btn-primary" onClick={onClose}>Close</button>
      </div>
    </Dialog>
  );
}
