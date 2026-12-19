import { useState } from "react";
import { CalendarClock, Pause, Play, RefreshCw } from "lucide-react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { generateOpenPlaySeriesOccurrences, setOpenPlaySeriesActive } from "../../domain/commands/openPlay";
import type { ClubDatabase, ID, RecurrencePattern } from "../../domain/types";

const PATTERN_LABEL: Record<RecurrencePattern, string> = {
  daily: "Daily",
  weekly: "Weekly",
  "selected-weekdays": "Selected weekdays",
  "every-two-weeks": "Every two weeks",
  monthly: "Monthly",
};

const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function patternSummary(pattern: RecurrencePattern, weekdays: number[]): string {
  if (pattern === "selected-weekdays") {
    return weekdays.length === 0
      ? "No weekdays selected"
      : weekdays.map((weekday) => WEEKDAY_LABELS[weekday]).join(", ");
  }
  return PATTERN_LABEL[pattern];
}

/**
 * Host management for recurring Open Play series (§18.12): rolling-window
 * generation and pause/resume. Occurrence-level edits and cancellations live on
 * the occurrence itself so the scope choice is always explicit.
 */
export default function OpenPlaySeriesCard({
  db,
  runCommand,
  onOpenSeriesOccurrence,
}: {
  db: ClubDatabase;
  runCommand: RunCommand;
  onOpenSeriesOccurrence: (sessionId: ID) => void;
}) {
  const [issues, setIssues] = useState<CommandIssue[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const series = [...db.openPlaySeries].sort((a, b) => a.name.localeCompare(b.name));

  const report = (outcome: ReturnType<RunCommand>, savedMessage: string) => {
    if (outcome.status === "saved" || outcome.status === "unchanged") {
      setIssues([]);
      setNotice(savedMessage);
      return;
    }
    setNotice(null);
    setIssues(
      outcome.status === "invalid"
        ? outcome.issues
        : outcome.status === "save-failed"
          ? [{ path: "", message: outcome.error }]
          : [],
    );
  };

  const generate = (seriesId: ID) => {
    const outcome = runCommand((current) =>
      generateOpenPlaySeriesOccurrences(current, { seriesId }, createCommandContext()),
    );
    const created = outcome.status === "saved" ? String(outcome.value) : "0";
    report(outcome, `${created} new occurrence(s) generated for the rolling eight-week window.`);
  };

  const toggleActive = (seriesId: ID, active: boolean) => {
    const outcome = runCommand((current) =>
      setOpenPlaySeriesActive(current, { seriesId, active }, createCommandContext()),
    );
    report(outcome, active ? "Series resumed; future occurrences may generate." : "Series paused; history is preserved.");
  };

  if (series.length === 0) {
    return (
      <section className="card card-pad" aria-label="Recurring series">
        <div className="eyebrow">Recurring</div>
        <h3 className="display card-title">Series</h3>
        <p className="muted module-note">
          No recurring series exists. Create a session and choose a repeat pattern to start one.
        </p>
      </section>
    );
  }

  return (
    <section className="card" aria-label="Recurring series">
      <div className="card-head spread">
        <div style={{ minWidth: 0 }}>
          <div className="eyebrow">Recurring</div>
          <h3 className="display card-title">{series.length} series</h3>
        </div>
        <span className="chip"><CalendarClock size={12} /> Rolling 8 weeks</span>
      </div>

      {notice && <div className="rule-note" style={{ margin: "0 22px 12px" }}>{notice}</div>}
      {issues.length > 0 && (
        <div className="dialog-error" role="alert" style={{ margin: "0 22px 12px" }}>
          {issues.map((issue, index) => (
            <p key={`${issue.path}-${index}`}>{issue.message}</p>
          ))}
        </div>
      )}

      <div className="list-stack">
        {series.map((row) => {
          const occurrences = db.openPlaySessions
            .filter((session) => session.seriesId === row.id)
            .sort((a, b) => `${a.date}T${a.startTime}`.localeCompare(`${b.date}T${b.startTime}`));
          const next = occurrences.find(
            (session) => session.status === "planned" || session.status === "active",
          ) ?? null;
          return (
            <div className="list-row settings-row" key={row.id}>
              <span className="list-main">
                <b>{row.name}</b>
                <span className="muted">
                  {patternSummary(row.pattern, row.weekdays)} · {row.startTime}
                  {row.endTime ? `–${row.endTime}` : ""} · {occurrences.length} occurrence(s)
                  {next ? ` · next ${next.date} ${next.startTime}` : " · no upcoming occurrence"}
                </span>
                <span className="muted">
                  Template revision {row.templateRevision}
                  {row.venueId ? ` · ${db.venues.find((venue) => venue.id === row.venueId)?.name ?? "Unknown venue"}` : " · no venue"}
                </span>
              </span>
              <span className={`chip ${row.active ? "lime" : ""}`}>{row.active ? "Active" : "Paused"}</span>
              {next && (
                <button type="button" className="btn btn-ghost sm" onClick={() => onOpenSeriesOccurrence(next.id)}>
                  Open next
                </button>
              )}
              <button type="button" className="btn btn-ghost sm" onClick={() => generate(row.id)} disabled={!row.active}>
                <RefreshCw size={14} /> Generate
              </button>
              <button type="button" className="btn btn-ghost sm" onClick={() => toggleActive(row.id, !row.active)}>
                {row.active ? <><Pause size={14} /> Pause</> : <><Play size={14} /> Resume</>}
              </button>
            </div>
          );
        })}
      </div>
      <p className="muted module-note" style={{ padding: "0 22px 18px" }}>
        Generation is idempotent per series, local date and start time. Cancelled occurrences stay recorded as
        exceptions and are never recreated.
      </p>
    </section>
  );
}
