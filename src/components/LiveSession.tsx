import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, Bomb, Flag, Hourglass, Minus, Pause, Play, Plus, RotateCcw,
  Repeat2, Timer, TriangleAlert, Trophy, Undo2, Volleyball, X, Zap,
} from "lucide-react";
import { initials, type GameResult, type MatchConfig, type TeamId } from "../data";
import {
  saveLiveMatch,
  type LiveCore as Core,
  type LiveFeedItem as FeedItem,
  type LiveMatchInput,
  type StoredLiveMatch,
} from "../storage";
import Dialog from "./Dialog";
import { computeEarlyEndOutcome, isLegacyMatchFinished } from "./legacyOutcome";
import { Avatar } from "./ui";

export interface MatchOutcome {
  winner: TeamId;
  games: GameResult[];
  completed: boolean;
  config: MatchConfig;
  finalDetail: string;
}

const feedId = () => Math.random().toString(36).slice(2, 9);

function fmtTime(total: number) {
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

const other = (t: TeamId): TeamId => (t === "A" ? "B" : "A");

/**
 * The opening service turn of the first game has only one server (traditional
 * initial-service exception). The legacy bridge stores no turn flag, so this
 * recognizes the documented 0–0 opening exactly; the v2 engine models the
 * exception for every game.
 */
function isOpeningServiceTurn(core: Core): boolean {
  return (
    core.gameResults.length === 0 &&
    core.gamesWonA === 0 &&
    core.gamesWonB === 0 &&
    core.a === 0 &&
    core.b === 0
  );
}

export default function LiveSession({
  config,
  startScore,
  resume,
  onExit,
  onFinish,
  toast,
}: {
  config: MatchConfig;
  startScore?: { a: number; b: number };
  resume?: StoredLiveMatch;
  onExit: () => void;
  onFinish: (o: MatchOutcome) => boolean;
  toast: (msg: string) => void;
}) {
  const doubles = config.format === "doubles";
  const teamName = (t: TeamId) => (t === "A" ? config.teamAName : config.teamBName);
  const playersOf = (t: TeamId) => (t === "A" ? config.playersA : config.playersB);
  const startServingPlayer = (t: TeamId) => playersOf(t)[0] ?? teamName(t);

  const initialCore = useCallback((): Core => {
    return {
      a: startScore?.a ?? 0,
      b: startScore?.b ?? 0,
      serving: config.firstServer,
      serverNum: 1,
      gamesWonA: 0,
      gamesWonB: 0,
      gameResults: [],
      momentum: [],
      log: [
        {
          id: feedId(), kind: "info", time: "00:00",
          title: startScore ? "Live session joined" : "Match started",
          sub: `${startServingPlayer(config.firstServer)} to serve · First to ${config.target}${config.winBy2 ? ", win by 2" : ""}`,
        },
      ],
      rallies: 0, longestRally: 0, totalShots: 0, faultsA: 0, faultsB: 0, mvpPoints: {},
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config]);

  const [core, setCore] = useState<Core>(() => resume?.core ?? initialCore());
  const [history, setHistory] = useState<Core[]>(() => resume?.history ?? []);
  const [shots, setShots] = useState(() => resume?.shots ?? 8);
  const [elapsed, setElapsed] = useState(() => resume?.elapsed ?? (startScore ? 1122 : 0));
  const [paused, setPaused] = useState(() => resume?.paused ?? false);
  const [pendingWinner, setPendingWinner] = useState<TeamId | null>(() => resume?.pendingWinner ?? null);
  const [matchWinner, setMatchWinner] = useState<TeamId | null>(() => resume?.matchWinner ?? null);
  const [endedEarly, setEndedEarly] = useState(() => resume?.endedEarly ?? false);
  // A resumed early-ended match opens on its finished summary, never on an
  // apparently active scoring screen (L-4).
  const [showSummary, setShowSummary] = useState(() => resume?.endedEarly ?? false);
  const [timeouts, setTimeouts] = useState<{ A: number; B: number }>(() => resume?.timeouts ?? { A: 0, B: 0 });
  const [saveError, setSaveError] = useState(false);
  const recordedRef = useRef(resume?.recorded ?? false);
  const clearedRef = useRef(resume?.recorded ?? false);
  const finishOutcomeRef = useRef<{ winner: TeamId; games: GameResult[]; completed: boolean } | null>(null);
  const warnedRef = useRef(false);
  const winHandledForRef = useRef<Core | null>(null);
  const snapshotRef = useRef<LiveMatchInput | null>(null);
  const elapsedRef = useRef(elapsed);
  const feedRef = useRef<HTMLDivElement>(null);

  const isOver = pendingWinner !== null || matchWinner !== null;
  const isFinished = isLegacyMatchFinished({ matchWinner, endedEarly });
  const scoringBlocked = isOver || endedEarly;
  // The early-end outcome is a pure function of the terminal core state. It is
  // shown in the summary and recorded (once) by the first finish attempt so a
  // retry always sends the exact same winner and partial-game data (L-4).
  const earlyOutcome = useMemo(
    () => computeEarlyEndOutcome(core, pendingWinner, matchWinner),
    [core, pendingWinner, matchWinner],
  );
  const resolveFinishOutcome = (): { winner: TeamId; games: GameResult[]; completed: boolean } => {
    if (!finishOutcomeRef.current) finishOutcomeRef.current = { ...earlyOutcome, completed: false };
    return finishOutcomeRef.current;
  };

  useEffect(() => {
    if (paused || isFinished) return;
    const id = window.setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => window.clearInterval(id);
  }, [paused, isFinished]);

  useEffect(() => {
    feedRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  }, [core.log.length]);

  const serverPlayer = useMemo(() => {
    const roster = playersOf(core.serving);
    const idx = doubles ? core.serverNum - 1 : 0;
    return roster[idx] ?? roster[0] ?? teamName(core.serving);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [core.serving, core.serverNum, config, doubles]);

  const serveCall = useMemo(() => {
    if (doubles) {
      const s = core.serving === "A" ? core.a : core.b;
      const r = core.serving === "A" ? core.b : core.a;
      return `${s}–${r}–${core.serverNum}`;
    }
    const s = core.serving === "A" ? core.a : core.b;
    const r = core.serving === "A" ? core.b : core.a;
    return `${s}–${r}`;
  }, [core.a, core.b, core.serving, core.serverNum, doubles]);

  const isGamePoint = (a: number, b: number) => {
    if (!config.winBy2) return (a === config.target - 1 && a > b) || (b === config.target - 1 && b > a);
    const ap = a >= config.target - 1 && a > b + 1 - 1 && a >= b + 1;
    const bp = b >= config.target - 1 && b >= a + 1;
    return ap || bp;
  };
  const gamePoint = !scoringBlocked && isGamePoint(core.a, core.b);

  const checkWin = (a: number, b: number): TeamId | null => {
    const t = config.target;
    if (config.winBy2) {
      if (a >= t && a - b >= 2) return "A";
      if (b >= t && b - a >= 2) return "B";
    } else {
      if (a >= t) return "A";
      if (b >= t) return "B";
    }
    return null;
  };

  const pushLog = (prev: Core, item: Omit<FeedItem, "id" | "time">): FeedItem[] =>
    [{ ...item, id: feedId(), time: fmtTime(elapsed) }, ...prev.log].slice(0, 40);

  const hasWonMatch = (wonA: number, wonB: number) => wonA >= 2 || wonB >= 2;

  /** Award a rally to `rallyWinner`. cause 'fault' = opponent faulted. */
  const awardRally = useCallback(
    (rallyWinner: TeamId, cause: "rally" | "fault", faultTeam?: TeamId) => {
      if (isOver || endedEarly) return;
      setHistory((h) => [...h.slice(-29), core]);
      setCore((prev) => {
        const next: Core = {
          ...prev,
          momentum: [...prev.momentum, rallyWinner].slice(-24),
          rallies: prev.rallies + 1,
          longestRally: Math.max(prev.longestRally, shots),
          totalShots: prev.totalShots + shots,
          faultsA: prev.faultsA + (cause === "fault" && faultTeam === "A" ? 1 : 0),
          faultsB: prev.faultsB + (cause === "fault" && faultTeam === "B" ? 1 : 0),
          mvpPoints: { ...prev.mvpPoints },
        };
        const rallyLabel = `${shots}-shot rally`;
        const faultWhy = cause === "fault" ? `Fault by ${teamName(faultTeam ?? other(rallyWinner))}` : `${teamName(rallyWinner)} wins the rally`;

        if (rallyWinner === prev.serving) {
          if (rallyWinner === "A") next.a = prev.a + 1; else next.b = prev.b + 1;
          const scorer = playersOf(prev.serving)[doubles ? prev.serverNum - 1 : 0] ?? teamName(prev.serving);
          next.mvpPoints[scorer] = (next.mvpPoints[scorer] ?? 0) + 1;
          next.log = pushLog(prev, {
            kind: cause === "fault" ? "fault" : "point", team: rallyWinner,
            title: `${teamName(rallyWinner)} score${cause === "fault" ? "" : "s"} a point`,
            sub: `${scorer} converts on serve · ${rallyLabel} · ${faultWhy}`,
          });
        } else if (doubles && prev.serverNum === 1 && !isOpeningServiceTurn(prev)) {
          next.serverNum = 2;
          next.log = pushLog(prev, {
            kind: "serve", team: rallyWinner,
            title: `Second serve for ${teamName(prev.serving)}`,
            sub: `${faultWhy} · ${rallyLabel} · No point — partner takes over serve`,
          });
        } else {
          next.serving = other(prev.serving);
          next.serverNum = 1;
          next.log = pushLog(prev, {
            kind: "sideout", team: rallyWinner,
            title: `Side out — ${teamName(rallyWinner)} to serve`,
            sub: `${faultWhy} · ${rallyLabel} · No point on the side out`,
          });
        }
        return next;
      });
      setShots(8);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    },
    [core, isOver, endedEarly, shots, elapsed, doubles, config]
  );

  // Resolve game / match wins after every score change
  useEffect(() => {
    if (isOver || endedEarly) return;
    const w = checkWin(core.a, core.b);
    if (!w) return;
    // Never resolve the same score twice (e.g. when resuming a saved match,
    // or when React runs effects twice in development).
    if (winHandledForRef.current === core) return;
    winHandledForRef.current = core;
    const wonA = core.gamesWonA + (w === "A" ? 1 : 0);
    const wonB = core.gamesWonB + (w === "B" ? 1 : 0);
    const result: GameResult = { a: core.a, b: core.b, winner: w };
    const matchDone = hasWonMatch(wonA, wonB);
    setCore((prev) => ({
      ...prev,
      gamesWonA: wonA, gamesWonB: wonB,
      gameResults: [...prev.gameResults, result],
      log: [{ id: feedId(), kind: "game" as const, team: w, time: fmtTime(elapsed),
        title: matchDone ? `${teamName(w)} win the match!` : `${teamName(w)} take Game ${prev.gameResults.length + 1}`,
        sub: `Game score ${core.a}–${core.b} · Best of 3` }, ...prev.log],
    }));
    setPendingWinner(w);
    if (matchDone) {
      setMatchWinner(w);
      window.setTimeout(() => setShowSummary(true), 900);
    } else {
      toast(`Game ${core.gameResults.length + 1} to ${teamName(w)} — ${core.a}–${core.b}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [core.a, core.b]);

  const recordOutcome = useCallback((winner: TeamId, completed: boolean, gamesOverride?: GameResult[]): boolean => {
    if (recordedRef.current) return true;
    const games: GameResult[] = gamesOverride ?? core.gameResults;
    const saved = onFinish({
      winner, games, completed, config,
      finalDetail: games.map((g) => `${g.a}–${g.b}`).join(", "),
    });
    if (saved) {
      recordedRef.current = true;
      clearedRef.current = true;
      setSaveError(false);
    } else {
      setSaveError(true);
    }
    return saved;
  }, [core, config, onFinish]);

  // Keep a full snapshot of the match on the phone after every meaningful change.
  useEffect(() => { elapsedRef.current = elapsed; }, [elapsed]);

  useEffect(() => {
    if (clearedRef.current) return;
    const snapshot: LiveMatchInput = {
      config, startScore, core, history, shots,
      elapsed: elapsedRef.current, paused,
      pendingWinner, matchWinner, endedEarly, timeouts,
      recorded: recordedRef.current,
    };
    snapshotRef.current = snapshot;
    const ok = saveLiveMatch(snapshot);
    if (!ok) {
      setSaveError(true);
      if (!warnedRef.current) {
        warnedRef.current = true;
        toast("⚠ Couldn't save this match. Keep Dinkr open and free up storage.");
      }
    } else {
      warnedRef.current = false;
      setSaveError(false);
    }
  }, [config, startScore, core, history, shots, paused, pendingWinner, matchWinner, endedEarly, timeouts, toast]);

  // Capture the exact timer value when the app is hidden or closed.
  useEffect(() => {
    const capture = () => {
      if (clearedRef.current || !snapshotRef.current) return;
      saveLiveMatch({ ...snapshotRef.current, elapsed: elapsedRef.current });
    };
    const onVisibility = () => { if (document.visibilityState === "hidden") capture(); };
    window.addEventListener("pagehide", capture);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", capture);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const undo = useCallback(() => {
    if (isFinished) return;
    if (history.length === 0) return;
    const prev = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    setCore(prev);
    setPendingWinner(null);
    setMatchWinner(null);
    recordedRef.current = false;
    clearedRef.current = false;
    toast("Last rally undone");
  }, [history, isFinished, toast]);

  const manualSideOut = useCallback(() => {
    if (isOver || endedEarly) return;
    setHistory((h) => [...h.slice(-29), core]);
    setCore((prev) => ({
      ...prev,
      serving: other(prev.serving), serverNum: 1,
      log: pushLog(prev, {
        kind: "sideout", team: other(prev.serving),
        title: `Side out — ${teamName(other(prev.serving))} to serve`,
        sub: "Manual call from the scorer's table",
      }),
    }));
    toast(`Side out — ${teamName(other(core.serving))} to serve`);
  }, [core, isOver, endedEarly, toast, elapsed, config]); // eslint-disable-line react-hooks/exhaustive-deps

  const nextGame = () => {
    if (!pendingWinner || matchWinner || endedEarly) return;
    setHistory((h) => [...h.slice(-29), core]);
    setCore((prev) => ({
      ...prev, a: 0, b: 0, serving: pendingWinner, serverNum: 1,
      log: pushLog(prev, {
        kind: "info", team: pendingWinner,
        title: `Game ${prev.gameResults.length + 1} — ${teamName(pendingWinner)} serve first`,
        sub: `Match tied ${prev.gamesWonA}–${prev.gamesWonB} in games · First to ${config.target}`,
      }),
    }));
    setPendingWinner(null);
    setShots(8);
    toast(`Game ${core.gameResults.length + 1} started`);
  };

  const callTimeout = (t: TeamId) => {
    if (isFinished) return;
    setTimeouts((x) => ({ ...x, [t]: x[t] + 1 }));
    setPaused(true);
    setCore((prev) => ({
      ...prev,
      log: pushLog(prev, { kind: "info", team: t, title: `Timeout — ${teamName(t)}`, sub: "60-second timeout · Timer paused" }),
    }));
    toast(`Timeout called by ${teamName(t)} — timer paused`);
  };

  const endMatch = () => {
    if (isFinished) return;
    const outcome = resolveFinishOutcome();
    setEndedEarly(true);
    recordOutcome(outcome.winner, outcome.completed, outcome.games);
    setShowSummary(true);
    setPaused(true);
  };

  // Keyboard scoring
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.tagName === "INPUT" || el.tagName === "SELECT" || el.tagName === "TEXTAREA") return;
      if (showSummary || isFinished) return;
      if (e.key === "1") awardRally("A", "rally");
      else if (e.key === "2") awardRally("B", "rally");
      else if (e.key.toLowerCase() === "u") undo();
      else if (e.key.toLowerCase() === "s") manualSideOut();
      else if (e.key.toLowerCase() === "p") setPaused((p) => !p);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [awardRally, undo, manualSideOut, showSummary, isFinished]);

  const outcomeLabel = (t: TeamId) => {
    if (matchWinner) return "Match decided";
    if (pendingWinner) return "Game decided";
    if (t === core.serving) return "Scores a point · serve stays";
    if (!doubles) return "Wins side out · no point";
    return core.serverNum === 1 ? "Forces 2nd serve · no point" : "Wins side out · no point";
  };

  const probA = useMemo(() => {
    if (matchWinner) return matchWinner === "A" ? 100 : 0;
    const diff = core.a - core.b;
    const gdiff = core.gamesWonA - core.gamesWonB;
    return Math.max(4, Math.min(96, 50 + diff * 5 + gdiff * 11));
  }, [core.a, core.b, core.gamesWonA, core.gamesWonB, matchWinner]);

  const mvp = useMemo(() => {
    const entries = Object.entries(core.mvpPoints).sort((x, y) => y[1] - x[1]);
    return entries[0] ?? [playersOf("A")[0] ?? config.teamAName, 0] as [string, number];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [core.mvpPoints, config]);

  const winnerTeam: TeamId | null = matchWinner ?? (endedEarly ? earlyOutcome.winner : null);
  const summaryGames = endedEarly ? earlyOutcome.games : core.gameResults;

  const courtSpots = (t: TeamId) => {
    // A plays the left half, B the right half. Serve side swaps by score parity.
    const servingScore = core.serving === "A" ? core.a : core.b;
    const swapped = servingScore % 2 === 1;
    const baseX = t === "A" ? 21 : 79;
    const spots = [
      { left: `${baseX}%`, top: swapped ? "72%" : "28%" },
      { left: `${baseX}%`, top: swapped ? "28%" : "72%" },
    ];
    return doubles ? spots : [spots[0]];
  };

  const feedIcon = (item: FeedItem) => {
    const bg = item.team === "B" ? "#ffe4da" : item.team === "A" ? "#eefbcc" : "var(--paper)";
    const fg = item.team === "B" ? "#e64f2e" : undefined;
    const Icon = item.kind === "fault" ? Bomb : item.kind === "game" ? Trophy : item.kind === "sideout" ? Repeat2 : item.kind === "serve" ? Volleyball : item.kind === "info" ? Hourglass : Zap;
    return (
      <span className="feed-ico" style={{ background: bg, color: fg }}>
        <Icon size={15} />
      </span>
    );
  };

  return (
    <div className="view-enter">
      {/* top bar */}
      <div className="live-top">
        <button className="btn btn-ghost sm" onClick={onExit}><ArrowLeft size={15} /> Dashboard</button>
        <div style={{ minWidth: 0 }}>
          <div className="display" style={{ fontSize: 19, fontWeight: 700, letterSpacing: "-.02em", display: "flex", alignItems: "center", gap: 9 }}>
            <span className="live-dot" /> Live session
          </div>
          <div className="muted" style={{ fontSize: 12.5, fontWeight: 600 }}>{config.court}</div>
        </div>
        <span className="chip" style={{ marginLeft: 6 }}>{doubles ? "Doubles" : "Singles"} · First to {config.target}{config.winBy2 ? " · Win by 2" : ""}</span>
        <span style={{ flex: 1 }} />
        <span className={`timer-chip ${paused ? "paused" : ""}`} title={paused ? "Paused" : "Running"}>
          <Timer size={15} /> {fmtTime(elapsed)}{paused && <span style={{ fontSize: 11 }}>PAUSED</span>}
        </span>
        <button className="btn btn-ghost sm" onClick={() => setPaused((p) => !p)} disabled={isFinished}>
          {paused ? <Play size={14} /> : <Pause size={14} />} {paused ? "Resume" : "Pause"}
        </button>
        <button className="btn btn-danger sm" onClick={endMatch} disabled={isFinished}><Flag size={14} /> End match</button>
      </div>

      {saveError && (
        <div className="save-warning" role="alert">
          <TriangleAlert size={16} />
          <span><b>Not saving to this phone right now.</b> Storage is full or blocked. Your last saved match is kept. Free up space and keep Dinkr open.</span>
        </div>
      )}

      <div className="live-grid">
        <div>
          {/* scoreboard */}
          <section className="scoreboard" aria-label="Scoreboard">
            <div className="sb-meta">
              <span className="chip">Game {Math.min(core.gameResults.length + 1, 3)} of 3</span>
              <span className="chip mono" style={{ fontSize: 12 }}>{doubles ? "Scoring call" : "Score"} · {serveCall}</span>
              {gamePoint && <span className="chip" style={{ background: "var(--amber)", borderColor: "var(--amber)", color: "#3a2600" }}><Zap size={12} /> Game point</span>}
              {paused && <span className="chip">Paused</span>}
            </div>
            <div className="sb-main">
              <div className="sb-team">
                <div className="row" style={{ gap: 10 }}>
                  <Avatar name={playersOf("A")[0]} size="lg" ring={core.serving === "A"} />
                  <div>
                    <div className="t-name">{config.teamAName}</div>
                    <div className="t-players">{playersOf("A").join(" · ")}</div>
                  </div>
                </div>
                <span className="sb-score team-a pop" key={`a-${core.a}`}>{core.a}</span>
                <span className={`serve-pill ${core.serving === "A" ? "on-a" : "off"}`}>
                  {core.serving === "A" ? <><span className="serve-ball" style={{ background: "var(--ink)" }} /> {serverPlayer.split(" ")[0]} serving{doubles ? ` · #${core.serverNum}` : ""}</> : "Receiving"}
                </span>
              </div>

              <div className="sb-center">
                <div className="eyebrow" style={{ color: "rgba(255,255,255,.45)" }}>Serve call</div>
                <div className="sb-youcall">{serveCall}</div>
                <div className="sb-games">
                  {[0, 1].map((i) => {
                    const g = core.gameResults[i];
                    if (g) return <span key={i} className={`game-pip ${g.winner === "A" ? "won-a" : "won-b"}`}>G{i + 1} {g.a}–{g.b}</span>;
                    if (i === core.gameResults.length && !matchWinner && !pendingWinner) return <span key={i} className="game-pip cur">G{i + 1} live</span>;
                    return <span key={i} className="game-pip" style={{ opacity: .45 }}>G{i + 1} —</span>;
                  })}
                </div>
                <span className="mono" style={{ fontSize: 12, color: "rgba(255,255,255,.5)", fontWeight: 700 }}>
                  {core.gamesWonA} – {core.gamesWonB} in games
                </span>
              </div>

              <div className="sb-team right">
                <div className="row" style={{ gap: 10, flexDirection: "row-reverse" }}>
                  <Avatar name={playersOf("B")[0]} size="lg" ring={core.serving === "B"} />
                  <div>
                    <div className="t-name">{config.teamBName}</div>
                    <div className="t-players">{playersOf("B").join(" · ")}</div>
                  </div>
                </div>
                <span className="sb-score team-b pop" key={`b-${core.b}`}>{core.b}</span>
                <span className={`serve-pill ${core.serving === "B" ? "on-b" : "off"}`}>
                  {core.serving === "B" ? <><span className="serve-ball" style={{ background: "#5c1a06" }} /> {serverPlayer.split(" ")[0]} serving{doubles ? ` · #${core.serverNum}` : ""}</> : "Receiving"}
                </span>
              </div>
            </div>

            <div className="momentum">
              <div className="mom-labels"><span>{config.teamAName.split(" ")[0]} momentum</span><span>Last {core.momentum.length} rallies</span><span>{config.teamBName.split(" ")[0]}</span></div>
              {core.momentum.length === 0 ? (
                <div className="mom-empty">No rallies scored yet — tap a point button to start the run.</div>
              ) : (
                <div className="mom-bar">
                  {Array.from({ length: 12 }).map((_, i) => {
                    const m = core.momentum[core.momentum.length - 12 + i];
                    return <span key={i} className={`mom-seg ${m === "A" ? "a" : m === "B" ? "b" : ""}`} />;
                  })}
                </div>
              )}
            </div>

            {pendingWinner && !matchWinner && (
              <div className="game-banner">
                <Trophy size={20} color="var(--lime)" />
                <b>{teamName(pendingWinner)} take Game {core.gameResults.length}</b>
                <span style={{ color: "rgba(255,255,255,.65)", fontSize: 13.5, fontWeight: 600 }}>
                  {core.gameResults[core.gameResults.length - 1]?.a}–{core.gameResults[core.gameResults.length - 1]?.b} · Games {core.gamesWonA}–{core.gamesWonB}
                </span>
                <span style={{ flex: 1 }} />
                <button className="btn btn-primary sm" onClick={nextGame} disabled={endedEarly}>Start Game {core.gameResults.length + 1} <Play size={13} /></button>
              </div>
            )}
            {matchWinner && (
              <div className="game-banner" style={matchWinner === "B" ? { background: "rgba(255,107,74,.16)", borderColor: "rgba(255,107,74,.5)" } : undefined}>
                <Trophy size={20} color={matchWinner === "A" ? "var(--lime)" : "var(--coral)"} />
                <b>{teamName(matchWinner)} win the match!</b>
                <span style={{ flex: 1 }} />
                <button className="btn btn-primary sm" onClick={() => setShowSummary(true)}>View summary</button>
              </div>
            )}
          </section>

          {/* scoring controls */}
          <section className="card controls-card" aria-label="Scoring controls">
            <div className="spread" style={{ marginBottom: 14 }}>
              <div>
                <div className="eyebrow">Side-out scoring</div>
                <h3 className="display" style={{ fontSize: 18, letterSpacing: "-.02em", marginTop: 3 }}>Who won the rally?</h3>
              </div>
              <span className="muted mono hidden-sm" style={{ fontSize: 11.5, fontWeight: 700 }}>Keys 1 / 2 score · U undo · S side-out · P pause</span>
            </div>
            <div className="point-btns">
              <button className="point-btn a" onClick={() => awardRally("A", "rally")} disabled={scoringBlocked} aria-label={`Point for ${config.teamAName}`}>
                <span className="pb-top"><span className="pb-label">Point — {config.teamAName.split(" ")[0]}</span><span className="kbd">1</span></span>
                <span className="pb-sub">{outcomeLabel("A" as TeamId)}</span>
              </button>
              <button className="point-btn b" onClick={() => awardRally("B", "rally")} disabled={scoringBlocked} aria-label={`Point for ${config.teamBName}`}>
                <span className="pb-top"><span className="pb-label">Point — {config.teamBName.split(" ")[0]}</span><span className="kbd">2</span></span>
                <span className="pb-sub">{outcomeLabel("B" as TeamId)}</span>
              </button>
            </div>

            <div className="ctl-row">
              <span className="ctl-label">Rally length</span>
              <span className="rally-stepper" aria-label="Rally shot count">
                <button onClick={() => setShots((s) => Math.max(1, s - 1))} disabled={scoringBlocked} aria-label="Fewer shots"><Minus size={14} /></button>
                <span className="rv">{shots} shots</span>
                <button onClick={() => setShots((s) => Math.min(60, s + 1))} disabled={scoringBlocked} aria-label="More shots"><Plus size={14} /></button>
              </span>
              <span className="sep" />
              <button className="btn btn-ghost sm" disabled={scoringBlocked} onClick={() => awardRally("B", "fault", "A")}><Bomb size={14} /> Fault · {config.teamAName.split(" ")[0]}</button>
              <button className="btn btn-ghost sm" disabled={scoringBlocked} onClick={() => awardRally("A", "fault", "B")}><Bomb size={14} /> Fault · {config.teamBName.split(" ")[0]}</button>
              <span className="sep" />
              <button className="btn btn-ghost sm" disabled={scoringBlocked} onClick={manualSideOut}><Repeat2 size={14} /> Side out</button>
              <button className="btn btn-ghost sm" onClick={undo} disabled={history.length === 0 || isFinished}><Undo2 size={14} /> Undo{history.length ? ` (${history.length})` : ""}</button>
            </div>
            <p className="muted" style={{ fontSize: 12.5, marginTop: 12, lineHeight: 1.5 }}>
              Traditional scoring: only the serving team scores. Receivers win the serve instead — second serve, then side out. Dinkr calls it for you.
            </p>
          </section>

          {/* court */}
          <section className="card court-card" aria-label="Court positions">
            <div className="spread">
              <div>
                <div className="eyebrow">Court view</div>
                <h3 className="display" style={{ fontSize: 18, letterSpacing: "-.02em", marginTop: 3 }}>Positions track the serve</h3>
              </div>
              <span className="chip"><Volleyball size={12} /> {serverPlayer} serving</span>
            </div>
            <div className="court">
              <div className="kitchen" style={{ left: "36%", width: "14%", borderLeft: "none" }} />
              <div className="kitchen" style={{ left: "50%", width: "14%", borderRight: "none" }} />
              <div className="line" style={{ left: "36%", top: 0, bottom: 0, width: 2 }} />
              <div className="line" style={{ left: "64%", top: 0, bottom: 0, width: 2 }} />
              <div className="line" style={{ left: "50%", top: 0, bottom: 0, width: 2, background: "rgba(16,22,19,.55)" }} />
              <div className="line" style={{ left: 0, right: 0, top: "50%", height: 2 }} />
              <span className="serve-label" style={{ left: "38.5%", top: "46%" }}>Kitchen</span>
              <span className="serve-label" style={{ left: "52.5%", top: "46%" }}>Kitchen</span>
              {(["A", "B"] as TeamId[]).flatMap((t) =>
                playersOf(t).map((name, i) => {
                  const spot = courtSpots(t)[i] ?? { left: "50%", top: "50%" };
                  const isServer = core.serving === t && ((doubles ? i === core.serverNum - 1 : i === 0));
                  return (
                    <span
                      key={`${t}-${name}`}
                      className="court-player"
                      style={{ left: spot.left, top: spot.top, background: t === "A" ? "#a8d61f" : "#ff6b4a", color: t === "A" ? "#101613" : "#fff" }}
                      title={name}
                    >
                      {initials(name)}
                      {isServer && <span className="cp-ball" aria-label="Serving" />}
                      <span className="cp-name">{name.split(" ")[0]}{isServer ? " · serve" : ""}</span>
                    </span>
                  );
                })
              )}
            </div>
            <div className="court-legend">
              <span><i style={{ background: "var(--lime-deep)" }} /> {config.teamAName} (left in team colors)</span>
              <span><i style={{ background: "var(--coral)" }} /> {config.teamBName}</span>
              <span><i style={{ background: "var(--lime)", border: "2px solid var(--ink)" }} /> Ball = server</span>
              <span>Shaded strips = kitchen (no-volley zone)</span>
            </div>
          </section>
        </div>

        {/* sidebar */}
        <aside className="side-stack">
          <section className="card card-pad" aria-label="Win probability">
            <div className="spread">
              <div>
                <div className="eyebrow">Win probability</div>
                <h3 className="display" style={{ fontSize: 18, letterSpacing: "-.02em", marginTop: 3 }}>
                  {probA === 50 ? "Evenly matched" : `${probA > 50 ? config.teamAName.split(" ")[0] : config.teamBName.split(" ")[0]} favored`}
                </h3>
              </div>
              <span className="mono" style={{ fontWeight: 800, fontSize: 20 }}>{probA}%</span>
            </div>
            <div className="winprob-bar" role="img" aria-label={`${config.teamAName} ${probA} percent`}>
              <div className="wp-a" style={{ width: `${probA}%` }} />
              <div className="wp-b" style={{ width: `${100 - probA}%` }} />
            </div>
            <div className="spread" style={{ marginTop: 8, fontSize: 12, fontWeight: 700 }}>
              <span style={{ color: "#5d7d08" }}>{config.teamAName} · {probA}%</span>
              <span style={{ color: "var(--coral-deep)" }}>{config.teamBName} · {100 - probA}%</span>
            </div>
            <p className="muted" style={{ fontSize: 12.5, marginTop: 10, lineHeight: 1.5 }}>
              Live model weighs current-game score, games won, and serve. Updates every rally.
            </p>
          </section>

          <section className="card card-pad" aria-label="Match stats">
            <div className="eyebrow">Match stats</div>
            <div className="stat-grid">
              <div className="stat-box"><b>{core.rallies}</b><span>Rallies</span></div>
              <div className="stat-box"><b>{core.longestRally || "—"}</b><span>Longest rally</span></div>
              <div className="stat-box"><b>{core.totalShots}</b><span>Total shots</span></div>
              <div className="stat-box"><b>{core.faultsA + core.faultsB}</b><span>Faults ({core.faultsA}–{core.faultsB})</span></div>
              <div className="stat-box"><b>{core.a + core.b}</b><span>Points scored</span></div>
              <div className="stat-box"><b>{timeouts.A + timeouts.B}</b><span>Timeouts used</span></div>
            </div>
          </section>

          <section className="card card-pad" aria-label="Session tools">
            <div className="eyebrow">Courtside tools</div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
              <button className="btn btn-ghost sm" onClick={() => callTimeout("A")} disabled={scoringBlocked}><Hourglass size={14} /> Timeout {config.teamAName.split(" ")[0]} ({timeouts.A})</button>
              <button className="btn btn-ghost sm" onClick={() => callTimeout("B")} disabled={scoringBlocked}><Hourglass size={14} /> Timeout {config.teamBName.split(" ")[0]} ({timeouts.B})</button>
              <button className="btn btn-ghost sm" disabled={isFinished} onClick={() => { setPaused((p) => !p); toast(paused ? "Timer resumed" : "Timer paused"); }}>
                {paused ? <Play size={14} /> : <Pause size={14} />} {paused ? "Resume" : "Pause timer"}
              </button>
              <button className="btn btn-ghost sm" disabled={isFinished} onClick={() => { if (isFinished) return; if (window.confirm("Reset this match? Scores and stats will restart.")) { setCore(initialCore()); setHistory([]); setPendingWinner(null); setMatchWinner(null); setElapsed(startScore ? 1122 : 0); recordedRef.current = false; clearedRef.current = false; warnedRef.current = false; winHandledForRef.current = null; finishOutcomeRef.current = null; setSaveError(false); setEndedEarly(false); toast("Match reset"); } }}>
                <RotateCcw size={14} /> Reset match
              </button>
            </div>
            <p className="muted" style={{ fontSize: 12.5, marginTop: 12, lineHeight: 1.55 }}>
              Keyboard: <b className="mono">1</b> / <b className="mono">2</b> score a rally, <b className="mono">U</b> undo, <b className="mono">S</b> side out, <b className="mono">P</b> pause.
            </p>
          </section>

          <section className="card card-pad" aria-label="Referee feed">
            <div className="spread">
              <div className="eyebrow">Referee feed</div>
              <span className="chip"><span className="live-dot" style={{ width: 7, height: 7 }} /> Auto-logged</span>
            </div>
            <div className="feed" ref={feedRef}>
              {core.log.map((item) => (
                <div className="feed-item" key={item.id}>
                  {feedIcon(item)}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <p><b>{item.title}</b></p>
                    <p className="muted" style={{ fontSize: 12 }}>{item.sub}</p>
                  </div>
                  <time>{item.time}</time>
                </div>
              ))}
            </div>
          </section>
        </aside>
      </div>

      {/* summary modal */}
      <Dialog
        open={showSummary}
        onClose={() => { if (!isFinished) setShowSummary(false); }}
        ariaLabel="Match summary"
        showClose={false}
        closeOnBackdrop={!isFinished}
        className="summary-modal"
      >
            <div className="summary-hero">
              <div className="trophy-ring"><Trophy size={38} /></div>
              <div className="eyebrow">{endedEarly && !matchWinner ? "Match ended early" : "Full time"}</div>
              <h2 style={{ marginTop: 6 }}>{winnerTeam ? `${teamName(winnerTeam)} win${winnerTeam === "A" ? "" : "s"}` : "Match summary"}</h2>
              <p className="muted" style={{ marginTop: 8, fontSize: 14.5 }}>
                {config.teamAName} vs {config.teamBName} · {config.court}
              </p>
              <div className="final-score" style={{ marginTop: 14 }}>
                <span style={{ color: "#5d7d08" }}>{core.gamesWonA}</span>
                <span style={{ color: "var(--faint)", margin: "0 10px" }}>–</span>
                <span style={{ color: "var(--coral-deep)" }}>{core.gamesWonB}</span>
              </div>
              <div className="muted" style={{ fontSize: 12.5, fontWeight: 700, letterSpacing: ".08em", textTransform: "uppercase", marginTop: 6 }}>Games won</div>
              <div className="game-chips">
                {summaryGames.map((g, i) => (
                  <span className="gc" key={i}>Game {i + 1}: <b className={g.winner === "A" ? "win-a" : "win-b"}>{g.a}–{g.b}</b></span>
                ))}
                {summaryGames.length === 0 && !endedEarly && <span className="gc">No completed games</span>}
              </div>
            </div>

            <div className="stat-grid" style={{ marginTop: 20 }}>
              <div className="stat-box"><b>{mvp[0].split(" ")[0]}</b><span>MVP · {mvp[1]} pts on serve</span></div>
              <div className="stat-box"><b>{core.longestRally || "—"}</b><span>Longest rally (shots)</span></div>
              <div className="stat-box"><b>{core.rallies}</b><span>Rallies played</span></div>
              <div className="stat-box"><b>{fmtTime(elapsed)}</b><span>Session time</span></div>
              <div className="stat-box"><b>{core.faultsA}–{core.faultsB}</b><span>Faults A–B</span></div>
              <div className="stat-box"><b>{core.totalShots}</b><span>Total shots tracked</span></div>
            </div>

            {saveError && (
              <div className="save-warning" role="alert" style={{ marginTop: 16 }}>
                <TriangleAlert size={16} />
                <span><b>Couldn't save the result.</b> Your unfinished match is still kept on this phone. Free up storage and press Save again.</span>
              </div>
            )}

            <div style={{ display: "flex", gap: 10, marginTop: 22, flexWrap: "wrap" }}>
              <button
                className="btn btn-primary"
                style={{ flex: 1 }}
                onClick={() => {
                  if (endedEarly) {
                    const outcome = resolveFinishOutcome();
                    if (!recordOutcome(outcome.winner, outcome.completed, outcome.games)) return;
                  } else if (winnerTeam && !recordOutcome(winnerTeam, !!matchWinner)) return;
                  onExit();
                }}
              >
                <Flag size={15} /> Finish &amp; back to dashboard
              </button>
              {!matchWinner && !endedEarly && (
                <button
                  className="btn btn-ghost"
                  onClick={() => setShowSummary(false)}
                >
                  Close summary
                </button>
              )}
              {!matchWinner && !endedEarly && (
                <button className="icon-btn" aria-label="Close summary" onClick={() => setShowSummary(false)}><X size={17} /></button>
              )}
            </div>
            <p className="muted" style={{ fontSize: 12.5, marginTop: 14, textAlign: "center" }}>
              Legacy match scoring. Finishing clears this saved snapshot; it does not add records to the club database.
            </p>
      </Dialog>
    </div>
  );
}
