# Dinkr Rules — Master Reference

This document is the navigable master summary of Dinkr's product and sporting rules. It links to the detailed authoritative definitions; where a detail appears in more than one document, the detailed rule and [PRD v2.1 Addendum](./PRD_V2.1_ADDENDUM.md) control, and all copies must remain consistent.

## 1. Authority

Rules hierarchy:

1. [PRD v2.0](./PRD.md) (root [`PRD.md`](../PRD.md) remains untouched; SHA-256 `067E045FFEDD97ADBC4942101D74641E1514E08A8DE393D75F9D7ACAA5A75B48`) and [PRD v2.1 Owner-Authorized Addendum](./PRD_V2.1_ADDENDUM.md).
2. [Decision Log](./DECISION_LOG.md).
3. Architecture and implementation documentation in this directory.
4. Existing code and tests.

Never invent replacement rules. Where code conflicts with rules, fix the code in Stage 2, not the specification. The addendum resolves §18.1–§18.13. Stage 1 documented the rules without changing application behavior; Stage 2 is implementing them.

## 2. Product identity and hard constraints

- **Product:** Dinkr — a premium pickleball club and event management application for the **host/organizer**.
- **User model:** Single-device, local-first, offline-capable PWA operated only by the host. Players are records, not signed-in users. No accounts, login, cloud sync, multi-device simultaneous operation, multi-tenancy, payments, subscriptions, paid infrastructure, online court booking, messaging/social network, external API dependency for core operation, or player self-service portal.
- **Deployment:** GitHub Pages static hosting. Core workflows work offline after installation; internet only required to obtain/update the app.
- **Identity:** Preserve Dinkr's name, warm paper/ink/lime/coral/amber/sky design system, Space Grotesk/Inter/JetBrains Mono typography, rounded cards/layered shadows, existing animations/motion character, responsive mobile/tablet/desktop layouts, scoring interface/feel, and installable PWA behavior. Never copy another product's interface or abandon Dinkr's identity.
- **Fresh install:** Completely empty club database—zero players, matches, events, tournaments, ratings, activity, statistics, or demo data. Default configuration (club settings, six default divisions, parameter/preset defaults) is allowed and is not demo club data.
- **Data stewardship:** All dates/times are local-device values displayed consistently; persisted timestamps use unambiguous ISO-8601 retaining local display meaning. Never use display names as identifiers or bracket references.
- **Protected backup:** A separate protected backup copy exists outside the application. Never access, search for, inspect, modify, or delete it. Do not assume a backup file path. Backup files are read-only inputs; legacy data is never auto-imported.

## 3. Vocabulary

| Term | Meaning |
|---|---|
| **Player** | Persistent club directory person record with stable ID. |
| **Host** | Authorized operator of Dinkr on this device. |
| **Division** | Host-managed skill grouping, separate from numeric rating; never inferred from rating. |
| **Rating** | Current official numeric club rating (default 2.50, minimum 2.00). |
| **Eligible match** | Completed valid match explicitly classified for official rating. |
| **Match** | A contest between Side A and Side B; one player/side in singles, two distinct players/side in doubles. |
| **Game** | A scoring unit within a match (best-of series). |
| **Scheduled match** | Created/generated, not started; never counts as played. |
| **In-progress match** | Live scoring started, result not confirmed; may be paused. |
| **Completed match** | Confirmed valid final result. |
| **Void match** | Host-invalidated match; excluded from statistics/ratings. |
| **Match category** | Source/classification (Open Play, internal mini-tournament, external tournament, friendly, practice, exhibition, etc.). |
| **Open Play session** | Host-run session with roster, attendance, court rotation, matchmaking, and live scoring. |
| **Fixed doubles** | Registered pair stays partners for the relevant event/tournament. |
| **Rotating doubles** | Open Play players form different pairs across rounds. |
| **Snapshot** | Schema-versioned recoverable copy of protected tournament/session state. |
| **Guest** | Event participant without a permanent player account/rating. |
| **Series** | Recurring Open Play template that generates independent session occurrences. |

## 4. Players and ratings

