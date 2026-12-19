import { useMemo, useState } from "react";
import { AlertTriangle, RefreshCw, Shuffle } from "lucide-react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import {
  generateNextSessionMatch,
  regenerateSessionQueue,
  type MatchmakingCandidateChoice,
} from "../../domain/commands/openPlay";
import { deriveMatchmakingReadiness } from "../../domain/matchmaking/readiness";
import type { ClubDatabase, ID } from "../../domain/types";
import Dialog from "../Dialog";
import { Issues } from "./openPlayUi";

interface Notice {
  tone: "info" | "warning";
  lines: string[];
}

/**
 * Host actions for the owner-weighted generator (§18.2, M-3): request the next
 * match, resolve an exact top-score tie by explicit host choice, or regenerate
 * the unstarted queue. Nothing is auto-assigned when scores tie.
 */
export default function MatchmakingActionsCard({
  db,
  sessionId,
  runCommand,
}: {
  db: ClubDatabase;
  sessionId: string;
  runCommand: RunCommand;
}) {
  // A single clock read for the read-only readiness display, like the sibling card.
  // eslint-disable-next-line react/purity
  const readiness = useMemo(() => deriveMatchmakingReadiness(db, sessionId, new Date()), [db, sessionId]);
  const [courtId, setCourtId] = useState<ID | "">("");
  const [overrideSoftMax, setOverrideSoftMax] = useState(false);
  const [overrideRest, setOverrideRest] = useState(false);
  const [tie, setTie] = useState<MatchmakingCandidateChoice[] | null>(null);
  const [tieChoice, setTieChoice] = useState(0);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [issues, setIssues] = useState<CommandIssue[]>([]);
  const [regenerateOpen, setRegenerateOpen] = useState(false);

  if (!readiness) return null;
  const { pool } = readiness;
  const live = pool.sessionStatus === "active" && !pool.paused;
  const freeCourts = pool.courts.filter((court) => court.lockedByMatchId === null);
  const playerName = (id: ID) => db.players.find((player) => player.id === id)?.fullName ?? id;

  const reportIssues = (outcome: ReturnType<RunCommand>) => {
    setIssues(
      outcome.status === "invalid"
        ? outcome.issues
        : outcome.status === "save-failed"
          ? [{ path: "", message: outcome.error }]
          : [],
    );
  };

  const suggest = () => {
    setIssues([]);
    setTie(null);
    setNotice(null);
    const outcome = runCommand((current) =>
      generateNextSessionMatch(
        current,
        {
          sessionId,
          courtId: courtId || null,
          overrideSoftMax: overrideSoftMax || undefined,
          overrideRest: overrideRest || undefined,
        },
        createCommandContext(),
      ),
    );
    if (outcome.status === "saved") {
      setNotice({ tone: "info", lines: ["Match created and added to the session queue."] });
      return;
    }
    if (outcome.status === "unchanged") {
      if (outcome.value.status === "tied") {
        setTie(outcome.value.candidates);
        setTieChoice(0);
        setNotice({
          tone: "warning",
          lines: [
            `${outcome.value.candidates.length} candidates share the exact top score. Choose one; no tiebreak is invented.`,
          ],
        });
      } else if (outcome.value.status === "none") {
        setNotice({ tone: "warning", lines: outcome.value.reasons });
      }
      return;
    }
    reportIssues(outcome);
  };

  const assignTied = () => {
    if (!tie) return;
    const candidate = tie[tieChoice];
    setIssues([]);
    const outcome = runCommand((current) =>
      generateNextSessionMatch(
        current,
        {
          sessionId,
          courtId: courtId || null,
          candidate: { sideA: candidate.sideA, sideB: candidate.sideB },
          overrideSoftMax: overrideSoftMax || undefined,
          overrideRest: overrideRest || undefined,
        },
        createCommandContext(),
      ),
    );
    if (outcome.status === "saved") {
      setTie(null);
      setNotice({ tone: "info", lines: ["Host-selected candidate created and added to the queue."] });
      return;
    }
    if (outcome.status === "unchanged") return;
    reportIssues(outcome);
  };

  const regenerate = () => {
    setRegenerateOpen(false);
    setIssues([]);
    setTie(null);
    const outcome = runCommand((current) => regenerateSessionQueue(current, { sessionId }, createCommandContext()));
    if (outcome.status === "saved" || outcome.status === "unchanged") {
      const lines = [
        `${outcome.value.created} match(es) created; ${outcome.value.voided} unstarted assignment(s) voided and recorded.`,
      ];
      if (outcome.value.tied.length > 0) {
        lines.push(`${outcome.value.tied.length} exact tie(s) stopped the queue and still need a host choice.`);
      }
      setNotice({ tone: outcome.value.tied.length > 0 ? "warning" : "info", lines });
      return;
    }
    reportIssues(outcome);
  };

  return (
    <section className="card card-pad" aria-label="Matchmaking actions">
      <div className="spread" style={{ alignItems: "flex-start" }}>
        <div style={{ minWidth: 0 }}>
          <div className="eyebrow">Matchmaking</div>
          <h3 className="display card-title">Generate the next match</h3>
        </div>
        <span className={`chip ${live ? "lime" : ""}`}>{live ? "Session live" : pool.paused ? "Session paused" : "Session not active"}</span>
      </div>

      <div className="player-toolbar" style={{ padding: 0, marginTop: 14 }}>
        <div className="field">
          <label htmlFor="matchmaking-court">Court</label>
          <select id="matchmaking-court" value={courtId} onChange={(event) => setCourtId(event.target.value)} disabled={!live}>
            <option value="">Best free court</option>
            {freeCourts.map((court) => (
              <option key={court.courtId} value={court.courtId}>{court.name}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="list-stack" style={{ marginTop: 4 }}>
        <label className="list-row static" style={{ paddingLeft: 0, paddingRight: 0 }}>
          <input type="checkbox" checked={overrideSoftMax} onChange={(event) => setOverrideSoftMax(event.target.checked)} disabled={!live} />
          <span className="list-main">
            <b>Override soft maximum games</b>
            <span className="muted">The advisory per-player maximum is recorded as a host override in the audit log.</span>
          </span>
        </label>
        <label className="list-row static" style={{ paddingLeft: 0, paddingRight: 0 }}>
          <input type="checkbox" checked={overrideRest} onChange={(event) => setOverrideRest(event.target.checked)} disabled={!live} />
          <span className="list-main">
            <b>Override rest rule</b>
            <span className="muted">Emergency only: the rest conflict and override are recorded; simultaneous play is still refused.</span>
          </span>
        </label>
      </div>

      <div className="dialog-actions" style={{ justifyContent: "flex-start", marginTop: 14 }}>
        <button type="button" className="btn btn-primary sm" onClick={suggest} disabled={!live}>
          <Shuffle size={14} /> Suggest next match
        </button>
        <button type="button" className="btn btn-ghost sm" onClick={() => setRegenerateOpen(true)} disabled={!live}>
          <RefreshCw size={14} /> Regenerate queue
        </button>
      </div>

      {notice && (
        <div
          className="rule-note"
          style={{
            marginTop: 12,
            ...(notice.tone === "warning" ? { borderColor: "var(--coral)", background: "#fff6f2" } : {}),
          }}
        >
          {notice.tone === "warning" && <b style={{ color: "var(--coral-deep)" }}><AlertTriangle size={12} /> Attention. </b>}
          {notice.lines.map((line) => <div key={line}>{line}</div>)}
        </div>
      )}

      {tie && (
        <div style={{ marginTop: 12 }}>
          <div className="eyebrow">Exact top-score tie · host choice</div>
          <div className="list-stack">
            {tie.map((candidate, index) => (
              <label className="list-row static" key={`${candidate.sideA.join("-")}|${candidate.sideB.join("-")}`} style={{ paddingLeft: 0, paddingRight: 0 }}>
                <input
                  type="radio"
                  name="matchmaking-tie"
                  checked={tieChoice === index}
                  onChange={() => setTieChoice(index)}
                />
                <span className="list-main">
                  <b>{candidate.sideA.map(playerName).join(" & ")} vs {candidate.sideB.map(playerName).join(" & ")}</b>
                  <span className="muted">Weighted score {candidate.score.toFixed(2)} · identical to the other candidates</span>
                </span>
              </label>
            ))}
          </div>
          <div className="dialog-actions" style={{ justifyContent: "flex-start" }}>
            <button type="button" className="btn btn-primary sm" onClick={assignTied}>
              Assign selected candidate
            </button>
          </div>
        </div>
      )}

      <Issues issues={issues} />

      <p className="muted module-note">
        Weights: 30% fewer completed matches · 30% longer waiting · 25% balanced ratings · 10% avoid repeated partners ·
        5% avoid repeated opponents. Every exclusion and score comes from stored attendance and match history.
      </p>

      {regenerateOpen && (
        <Dialog open onClose={() => setRegenerateOpen(false)} eyebrow="Queue" title="Regenerate the unstarted queue?">
          <p className="dialog-text">
            Every scheduled, unlocked assignment is voided with a recorded reason, then the generator rebuilds the queue.
            Completed results, in-progress matches, live snapshots and locked assignments are preserved.
          </p>
          <div className="dialog-actions">
            <span className="dialog-spacer" />
            <button type="button" className="btn btn-ghost" onClick={() => setRegenerateOpen(false)}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={regenerate}>Regenerate queue</button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
