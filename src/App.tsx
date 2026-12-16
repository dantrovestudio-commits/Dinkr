import { useCallback, useEffect, useRef, useState } from "react";
import {
  Bell, CalendarDays, CheckCircle2, Home, Play, Plus, Trophy,
} from "lucide-react";
import Dashboard, { type DerivedStats } from "./components/Dashboard";
import LiveSession, { type MatchOutcome } from "./components/LiveSession";
import BackupControls from "./components/BackupControls";
import Events from "./components/Events";
import Leaderboard from "./components/Leaderboard";
import ResumeMatchBanner from "./components/ResumeMatchBanner";
import SetupModal from "./components/SetupModal";
import UpdatePrompt from "./components/UpdatePrompt";
import { Avatar } from "./components/ui";
import {
  SEED_HISTORY, YOU, playerColor,
  type GameEvent, type LiveGamePreset, type MatchConfig, type RecordedMatch, type TeamId,
} from "./data";
import {
  LIVE_KEY, applyBackup, clearLiveMatch, createBackup, describeBackup, hasLiveMatchRaw,
  isHistoryData, isRsvpsData, isStatsData, loadChecked, loadLiveMatch, readJSON,
  saveLiveMatch, validateBackup, writeJSON, type StoredLiveMatch,
} from "./storage";

type View = "dashboard" | "live" | "events" | "leaderboard";

interface Toast { id: string; msg: string }

const LS_HISTORY = "dinkr.history.v1";
const LS_RSVPS = "dinkr.rsvps.v1";
const LS_STATS = "dinkr.stats.v1";

const defaultStats = (): DerivedStats => ({
  rating: YOU.rating,
  winRate: YOU.wins / (YOU.wins + YOU.losses),
  sessions: YOU.wins + YOU.losses,
  streak: YOU.streak,
  wins: YOU.wins,
  losses: YOU.losses,
});

