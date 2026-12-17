import { useState } from "react";
import { ArrowLeft, CheckCircle2, Flag, Trophy, Undo2 } from "lucide-react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { completeMatch, scoreMatch, voidMatch } from "../../domain/commands/matches";
import {
  currentServerIndex,
  currentServerNumber,
  gamesWon,
  isGamePoint,
  readEngineSession,
  type ScoringAction,
} from "../../domain/scoring/sideOut";
import type { ClubDatabase, SideId } from "../../domain/types";
import Dialog from "../Dialog";
import { Avatar } from "../ui";
import { Issues } from "./matchUi";

export default function LiveMatchView({
  db,
  matchId,
  runCommand,
  onExit,
}: {
  db: ClubDatabase;
  matchId: string;
  runCommand: RunCommand;
  onExit: () => void;
}) {
  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState("");
  const [issues, setIssues] = useState<CommandIssue[]>([]);

  const match = db.matches.find((candidate) => candidate.id === matchId) ?? null;
  const snapshot = db.liveMatchSnapshots.find((candidate) => candidate.matchId === matchId) ?? null;
  const session = snapshot ? readEngineSession(snapshot.engineState, snapshot.undoHistory) : null;

  const dispatch = (action: ScoringAction) => {
    const outcome = runCommand((current) =>
      scoreMatch(current, { matchId, action }, createCommandContext()),
    );
    if (outcome.status === "invalid") setIssues(outcome.issues);
    else if (outcome.status === "save-failed") setIssues([{ path: "", message: outcome.error }]);
    else setIssues([]);
  };

  const confirmResult = () => {
    const outcome = runCommand((current) => completeMatch(current, { matchId }, createCommandContext()));
    if (outcome.status === "saved" || outcome.status === "unchanged") {
      onExit();
      return;
    }
    setIssues(
      outcome.status === "invalid"
        ? outcome.issues
        : outcome.status === "save-failed"
          ? [{ path: "", message: outcome.error }]
          : [],
    );
  };

  const confirmVoid = () => {
    const outcome = runCommand((current) =>
      voidMatch(current, { matchId, reason: voidReason }, createCommandContext()),
    );
    if (outcome.status === "saved" || outcome.status === "unchanged") {
      setVoidOpen(false);
      onExit();
      return;
    }
    setIssues(
      outcome.status === "invalid"
        ? outcome.issues
        : outcome.status === "save-failed"
          ? [{ path: "", message: outcome.error }]
          : [],
    );
  };

  const voidDialog = (
    <Dialog open={voidOpen} onClose={() => setVoidOpen(false)} eyebrow="Void match" title="Void this match?">
      <p className="dialog-text">
        The match record is kept, but it is no longer active and its live scoring snapshot is cleared. This cannot be
        undone.
      </p>
      <div className="field">
        <label htmlFor="void-reason">Reason</label>
        <input id="void-reason" type="text" value={voidReason} onChange={(event) => setVoidReason(event.target.value)} autoFocus />
      </div>
      <Issues issues={issues} />
      <div className="dialog-actions">
        <span className="dialog-spacer" />
        <button type="button" className="btn btn-ghost" onClick={() => setVoidOpen(false)}>Cancel</button>
        <button type="button" className="btn btn-danger" disabled={!voidReason.trim()} onClick={confirmVoid}>Void match</button>
      </div>
    </Dialog>
  );

  if (!match || match.status !== "in-progress" || !snapshot || !session) {
    return (
      <div className="view-enter">
        <div className="live-top">
          <button className="btn btn-ghost sm" onClick={onExit}><ArrowLeft size={15} /> Dashboard</button>
        </div>
        <section className="card card-pad" aria-label="Match unavailable">
          <div className="eyebrow">Live match</div>
          <h1 className="display module-title">
            {match ? "This match is not accepting scores" : "Match not found"}
          </h1>
          <p className="muted module-intro">
            {match
              ? match.status === "void"
                ? "This match was voided and its scoring snapshot was cleared."
                : match.status === "completed"
                  ? "This match is already completed. Its result is preserved in match history."
                  : "The saved scoring state couldn't be read safely. Restore a backup, or void the match and record it again."
              : "The match no longer exists in the club database."}
          </p>
          {match && match.status !== "void" && match.status !== "completed" && (
            <button
              className="btn btn-danger"
              onClick={() => {
                setIssues([]);
                setVoidOpen(true);
              }}
            >
              <Flag size={14} /> Void match
            </button>
          )}
        </section>
        {voidDialog}
      </div>
    );
  }

  const state = session.current;
  const won = gamesWon(state);
  const serverNumber = currentServerNumber(state, match.format);
  const serverIndex = currentServerIndex(state, match.format);
  const server = match.sides[state.serving].players[serverIndex] ?? null;
  const receiving: SideId = state.serving === "A" ? "B" : "A";
  const serveCall =
    match.format === "doubles"
      ? `${state.score[state.serving]}–${state.score[receiving]}–${serverNumber}`
      : `${state.score[state.serving]}–${state.score[receiving]}`;
  const inRally = state.gameStatus === "in-progress";
  const gamePoint = isGamePoint(state, match.scoring);

  const teamBlock = (side: SideId) => {
    const players = match.sides[side].players;
    const serving = state.serving === side;
    return (
      <div className={`sb-team ${side === "B" ? "right" : ""}`}>
        <div className="row" style={{ gap: 10, flexDirection: side === "B" ? "row-reverse" : "row" }}>
          <Avatar name={players[0]?.name ?? `Side ${side}`} size="lg" ring={serving} />
          <div>
            <div className="t-name">{match.sides[side].label}</div>
            <div className="t-players">{players.map((player) => player.name).join(" · ")}</div>
          </div>
        </div>
        <span className={`sb-score team-${side.toLowerCase()} pop`} key={`${side}-${state.score[side]}`}>
          {state.score[side]}
        </span>
        <span className={`serve-pill ${serving ? `on-${side.toLowerCase()}` : "off"}`}>
          {serving ? (
            <>
              <span className="serve-ball" style={{ background: side === "A" ? "var(--ink)" : "#5c1a06" }} />
              {server?.name.split(" ")[0] ?? "Server"}
              {match.format === "doubles" ? ` · #${serverNumber}` : ""} serving
            </>
          ) : (
            "Receiving"
          )}
        </span>
      </div>
    );
  };

  return (
    <div className="view-enter">
      <div className="live-top">
        <button className="btn btn-ghost sm" onClick={onExit}><ArrowLeft size={15} /> Dashboard</button>
        <div style={{ minWidth: 0 }}>
          <div className="display" style={{ fontSize: 19, fontWeight: 700, letterSpacing: "-.02em", display: "flex", alignItems: "center", gap: 9 }}>
            <span className="live-dot" /> Match
          </div>
          <div className="muted" style={{ fontSize: 12.5, fontWeight: 600 }}>
            {match.format === "doubles" ? "Doubles" : "Singles"} · Traditional side-out
          </div>
        </div>
        <span className="chip">{match.status.replace(/-/g, " ")}</span>
        <span className="chip">{match.ratingEligibility.eligible ? "Rating-eligible" : "Not rating-eligible"}</span>
        <span style={{ flex: 1 }} />
        <button
          className="btn btn-danger sm"
          onClick={() => {
            setIssues([]);
            setVoidOpen(true);
          }}
        >
          <Flag size={14} /> Void match
        </button>
      </div>

      <div className="live-grid">
        <div>
          <section className="scoreboard" aria-label="Match scoreboard">
            <div className="sb-meta">
              <span className="chip">Game {state.gameResults.length + 1} · Best of {match.scoring.bestOf}</span>
              <span className="chip mono" style={{ fontSize: 12 }}>Serve call · {serveCall}</span>
              {gamePoint && <span className="chip" style={{ background: "var(--amber)", borderColor: "var(--amber)", color: "#3a2600" }}>Game point</span>}
              {state.gameStatus !== "in-progress" && (
                <span className="chip">{state.gameStatus === "match-over" ? "Match over" : "Game over"}</span>
              )}
            </div>
            <div className="sb-main" aria-live="polite">
              {teamBlock("A")}
              <div className="sb-center">
                <div className="eyebrow" style={{ color: "rgba(255,255,255,.45)" }}>Serve call</div>
                <div className="sb-youcall">{serveCall}</div>
                <div className="sb-games">
                  {state.gameResults.map((game, index) => (
                    <span key={game.gameNumber} className={`game-pip ${game.winner === "A" ? "won-a" : "won-b"}`}>
                      G{index + 1} {game.scoreA}–{game.scoreB}
                    </span>
                  ))}
                  {state.gameStatus === "in-progress" && (
                    <span className="game-pip cur">G{state.gameResults.length + 1} live</span>
                  )}
                </div>
                <span className="mono" style={{ fontSize: 12, color: "rgba(255,255,255,.5)", fontWeight: 700 }}>
                  {won.A} – {won.B} in games
                </span>
              </div>
              {teamBlock("B")}
            </div>
          </section>

          {state.gameStatus === "game-over" && state.gameWinner && (
            <div className="game-banner" style={{ marginTop: 14 }}>
              <Trophy size={20} color="var(--lime)" />
              <b>{match.sides[state.gameWinner].label} take Game {state.gameResults.length}</b>
              <span style={{ color: "rgba(255,255,255,.65)", fontSize: 13.5, fontWeight: 600 }}>
                {gamesWon(state).A}–{gamesWon(state).B} in games
              </span>
              <span style={{ flex: 1 }} />
              <button className="btn btn-primary sm" onClick={() => dispatch({ type: "start-next-game" })}>
                Start Game {state.gameResults.length + 1}
              </button>
            </div>
          )}
          {state.gameStatus === "match-over" && state.matchWinner && (
            <div className="game-banner" style={{ marginTop: 14 }}>
              <Trophy size={20} color="var(--lime)" />
              <b>{match.sides[state.matchWinner].label} win the match</b>
              <span style={{ color: "rgba(255,255,255,.65)", fontSize: 13.5, fontWeight: 600 }}>
                {state.gameResults.map((game) => `${game.scoreA}–${game.scoreB}`).join(", ")}
              </span>
              <span style={{ flex: 1 }} />
              <button className="btn btn-primary sm" onClick={confirmResult}>
                <CheckCircle2 size={14} /> Confirm result
              </button>
            </div>
          )}

          <section className="card controls-card" aria-label="Scoring controls">
            <div className="spread" style={{ marginBottom: 14 }}>
              <div>
                <div className="eyebrow">Side-out scoring</div>
                <h3 className="display" style={{ fontSize: 18, letterSpacing: "-.02em", marginTop: 3 }}>Who won the rally?</h3>
              </div>
              <span className="muted mono hidden-sm" style={{ fontSize: 11.5, fontWeight: 700 }}>
                Only the serving side can score
              </span>
            </div>
            <div className="point-btns">
              {(["A", "B"] as SideId[]).map((side) => (
                <button
                  key={side}
                  className={`point-btn ${side.toLowerCase()}`}
                  disabled={!inRally}
                  onClick={() => dispatch({ type: "rally", winner: side })}
                  aria-label={`Rally won by ${match.sides[side].label}`}
                >
                  <span className="pb-top">
                    <span className="pb-label">{match.sides[side].label.split(" ")[0]} rally</span>
                    <span className="kbd">{side === "A" ? "1" : "2"}</span>
                  </span>
                  <span className="pb-sub">
                    {state.serving === side ? "Scores a point · serve stays" : "Wins the serve · no point"}
                  </span>
                </button>
              ))}
            </div>
            <div className="ctl-row">
              <button className="btn btn-ghost sm" onClick={() => dispatch({ type: "undo" })} disabled={session.history.length === 0}>
                <Undo2 size={14} /> Undo{session.history.length ? ` (${session.history.length})` : ""}
              </button>
              <span className="sep" />
              <span className="muted" style={{ fontSize: 12.5 }}>
                Undo restores the exact prior score, server and court positions.
              </span>
            </div>
          </section>
        </div>

        <aside className="side-stack">
          <section className="card card-pad" aria-label="Match details">
            <div className="eyebrow">Match record</div>
            <h3 className="display card-title">{match.sides.A.label} vs {match.sides.B.label}</h3>
            <dl className="kv-list">
              <div><dt>Format</dt><dd>{match.format === "doubles" ? "Doubles" : "Singles"}</dd></div>
              <div><dt>Target</dt><dd>{match.scoring.targetScore} · {match.scoring.winByTwo ? "Win by 2" : "No win by 2"}</dd></div>
              <div><dt>Best of</dt><dd>{match.scoring.bestOf}</dd></div>
              <div><dt>Games won</dt><dd>{won.A} – {won.B}</dd></div>
              <div><dt>Rating effect</dt><dd>None in this milestone</dd></div>
              <div><dt>Eligibility</dt><dd>{match.ratingEligibility.reason}</dd></div>
            </dl>
          </section>

          <section className="card card-pad" aria-label="Service state">
            <div className="eyebrow">Service state</div>
            <h3 className="display card-title">{match.sides[state.serving].label} serving</h3>
            <p className="muted" style={{ fontSize: 13, lineHeight: 1.55 }}>
              {match.format === "doubles" ? `Server ${serverNumber}` : "Single server"} · {server?.name ?? "Unknown player"}.
              The team&apos;s score decides the service court; the engine tracks both partners&apos; positions.
            </p>
          </section>

          <section className="card card-pad" aria-label="Match actions">
            <div className="eyebrow">Actions</div>
            <div className="list-stack" style={{ marginTop: 10 }}>
              <button className="btn btn-ghost" onClick={onExit}><ArrowLeft size={14} /> Leave match (keeps it in progress)</button>
            </div>
            <p className="muted module-note">
              Leaving keeps the live snapshot on this device so you can resume from the Dashboard.
            </p>
          </section>
        </aside>
      </div>

      <Issues issues={issues} />
      {voidDialog}
    </div>
  );
}