- Player record: stable ID; required full name; optional contact/avatar; Active/Inactive; division; current rating; derived classification; derived eligible completed-match count; derived wins/losses; match/rating history; notes; timestamps.
- Deactivation is preferred over deletion. Inactive players are excluded from new scheduling/registration by default but retain history/ratings. Hard deletion of records with history requires a separately approved policy—do not expose silent destructive delete.
- Default divisions in order: Beginner, Advanced Beginner, Low Novice, High Novice, Low Intermediate, High Intermediate. Host may add/rename/reorder/deactivate/manage; existing records remain valid on renames/deactivation.
- Default starting rating 2.50; minimum 2.00; host may assign an initial rating ≥2.00 as an audited initial assessment. Classification is by eligible completed-match count only: Provisional 0–8, Developing 9–19, Established 20+.
- **Rating formula (`dinkr-rating-v1`)** — authoritative detail and worked examples in [`RATING_SYSTEM.md`](./RATING_SYSTEM.md):
  - Parameters: initial 2.50, minimum 2.00, K 0.060, margin coefficient 0.500, expected divisor 0.350, max delta ±0.150, no maximum rating.
  - `Expected_A = 1/(1+10^((Rating_B-Rating_A)/0.350))`, `Expected_B = 1-Expected_A` (doubles ratings are team averages).
  - `Margin_Ratio = |PF-PA|/(PF+PA)`, `Margin_Multiplier = 1+(0.500×Margin_Ratio/0.350)`; zero total points invalid.
  - `Player_K = 0.060 × classification multiplier` (Provisional 1.50, Developing 1.00, Established 0.75); `Effective_K` is average of all participants' Player_K (4 for doubles, 2 for singles).
  - `Raw_Delta = Effective_K × (Actual - Expected) × Margin_Multiplier`; `Actual` is 1/0/0.5 (draw only if explicitly permitted); clamp ±0.150; round half away from zero to 2 decimals; add to previous; floor at 2.00. Doubles teammates receive same team delta.
  - Eligible: Team Open Play, approved internal mini-tournament. Ineligible: external tournament, friendly, practice, exhibition, forfeit without play, cancelled/void/scheduled/in-progress, anything not explicitly eligible.
  - Corrections preserve old result/ledger rows, create result version, mark old ledger entries superseded, replay affected eligible matches deterministically in chronological order, append new entries, update projections, audit administrator/reason.
  - Every ledger entry records player, match, previous/change/new rating, category, parameter snapshot, calculation version, source result version, timestamp, supersession/audit details.

## 5. Match scoring

Detailed in [`MATCH_SCORING.md`](./MATCH_SCORING.md).

- **Traditional side-out only**; rally scoring is unsupported and must not be labeled/offered. Only serving side scores; doubles first/second server plus initial-service exception; singles one server; side-out transitions; doubles cros-court swap on score; undo/pause/resume persist exact state.
- Defaults/presets: standard Best of 3 to 11 win-by-2; one game to 11; short tournament game 15; one game to 21; long tournament format Best of 5 to 11. Win-by-two always required. No arbitrary unlisted configuration.
- Config snapshotted on match; later changes never alter history.
- Match statuses: Scheduled, In progress (pausable), Completed, Void. Valid final score required for completion; scheduled never counts as played.
- Forfeits/walkovers are separate administrative results with fixed scores: one game 11–0; Best of 3 `11–0, 11–0`; Best of 5 `11–0` ×3. Used for bracket progression/standings only; never played matches/statistics/ratings.
- Result corrections append versions, preserve history, recalc stats/standings, flag downstream bracket review, and trigger rating replay.

## 6. Open Play and matchmaking

Detailed in [`OPEN_PLAY.md`](./OPEN_PLAY.md) and [`MATCHMAKING.md`](./MATCHMAKING.md).

- Session format singles or doubles (doubles default), fixed per session; no mixed-format generation.
- Attendance states: Rostered/Invited, Present, Late, Sitting Out, Departed, Removed. Only Present, active, available, non-conflicting players are eligible; late becomes eligible after host confirmation; departure/removal affects future scheduling and never rewrites live matches.
- Automatic matchmaking weights (normalize each factor 0–100, weighted sum):
  - Fewer completed matches 30%
  - Longer waiting time 30%
  - Balanced team ratings 25%
  - Avoid repeated partners 10%
  - Avoid repeated opponents 5%
- Waiting starts when eligible/available, resets on assignment, does not count playing/sitting/departed time; after completion starts again at completion if available.
- Default target 3 completed matches/player/session; soft maximum 4; players at soft max deprioritized while eligible below-limit players remain; host override allowed/audited.
- Rest default: at least one complete match between appearances; avoid consecutive games while other eligible players wait; allow consecutive when pool insufficient subject to host control; avoid repeated partners/opponents when practical. Host can override with audit.
- Highest-scoring valid proposal preferred; exact score ties presented to host (no silent ID/name sporting tiebreak). Locked matches and their players/courts are never modified automatically.
- Manual host control: accept/reject, replace players, change partners/opponents/courts, regenerate unstarted unlocked assignments, reorder/remove, lock matches. Manual changes obey hard format/eligibility/duplicate/conflict validation.
- Each court advances independently; live snapshots independent per active match. Regeneration preserves completed/in-progress/locked assignments and previews changes.
- Recurring Open Play supports daily, weekly, selected weekdays, every 2 weeks, monthly; rolling 8-week (56-day) occurrence generation; monthly days absent use last day of month; each occurrence is independent (own attendance/matches/results/stats/ratings). Edit scopes: this occurrence only / this and future / entire series. Cancelling one occurrence never cancels series; cancelled occurrences create no matches/ratings. No duplicate occurrence keys; cancellations recorded as exceptions.

