# Dinkr Open Play and Recurring Sessions

**Authoritative rules:** [PRD v2.1 Addendum §18.2](./PRD_V2.1_ADDENDUM.md#182--matchmaking), [§18.3](./PRD_V2.1_ADDENDUM.md#183--match-scoring), [§18.12](./PRD_V2.1_ADDENDUM.md#1812--recurring-open-play), clarifications M-1–M-6, S-1–S-4, RC-1–RC-3; [PRD v2.0 §6–§7](./PRD.md#6-open-play-sessions)  
**Related documents:** [`MATCHMAKING.md`](./MATCHMAKING.md), [`MATCH_SCORING.md`](./MATCH_SCORING.md), [`RATING_SYSTEM.md`](./RATING_SYSTEM.md)

## 1. Purpose and session setup

An Open Play session is a host-operated series of matches with a roster, attendance/availability, court allocation, matchmaking, live scoring, and independent court progression. The host operates all courts from the same device; Dinkr must not imply multi-device control or cloud sync.

Session fields include:

- Session name, date, start time, optional end time.
- Venue and selected courts.
- Player roster.
- Notes.
- Match format: singles or doubles (doubles is primary/default).
- Participation target/soft max limit (owner defaults: target 3 completed matches, soft max 4; optional host override/session limit).
- Scoring configuration snapshot (permitted presets; default games to 11 win-by-2, Best of 3).
- Status: Planned, Active, Completed, Cancelled.
- Timestamps/audit.

A one-time session can be created directly. Recurring sessions follow §7 below.

## 2. Attendance and eligibility

Participant attendance states:

- **Rostered/Invited** (not yet present; not eligible for match assignment).
- **Present** (eligible if not otherwise blocked).
- **Late** (not eligible until host confirms/marks available).
- **Sitting Out** (temporarily excluded until returned to available).
- **Departed** (excluded from future scheduling).
- **Removed** (excluded from future scheduling).

Rules:

- Only active players who are Present and available (not playing, not sitting out, not departed/removed/disqualified, no conflicting match) may be assigned to a new match.
- Late arrivals become eligible only after host confirmation from their confirmation time.
- Sitting out excludes from future scheduling temporarily; returning starts a new available/waiting interval.
- Departed/removed players are excluded from future matches. Departure must not silently cancel/rewrite an in-progress match: it remains intact until host records valid completion, void, or other explicit resolution. Departure affects only future scheduling.
- Attendance changes are timestamped and preserved in audit history.
- Host can add late players, change attendance, sit out/return, record departure, remove from future scheduling.
- Inactive players are excluded from new sessions/assignments by default; historical records retain their names and matches.

### Counters and waiting

Completed games/matches per player, waiting info, and last-played timestamps are derived from canonical session attendance and completed matches—never manually edited counters.

- **Completed games means completed matches** for participation limits/history; individual game scores do not substitute for that count.
- Waiting starts when a player becomes eligible and available; resets when assigned to a new match; does not accrue while playing, sitting out, departed, or removed; after a match completes a new interval starts at completion if still available. Detailed lifecycle is in [`MATCHMAKING.md`](./MATCHMAKING.md) §4.1.
- The host must see who is Available, Playing, Sitting Out, Late, Departed, or Removed.

## 3. Session controls and live state

The host can start, pause, resume, complete, and cancel sessions; generate/regenerate future matchups; manually edit future assignments; assign/reassign courts; open scheduled matches for live scoring; view completed matches and player counts.

- A paused session accepts no new match generation but preserves live match state; in-progress matches can still be resolved explicitly under host control. Warn before any action affecting an in-progress match.
- Live score/service state is persisted independently per active match so reload/offline interruption resumes exactly. Paused live matches remain in-progress with persisted pause state.
- Only starting scoring changes a match from Scheduled to In progress. Scheduled matches never count as played/stats/ratings.
- Completing a match only on confirmed valid result updates derived stats/counts/waiting, releases that court, advances only that court's queue independently, applies ratings only if eligible, and audits/persists atomically. Completing on Court 1 never resets/delays Court 2.

## 4. Matchmaking within Open Play

Automatic matchmaking follows the exact owner weights and deterministic scoring in [`MATCHMAKING.md`](./MATCHMAKING.md):

- 30% fewer completed matches, 30% longer waiting, 25% balanced team ratings, 10% avoid repeated partners, 5% avoid repeated opponents; each normalized 0–100 before weighted sum.
- Default target 3 completed matches, soft max 4, host override allowed.
- Rest preference: at least one complete match between appearances, avoid consecutive while other eligible players wait; allow consecutive when pool insufficient subject to host control.
- Host can accept/reject proposals, replace players, change partners/opponents/courts, regenerate, lock matches; automatic generation never overrides locked matches.
- Exact score ties are presented to host (no invented sporting tiebreak).
- Format is fixed per session; no mixed singles/doubles generation.

### Manual assignment and regeneration

Manual assignments validate exact format, active/eligible/available players, distinct side members, no duplicate player in simultaneous matches, selected court ownership/availability, and conflict rules. The host can choose players, change partners/opponents, move scheduled matches to available courts, remove scheduled matches from queue, and reorder.

Queue regeneration:

- Preserves completed matches, in-progress/live matches, and locked/manual-protected assignments to keep.
- Recomputes only eligible unstarted unlocked assignments.
- Shows a preview/confirmation of what will change.
- Validates availability and court conflicts, never duplicates a player in simultaneous matches, and never deletes historical results.
- Deterministic for same input state/options.

## 5. Courts and rotation

- Each selected court has its own current match and future queue.
- A court is locked by its in-progress match; other courts continue unaffected.
- On completion the court becomes available and advances independently.
- Late arrivals/departures affect future assignments only and never modify a match in progress.
- Session board shows court state, scheduled match, in-progress match, completed result, and next available action.

## 6. Session completion/cancellation

- Completed session preserves history and is read-only for competitive records.
- Cancelling a session/occurrence creates no new matches or rating changes. Already completed results remain historical; an in-progress match must be explicitly resolved before cancellation rather than silently discarded.
- Destructive removal/reset requires confirmation and safe backup/snapshot behavior; no silent erasure of completed matches or rating ledger entries.

## 7. Recurring Open Play (§18.12, RC-1–RC-3)

### Supported patterns and template fields

- Daily.
- Weekly.
- Selected weekdays.
- Every two weeks.
- Monthly.

A series stores: name, start time, duration, venue, courts, default match format, default attendance settings, optional participant limit, recurrence pattern/anchor, and active/template status. Use local device calendar dates/times; displayed times remain local consistently and timestamps are unambiguous ISO-8601.

### Rolling generation

- Generate upcoming occurrences **8 weeks ahead** using a rolling window: current local datetime through the next 56 calendar days, including occurrences starting after "now" and ending at/in the horizon.
- Generation is idempotent per `seriesId + localDate + startTime`: never duplicate an existing occurrence, including a cancelled occurrence; store a cancellation exception so it is not recreated.
- Recurrence dates:
  - Daily: every calendar day.
  - Weekly: anchor weekday each week.
  - Selected weekdays: each selected weekday each week (ordered by weekday).
  - Every two weeks: anchor weekday every 14 calendar days from anchor.
  - Monthly: anchor day-of-month each month; in months lacking that day, use the month's last day.
- No end date/count is required by the rules; continue rolling generation while the series is active. Ending/deactivating the series stops future generation and preserves all generated history/sessions.

### Independence

Each occurrence is a fully independent session record with its own attendance, matches, scores/results, statistics, and eligible rating effects. Occurrences copy configuration/initial defaults only; participant attendance and matches are never shared mutable state between occurrences.

### Edit scopes and cancellation

- **This occurrence only:** update only that occurrence; series template and other occurrences unchanged. Completed/in-progress historical scoring/results are never rewritten; only safe metadata such as notes may change after play begins.
- **This and future:** update selected occurrence and later non-historical occurrences (preserve earlier, completed/in-progress, cancelled). Update template for future generation; prefer in-place updates for planned occurrences to retain IDs/links; create newly needed occurrences transactionally.
- **Entire series:** update template and all non-historical occurrences consistent with the change while preserving completed/in-progress/cancelled history and all generated past data.
- **Cancel one occurrence:** cancels only that occurrence (records exception), does not cancel series/other occurrences; creates no matches or rating changes. Planned occurrence produces no matches; existing completed history preserved; live in-progress match explicitly resolved/voided under normal safeguards.

All scope edits/cancellations are atomic, validated, timestamped, and audited. Do not represent cancelled occurrences as deleted history.

## 8. Current implementation gap (Stage 1)

At baseline `904aeb5`:

- Implemented: one-time Open Play session CRUD/status, attendance states/transitions, late/confirm/sit-out/departure/removal, manual proposal validation/capacity/raw metrics, match assignment/lifecycle, court board, independent live snapshots, manual queue edits/regeneration safeguards.
- Not yet implemented: approved weighted automatic matchmaking and waiting-time reset model, default target/soft-max semantics, scoring defaults enforcement, recurring series schema/generation/edit scopes/cancellations, and immediate rest/soft-max gating.
- Current UI still exposes unresolved matchmaking/scoring gate language; Stage 2 must replace it with implemented approved rules. Until then recurring Open Play must be shown unavailable, not as a working shell.