export default function App() {
  const [view, setView] = useState<View>("dashboard");
  const [setupOpen, setSetupOpen] = useState(false);
  const [setupCourt, setSetupCourt] = useState<string | undefined>(undefined);
  const [liveConfig, setLiveConfig] = useState<MatchConfig | null>(null);
  const [liveStart, setLiveStart] = useState<{ a: number; b: number } | undefined>(undefined);
  const [liveResume, setLiveResume] = useState<StoredLiveMatch | undefined>(undefined);
  const [matchKey, setMatchKey] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const [history, setHistory] = useState<RecordedMatch[]>(() => loadChecked(LS_HISTORY, isHistoryData, () => SEED_HISTORY));
  const [rsvps, setRsvps] = useState<Record<string, boolean>>(() => loadChecked(LS_RSVPS, isRsvpsData, () => ({})));
  const [stats, setStats] = useState<DerivedStats>(() => loadChecked(LS_STATS, isStatsData, defaultStats));
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [savedMatch, setSavedMatch] = useState<StoredLiveMatch | null>(() => loadLiveMatch());
  const [savedUnreadable, setSavedUnreadable] = useState<boolean>(() => {
    try { return localStorage.getItem(LIVE_KEY) !== null && loadLiveMatch() === null; } catch { return false; }
  });
  const toastTimers = useRef<number[]>([]);
  const historyRef = useRef(history);
  const statsRef = useRef(stats);

  useEffect(() => { window.scrollTo({ top: 0 }); }, [view]);
  // Writes are guarded: a full or blocked storage must never crash the app.
  useEffect(() => { historyRef.current = history; writeJSON(LS_HISTORY, history); }, [history]);
  useEffect(() => { writeJSON(LS_RSVPS, rsvps); }, [rsvps]);
  useEffect(() => { statsRef.current = stats; writeJSON(LS_STATS, stats); }, [stats]);

  // Ask the browser to keep this app's storage. Best effort, never a guarantee.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (!navigator.storage?.persisted) { if (!cancelled) setPersisted(null); return; }
        let ok = await navigator.storage.persisted();
        if (!ok && navigator.storage.persist) ok = await navigator.storage.persist();
        if (!cancelled) setPersisted(ok);
      } catch {
        if (!cancelled) setPersisted(null);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const toast = useCallback((msg: string) => {
    const id = Math.random().toString(36).slice(2, 9);
    setToasts((t) => [...t.slice(-2), { id, msg }]);
    const timer = window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3600);
    toastTimers.current.push(timer);
  }, []);

  const refreshSavedMatch = useCallback(() => {
    const next = loadLiveMatch();
    setSavedMatch(next);
    setSavedUnreadable(!next && hasLiveMatchRaw());
  }, []);

  // Whenever the dashboard is shown, re-read the unfinished match from storage.
  useEffect(() => { if (view === "dashboard") refreshSavedMatch(); }, [view, refreshSavedMatch]);

  const startLive = useCallback((config: MatchConfig, startScore?: { a: number; b: number }, resume?: StoredLiveMatch) => {
    setLiveConfig(config);
    setLiveStart(startScore);
    setLiveResume(resume);
    setMatchKey((k) => k + 1);
    setView("live");
  }, []);

  const watchLive = useCallback((preset: LiveGamePreset) => {
    if (hasLiveMatchRaw() && !window.confirm("You have an unfinished match saved. Starting a new match will replace it. Continue?")) return;
    startLive(preset.config, preset.startScore);
    toast(`You're courtside — ${preset.court}`);
  }, [startLive, toast]);

  const openSetup = useCallback((court?: string) => {
    if (hasLiveMatchRaw() && !window.confirm("You have an unfinished match saved. Starting a new match will replace it. Continue?")) return;
    setSetupCourt(court);
    setSetupOpen(true);
  }, []);

  const resumeMatch = useCallback(() => {
    if (!savedMatch) return;
    startLive(savedMatch.config, savedMatch.startScore, savedMatch);
    setSavedMatch(null);
    toast(`Match resumed — ${savedMatch.config.court.split("·")[0].trim()}`);
  }, [savedMatch, startLive, toast]);

  const discardSavedMatch = useCallback(() => {
    if (!window.confirm("Discard the unfinished match? This cannot be undone.")) return;
    clearLiveMatch();
    setSavedMatch(null);
    setSavedUnreadable(false);
    toast("Unfinished match discarded");
  }, [toast]);

  const exportBackup = useCallback(() => {
    const backup = createBackup();
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    a.href = url;
    a.download = `dinkr-backup-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast("Backup saved to your downloads");
  }, [toast]);

  const importBackup = useCallback(async (file: File) => {
    let content: string;
    try {
      content = await file.text();
    } catch {
      toast("Couldn't read that file.");
      return;
    }
    const check = validateBackup(content);
    if (!check.ok) { toast(`⚠ ${check.error}`); return; }
    if (!window.confirm(`Restore this backup?\n\n${describeBackup(check.backup)}\n\nYour current data will be replaced (a safety copy is kept first).`)) return;
    const result = applyBackup(check.backup);
    if (!result.ok) { toast(`⚠ ${result.error}`); return; }
    // Refresh the screen from what is now stored.
    setHistory(loadChecked(LS_HISTORY, isHistoryData, () => SEED_HISTORY));
    setRsvps(loadChecked(LS_RSVPS, isRsvpsData, () => ({})));
    setStats(loadChecked(LS_STATS, isStatsData, defaultStats));
    refreshSavedMatch();
    toast(`Backup restored (${result.restored.length} item${result.restored.length === 1 ? "" : "s"})`);
  }, [toast, refreshSavedMatch]);

  const handleFinish = useCallback((outcome: MatchOutcome): boolean => {
    const { config, winner, games, completed } = outcome;
    const youInA = config.playersA.includes(YOU.name);
    const youInB = config.playersB.includes(YOU.name);

    const last = games[games.length - 1];
    const detail = games
      .map((g) => (youInA ? `${g.a}–${g.b}` : `${g.b}–${g.a}`))
      .join(", ");

    if (!youInA && !youInB) {
      toast(`Session finished — ${config.teamAName} vs ${config.teamBName}`);
      clearLiveMatch();
      setSavedMatch(null);
      return true;
    }

    const yourTeam: TeamId = youInA ? "A" : "B";
    const youWon = winner === yourTeam;
    const oppTeam: TeamId = yourTeam === "A" ? "B" : "A";
    const oppPlayers = oppTeam === "A" ? config.playersA : config.playersB;

    const prevStats = statsRef.current;
    const wins = prevStats.wins + (youWon ? 1 : 0);
    const losses = prevStats.losses + (youWon ? 0 : 1);
    const nextStats: DerivedStats = {
      wins,
      losses,
      sessions: prevStats.sessions + 1,
      winRate: wins / (wins + losses),
      rating: Math.round(Math.min(6, Math.max(2, prevStats.rating + (youWon ? 0.06 : -0.04))) * 100) / 100,
      streak: youWon ? (prevStats.streak > 0 ? prevStats.streak + 1 : 1) : prevStats.streak < 0 ? prevStats.streak - 1 : -1,
    };

    const now = new Date();
    const dateLabel = `Today · ${now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
    const entry: RecordedMatch = {
      id: `m-${Date.now()}`,
      opponent: oppPlayers.join(" & "),
      opponentShort: oppPlayers.map((p) => p.split(" ").slice(-1)[0]).join(" / "),
      meta: `${config.format === "doubles" ? "Doubles" : "Singles"} · ${config.court.split("·")[0].trim()}`,
      detail: detail || "—",
      gamesLabel: `${youWon ? "Won" : "Lost"} in ${games.length} game${games.length === 1 ? "" : "s"}${completed ? "" : " · ended early"}`,
      dateLabel,
      a: last ? (youInA ? last.a : last.b) : 0,
      b: last ? (youInA ? last.b : last.a) : 0,
      winner: youWon ? "A" : "B",
      completed,
      color: playerColor(oppPlayers[0] ?? "Opponent"),
    };

    const prevHistory = historyRef.current;
    const nextHistory = [entry, ...prevHistory].slice(0, 10);

    // Write first, verify, and only then update the screen and drop the backup.
    const historyOk = writeJSON(LS_HISTORY, nextHistory);
    const statsOk = writeJSON(LS_STATS, nextStats);
    const verified =
      historyOk && statsOk &&
      JSON.stringify(readJSON(LS_HISTORY)) === JSON.stringify(nextHistory) &&
      JSON.stringify(readJSON(LS_STATS)) === JSON.stringify(nextStats);

    if (!verified) {
      // Put back exactly what was there before, so nothing is half-written.
      writeJSON(LS_HISTORY, prevHistory);
      writeJSON(LS_STATS, prevStats);
      toast("⚠ Couldn't save the result. The unfinished match is still kept on this phone — try again.");
      return false;
    }

    setHistory(nextHistory);
    setStats(nextStats);
    if (!clearLiveMatch()) {
      // Last resort: mark the leftover snapshot as already recorded so it can never be counted twice.
      const leftover = loadLiveMatch();
      if (leftover) saveLiveMatch({ ...leftover, recorded: true });
    }
    setSavedMatch(null);
    toast(youWon ? `Win saved — rating updated to ${nextStats.rating.toFixed(2)}` : "Result saved — on to the next rally");
    return true;
  }, [toast]);

  const toggleRsvp = useCallback((ev: GameEvent) => {
    const going = !rsvps[ev.id];
    setRsvps((r) => ({ ...r, [ev.id]: going }));
    toast(going
      ? `You're in — see you at ${ev.court}, ${ev.day} ${ev.date}`
      : `Removed from ${ev.title}`);
  }, [toast, rsvps]);

  const navItems: { id: View; label: string; icon: typeof Home }[] = [
    { id: "dashboard", label: "Dashboard", icon: Home },
    { id: "events", label: "Events", icon: CalendarDays },
    { id: "leaderboard", label: "Ranking", icon: Trophy },
  ];
  const isActive = (id: View) => view === id;

  return (
    <div className="shell">
      {/* ——— Topbar ——— */}
      <header className="topbar">
        <button className="brand" onClick={() => setView("dashboard")} aria-label="Dinkr home">
          <span className="brand-ball" aria-hidden />
          Dinkr<em>.</em>
        </button>

        <nav className="nav-pill" aria-label="Primary">
          {navItems.map((item) => (
            <button
              key={item.id}
              className={isActive(item.id) ? "active" : ""}
              onClick={() => setView(item.id)}
              aria-current={isActive(item.id) ? "page" : undefined}
            >
              <item.icon size={16} /> {item.label}
            </button>
          ))}
          <button className={view === "live" ? "active" : ""} onClick={() => (liveConfig ? setView("live") : openSetup())}>
            <Play size={15} /> Live session
          </button>
        </nav>

        <div className="topbar-actions">
          <button className="icon-btn" onClick={() => toast("3 updates: Maya challenged you · 2 RSVPs confirmed · Ladder reset Monday")} aria-label="Notifications">
            <Bell size={17} /><span className="ping" />
          </button>
          <button
            className="btn btn-primary sm"
            onClick={() => openSetup()}
          >
            <Plus size={15} strokeWidth={2.8} /> New session
          </button>
          <button onClick={() => setView("leaderboard")} aria-label={`Your profile — rating ${stats.rating.toFixed(2)}`} title={`${YOU.name} · ${stats.rating.toFixed(2)}`}>
            <Avatar name={YOU.name} size="md" color={YOU.color} />
          </button>
        </div>
      </header>

      {/* ——— Views ——— */}
      <main>
        {view === "dashboard" && (savedMatch || savedUnreadable) && (
          <ResumeMatchBanner
            snapshot={savedMatch}
            unreadable={!savedMatch && savedUnreadable}
            onResume={resumeMatch}
            onDiscard={discardSavedMatch}
          />
        )}
        {view === "dashboard" && (
          <Dashboard
            stats={stats}
            history={history}
            onNewSession={() => openSetup()}
            onWatchLive={watchLive}
            goEvents={() => setView("events")}
            goLeaderboard={() => setView("leaderboard")}
            toast={toast}
          />
        )}
        {view === "dashboard" && (
          <BackupControls onExport={exportBackup} onImport={importBackup} persisted={persisted} />
        )}
        {view === "live" && liveConfig && (
          <LiveSession
            key={matchKey}
            config={liveConfig}
            startScore={liveStart}
            resume={liveResume}
            onExit={() => { setView("dashboard"); refreshSavedMatch(); }}
            onFinish={handleFinish}
            toast={toast}
          />
        )}
        {view === "events" && (
          <Events rsvps={rsvps} onToggleRsvp={toggleRsvp} onStartAtCourt={(c) => openSetup(c)} />
        )}
        {view === "leaderboard" && <Leaderboard stats={stats} />}
      </main>

      {view !== "live" && (
        <footer style={{ textAlign: "center", marginTop: 48 }} className="muted">
          <span className="display" style={{ fontWeight: 700, color: "var(--ink)", fontSize: 15 }}>Dinkr.</span>
          <span style={{ fontSize: 13 }}> Score it live. Track it forever. See you at the kitchen line.</span>
        </footer>
      )}

      {/* ——— Mobile nav ——— */}
      <nav className="mobile-nav" aria-label="Mobile">
        <div className="mn-inner">
          <button className={`mn-item ${isActive("dashboard") ? "active" : ""}`} onClick={() => setView("dashboard")}>
            <Home size={21} /> Home
          </button>
          <button className={`mn-item ${isActive("events") ? "active" : ""}`} onClick={() => setView("events")}>
            <CalendarDays size={21} /> Events
          </button>
          <button className="mn-fab" onClick={() => openSetup()} aria-label="Start a new session"><Play size={22} /></button>
          <button className={`mn-item ${isActive("leaderboard") ? "active" : ""}`} onClick={() => setView("leaderboard")}>
            <Trophy size={21} /> Ranking
          </button>
          <button className={`mn-item ${view === "live" ? "active" : ""}`} onClick={() => (liveConfig ? setView("live") : openSetup())}>
            <span className="live-dot" style={{ margin: "4px 0" }} /> Live
          </button>
        </div>
      </nav>

      {/* ——— Setup modal ——— */}
      {setupOpen && (
        <SetupModal
          initialCourt={setupCourt}
          onClose={() => setSetupOpen(false)}
          onStart={(c) => {
            setSetupOpen(false);
            startLive(c);
            toast(`Session started at ${c.court.split("·")[0].trim()}`);
          }}
        />
      )}

      {/* ——— Toasts ——— */}
      <UpdatePrompt matchActive={view === "live"} />
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="toast"><CheckCircle2 size={17} /> {t.msg}</div>
        ))}
      </div>
    </div>
  );
}