## 7. Events, capacity, waitlists, and guests

Detailed in [`EVENTS.md`](./EVENTS.md).

- Event fields include capacity, confirmed/waitlisted registrations, registration opening/closing windows, status, notes, optional linked tournament.
- Only Confirmed registrations consume capacity. When full, registration becomes Waitlisted with sequential position. Capacity cannot drop below confirmed count; increasing capacity opens places through promotion workflow.
- On confirmed cancellation/direct or capacity opening, select earliest eligible waitlisted (lowest position), offer promotion with 2-hour acceptance window, reserve that place atomically; decline/expiry offers next eligible. If <2 hours before event start, host may confirm directly. At most one offer per final place, no double occupancy.
- Hosts can register guests (display name, optional contact, guest flag, participation history) without creating permanent players/ratings; guests never become permanent players/ratings automatically.
- Registration and attendance are separate. No-shows receive no attendance/participation credit. Event itself doesn't change ratings.
- Atomic commands and audit transitions for all offers/attendance/registrations.

## 8. Tournaments

Detailed in [`TOURNAMENTS.md`](./TOURNAMENTS.md).

- Formats: Round Robin, Swiss, Pool Play, Single Elimination, Double Elimination, Consolation. Singles or fixed-doubles entries. No rotating-doubles tournament or mixed-format without later approval. Stable entrant/team IDs and reproducible generation; names only snapshots.
- **Seeding:** manual seed → current eligible rating (doubles team average) → greater eligible match count → deterministic recorded-seed draw (`mulberry32-v1`). Persist seed/order.
- **Pools:** deterministic balanced sizing (N=0 none; N=1–4 one pool; N=5 two pools 3+2; N≥6 `k=floor(N/3)` with first `r=N mod k` pools size `floor(N/k)+1` and the rest `floor(N/k)`), always differing by ≤1 and yielding 3/4-sized pools for N≥6; snake seed placement skipping full pools; 12-team preset = 4 pools of 3, top 2 advance to 8-team championship, remaining 4 may enter optional consolation. No universal default advancing count otherwise—host must configure qualification.
- **Standings/tiebreaks:** wins → head-to-head only for exactly two tied → point differential → points scored; residual tie flagged for host, never name/ID/rating auto-tiebreak. Scheduled/in-progress/void excluded; administrative forfeits count only for progression/standings.
- **Single elimination:** next power-of-two bracket, canonical recursive seed placement, byes to highest seeds, explicit byes not played matches, winner-of/loser-of source references, avoid unnecessary first-round rematches when possible, no silent downstream inconsistency.
- **Double elimination:** winners/losers brackets; elimination after two losses; winners champ (0 losses) vs losers champ (1 loss) in Grand Final; if losers champ wins, mandatory separate Grand Final Reset with same scoring config.
- **Consolation:** optional, configured before start; host selects championship-eliminated entrants and entry stage; single elimination (one loss), final determines consolation champion; independent from championship.
- **Swiss:** default rounds: N≤1 → 0; N=2 → 1; N≥3 → `max(3, ceil(log2 N))` (so N=3 defaults to 3); host may configure a different positive round count before start; points win 1 / draw 0.5 only if explicitly permitted / loss 0 / bye 1; pair similar standings while avoiding repeat opponents; bye to lowest-ranked never-bye first; tiebreaks tournament points → h2h only if exactly two tied and met → opponents' cumulative points → point differential → points scored → original seed; highest final standing champion unless championship match explicitly configured before start.
- **Operations:** late grace 10 min (host extend/waive); forfeits admin scores 11–0 per format and no ratings; withdrawals before/after play preserve completed results and resolve future via forfeits/walkovers; replacements before first match or host-approved after start preserve original history/seek no rewrite, entry slot retains seed/bracket position; walk-ins only if format/state safe, never silently rebuild after results; disqualification records participant/reason/time/admin/affected matches/progression and never silently rewrites completed results; corrections append version, recalc standings, flag dependent matches host review, keep audit forever.
- **Scheduling/rest:** no simultaneous player/court participation; only tournament-assigned courts; default both at least one intervening complete tournament match and ≥15 min from prior match completion to next scheduled start; host emergency override with recorded reason/audit (never simultaneous override). Priority: progression-critical/championship → waiting longest → matches unlocking next stage → other. Manual scheduling always available; show unsatisfied constraints.
- **Snapshots:** before bracket regen, format change, reseeding, pool rebuild, participant removal/replacement, progression-affecting corrections, restoration. Include config, participants/teams, seeds, pools, matches, results, standings, courts, scheduling, timestamp, reason, schema version. Retention: keep union of latest 50, minimum 180 days, pinned, latest 10, only known-good recovery snapshot; auto-prune only if all guards allow; manual delete confirmed/audited. Restore: validate → preview → create verified recovery snapshot → apply atomically → verify; failure leaves exact prior state untouched; never overwrite unrelated club records.

## 9. Persistence, backup, recovery, and offline-first

Detailed in [`BACKUP_AND_RECOVERY.md`](./BACKUP_AND_RECOVERY.md) and [`DATA_MODEL.md`](./DATA_MODEL.md).

- Local versioned storage behind an adapter (currently single `dinkr.club.v2` LocalStorage document); canonical facts stored once; derived stats/standings/projections never trusted as independent editable truth. Persist every confirmed mutation, active match snapshots independently, queues/attendance/court state.
- Fresh install creates empty database. Corrupt/invalid stored data must not be silently overwritten with empty data: preserve raw rescue copy, show recovery screen, allow validated restore/recovery.
- Backups include all canonical records, settings, players, venues/courts, sessions/attendance, matches/result versions, rating ledger/parameters, events/participants, tournaments/entries/pools/references/snapshots, activity log, live snapshots, envelope metadata (app/kind/format/schema/exported timestamp).
- Restore validates envelope/version/records/relationships before change, previews, creates safety copy of current state, applies as one logical staged transaction, reads back/verifies, rolls back exactly on failure; never merges by name.
- Schema migrations versioned, validated before/after on copies, failed migration rolls back/leaves data intact. Legacy format-1 backups require explicit migration selection; never auto-import/modify protected backup. Existing backups remain untouched unless explicitly selected.
- Offline install/reload/navigation/resume and PWA update safety (never discard in-progress scoring/unsaved state; prompt/defer reload).

## 10. Data integrity and architecture invariants

Detailed in [`ARCHITECTURE.md`](./ARCHITECTURE.md), [`DATA_MODEL.md`](./DATA_MODEL.md), [`DEVELOPMENT_GUIDE.md`](./DEVELOPMENT_GUIDE.md).

- Domain logic independent of React/storage; commands/pure functions validate input/current state, build complete next database, validate cross-record integrity, persist/verify atomically, publish only after success, and append audit events. UI never mutates domain collections directly.
- Stable opaque IDs; no names as identity; deterministic pure generators; persisted random seeds/version; derived projections rebuildable from canonical records.
- Single source of truth: matches connect players/sides/games/results/source/scoring/eligibility; don't maintain conflicting manual counters.
- Required entities cover ClubSettings, Player, Venue, Court, OpenPlaySession, SessionParticipant, Match, MatchResultVersion, LiveMatchSnapshot, RatingApplication (extended per §18.1), Event, EventParticipant + Guest, Tournament, TournamentEntry/Team, TournamentPool, TournamentMatchReference, TournamentSnapshot, RecurringSeries (new), ActivityLog.
- Testing required for all domain rules, scoring, lifecycle, attendance, matchmaking golden cases, rating golden cases/corrections/idempotency, events capacity/promotion/guests, all tournament formats/standings/snapshots, backup/restore/corruption, PWA/offline, responsive widths/accessibility/reduced motion, performance with long histories.

## 11. UX and accessibility requirements

- Responsive at 320, 360, 390, 768, 1024, desktop with no horizontal overflow; navigation reachable at every width.
- Dialogs scroll internally on small screens, support Escape appropriately, focus management, and body scroll locking; touch targets/keyboard accessible; respect `prefers-reduced-motion`.
- Visible loading/saving/validation/offline/recovery/error/empty/success states; empty states state next useful action; no decorative control appears interactive without a working action; destructive actions require clear confirmation.
- Honest unavailable states only while a rule is genuinely unimplemented in a transitional build; once Stage 2 is complete, no resolved feature may be shown as a non-working shell.

## 12. Change control

[`AGENTS.md`](../AGENTS.md) and [`DEVELOPMENT_GUIDE.md`](./DEVELOPMENT_GUIDE.md) require all future coding assistants to read the relevant rules, inspect existing code, preserve architecture/data/identity, update docs when approved rules or behavior change, add/update tests for functionality changes, never invent replacement rules, never silently remove requirements, and preserve offline-first/PWA behavior. Any new owner-approved change must be recorded in the addendum/decision log and propagated consistently across these documents.
