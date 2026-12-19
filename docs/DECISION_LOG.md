# Dinkr Decision Log

**Status:** Permanent record of owner-approved rules and documentation decisions  
**Authority:** Below owner-approved [PRD v2.0](./PRD.md) and [PRD v2.1 Owner-Authorized Addendum](./PRD_V2.1_ADDENDUM.md); above architecture notes, code, and tests  
**Latest authorization date:** December 18, 2026  
**Documentation stage:** Stage 1 — rules documentation only (no runtime, schema, package, or behavior changes)

## 1. How this log is used

This log records decisions that resolve or interpret Dinkr's product and sporting rules. It is part of the binding authority chain:

1. Owner-approved [PRD v2.0](./PRD.md) and [PRD v2.1 Owner-Authorized Addendum](./PRD_V2.1_ADDENDUM.md).
2. This Decision Log.
3. Architecture and implementation documentation in `docs/` and root [`AGENTS.md`](../AGENTS.md).
4. Existing application code and tests.

If code conflicts with a recorded rule, the rule wins and the code is a Stage 2 implementation gap. Never rewrite a rule to match incomplete code. Never invent a sporting rule, coefficient, threshold, tiebreak, or policy to fill a gap; obtain and record explicit owner approval, or preserve an honest host-configuration requirement / unavailable state.

Entries are append-only in substance. Corrections add a new dated entry that explicitly supersedes the earlier one; do not silently rewrite past decisions. The deterministic clarifications in Addendum Part B are recorded here as implementation interpretations and must not subtly change owner parameters, weights, formulas, or sporting priorities.

## 2. Baseline and Stage 1 authorization

### D-001 — PRD v2.0 remains the untouched baseline

- **Date:** December 18, 2026
- **Decision:** Root [`PRD.md`](../PRD.md) is the original owner-approved PRD v2.0 baseline. It remains byte-for-byte untouched at SHA-256 `067E045FFEDD97ADBC4942101D74641E1514E08A8DE393D75F9D7ACAA5A75B48`.
- **Permanent copy:** [`docs/PRD.md`](./PRD.md) is an exact byte copy of root `PRD.md` for the permanent documentation set. Do not edit either file to incorporate addenda; changes are recorded in the addendum and this log.
- **Status:** The unresolved gates in PRD v2.0 §18.1–§18.13 are resolved by the owner-authorized addendum, not by editing PRD v2.0.

### D-002 — Owner authorization of PRD v2.1 Addendum (§18.1–§18.13)

- **Date:** December 18, 2026
- **Decision:** The owner authorized the rules collected in [`PRD_V2.1_ADDENDUM.md`](./PRD_V2.1_ADDENDUM.md), resolving PRD v2.0 §18.1–§18.12 and §18.13 across rating, matchmaking, scoring, events, tournament seeding/pools, double elimination, consolation, Swiss, tournament operations, scheduling/rest, snapshots/retention, recurring Open Play, and backup/legacy data.
- **Deterministic interpretations:** Addendum Part B (`R-1..R-10`, `M-1..M-6`, `S-1..S-4`, `E-1..E-4`, `P-1..P-6`, `DE-1`, `C-1`, `SW-1..SW-3`, `O-1..O-5`, `SC-1..SC-3`, `SN-1..SN-3`, `RC-1..RC-3`, `BK-1..BK-2`) records reproducible mathematical/state-transition details. They do not alter owner parameters, thresholds, weights, or sporting priorities.

### D-003 — Stage 1 scope and honest implementation status

- **Date:** December 18, 2026
- **Decision:** Stage 1 creates/updates only documentation (`docs/**`, root `AGENTS.md`, root `README.md`) and commits locally. Application source, tests, package files, schema, and production behavior are unchanged from baseline commit `904aeb5bc798ca8efdb82e7669acb8a286158bd0`.
- **Honesty requirement:** Documentation states the owner-approved rules and separately identifies current implementation gaps. It never claims that documenting a rule implements it. Stage 2 will implement and test the rules under a future instruction. No push or deployment is part of Stage 1.

### D-004 — Protected backup and public data safety

- **Date:** December 18, 2026
- **Decision:** A separate protected backup exists outside the application. It must never be accessed, searched for, inspected, modified, or deleted, and no documentation or tooling may assume/reveal its path. Application backup exports are read-only inputs, are git-ignored, and must never be committed. Fresh installs start empty; no legacy/demo records are auto-imported.

## 3. Rating decisions (§18.1)

### D-005 — Dinkr rating formula is owner-authorized and not DUPR

- **Date:** December 18, 2026
- **Decision:** The official club rating formula is **Dinkr's owner-authorized Elo-style formula** (version label `dinkr-rating-v1`). It is not DUPR or another proprietary rating algorithm, and no other formula/parameter may be substituted. It is documented fully in [`RATING_SYSTEM.md`](./RATING_SYSTEM.md).

### D-006 — Rating parameters, classification, and eligibility

- **Date:** December 18, 2026
- **Decision:** Fixed owner parameters are: initial rating `2.50`; minimum rating `2.00`; K-factor `0.060`; margin multiplier coefficient `0.500`; expected-outcome divisor `0.350`; maximum rating change per match `±0.150`; no upper rating cap. An administrator may assign a different initial rating no lower than `2.00`, recorded as an initial assessment/audit event, not a match. Classification depends only on eligible completed matches before the match: Provisional `0–8`, Developing `9–19`, Established `20+`.
- **Eligible categories:** Team Open Play and approved internal mini-tournament matches. **Ineligible:** external tournament, friendly, practice, exhibition, forfeit without actual play, cancelled, voided, scheduled, or in-progress matches. Only completed, valid, explicitly eligible matches affect ratings.

### D-007 — Rating formula, precision, rounding, and floor

- **Date:** December 18, 2026
- **Decision:** For doubles, team rating is the mean of partners' current ratings; singles uses individual ratings. `Expected_A = 1 / (1 + 10 ^ ((Rating_B - Rating_A) / 0.350))`, `Expected_B = 1 - Expected_A`. Actual is win `1`, loss `0`, draw `0.5` only if a format explicitly permits draws (approved presets cannot draw). `Margin_Ratio = ABS(PF - PA) / (PF + PA)`, `Margin_Multiplier = 1 + (0.500 × Margin_Ratio / 0.350)`, reject total points `PF + PA = 0`. `Player_K = 0.060 × multiplier` with multipliers Provisional `1.50`, Developing `1.00`, Established `0.75`; `Effective_K` is the arithmetic mean of all participants' `Player_K` (four for doubles, two for singles). `Raw_Delta = Effective_K × (Actual - Expected) × Margin_Multiplier`; clamp to `[-0.150, +0.150]`; round the clamped delta half-away-from-zero to two decimals; add to the previous rating and apply `MAX(2.00, result)`. Both teammates receive the same team delta before the per-player floor. Computation uses high precision without intermediate rounding; persisted ratings and ledger changes use two decimals. Stored change is `New_Rating - Previous_Rating`, so the floor can reduce a negative stored change.
- **Ledger integrity:** Every ledger entry records player, match, previous/change/new rating, category, calculation parameters, calculation version, source result version, timestamp, and supersession/audit details. Duplicate application is prevented. Prior ledger entries are never deleted or silently edited. Corrections preserve the prior result, create a new result version, mark affected old ledger rows superseded, replay eligible affected matches deterministically in chronological `completedAt` then stable match-ID order (corrections do not move a match's chronological position), append replacement rows, update projections, and audit administrator/reason. Voids/cancellations reverse through supersession/replay, never deletion. All worked examples are in [`RATING_SYSTEM.md`](./RATING_SYSTEM.md).

## 4. Matchmaking and Open Play decisions (§18.2)

### D-008 — Owner-weighted matchmaking and deterministic interpretation

- **Date:** December 18, 2026
- **Decision:** Eligible players are present, active/available, not playing, not sitting out, not departed/removed/disqualified, and free of conflicting matches; late players become eligible after host confirmation. Weights total 100%: fewer completed matches 30%, longer waiting time 30%, balanced team ratings 25%, avoid repeated partners 10%, avoid repeated opponents 5%. Each factor is normalized 0–100 across valid candidates before combining: `Score = 0.30×Games + 0.30×Waiting + 0.25×Balance + 0.10×Partners + 0.05×Opponents`. Highest valid proposal is preferred; exact top-score ties are presented to the host with no invented sporting tiebreak. Defaults are target 3 completed matches per player per session and soft maximum 4; players at soft max are deprioritized while eligible players below remain, with host override. Waiting starts when eligible/available, resets when assigned to a new match, and does not accrue while playing/sitting out/departed/removed; after match completion, availability restarts waiting at completion. Waiting uses local-time-injected calculations in implementation.
- **Rest and host control:** Default rest is at least one complete match between appearances, avoiding consecutive games while other eligible players wait; consecutive play is permitted with host control when the pool is insufficient. Avoid repeated partners/opponents where practical. Host can accept/reject proposals, replace players, change partners/opponents/courts, regenerate, and lock matches; the algorithm never overrides locked matches, completed results, or in-progress scoring. Full detail: [`MATCHMAKING.md`](./MATCHMAKING.md) and [`OPEN_PLAY.md`](./OPEN_PLAY.md).

## 5. Match scoring decisions (§18.3)

### D-009 — Traditional side-out only and approved presets

- **Date:** December 18, 2026
- **Decision:** Dinkr supports traditional side-out scoring only. Rally scoring is disabled/unsupported, not selectable, and never used as a label. Owner defaults: target 11, win-by-two, best-of-3; short tournament game 15; long tournament format best-of-5 (games to 11). Approved alternatives: one game to 11, one game to 15, one game to 21, best-of-3, best-of-5, all win-by-two. No arbitrary unlisted target/best-of combination is accepted without explicit owner approval. `winByTwo` is always true and presets cannot end in a draw. Match scoring configuration is snapshotted per match and never changed retroactively.
- **Lifecycle and results:** Preserve serving order, side-out transitions, doubles court-position swap, initial-service exception, and undo state exactly as implemented in the pure engine and documented in [`MATCH_SCORING.md`](./MATCH_SCORING.md). Match states are scheduled, in-progress (pausable/resumable), completed, and void; corrections append a new result version preserving prior versions. Forfeits/walkovers are separate administrative results (one game `11–0`; best-of-3 two `11–0` games; best-of-5 three `11–0` games), used only for progression/standings and never as played matches, statistics, eligible-match counts, or rating applications.

## 6. Event decisions (§18.4)

### D-010 — Capacity, waitlist promotion offers, guests, and attendance

- **Date:** December 18, 2026
- **Decision:** Every event has capacity (including explicit unlimited/null), confirmed registrations, waitlisted registrations, registration open/close times, and status. Only confirmed registrations consume capacity. Registration within the window is confirmed if capacity is available; otherwise waitlisted with a monotonic sequential position that is not reused. On confirmed cancellation and on capacity increase, the earliest eligible waitlisted registration (lowest position) is offered a reserved place atomically with a 2-hour acceptance window; pending offers do not count as confirmed until accepted. Decline, expiry, or ineligibility releases the place and offers the next eligible waitlisted registration. If less than two hours remain before event start, the host may confirm the earliest eligible waitlisted registration directly. Capacity cannot drop below confirmed count.
- **Guests and attendance:** Guests can register without permanent accounts. A guest record stores display name, optional contact, guest designation, and derived event participation history; guests never automatically become players or receive ratings. Registration is separate from attendance. No-shows receive no attendance/participation credit. Full detail: [`EVENTS.md`](./EVENTS.md).

## 7. Tournament decisions (§18.5–§18.11)

### D-011 — Seeding, pools, and the twelve-team example

- **Date:** December 18, 2026
- **Decision:** Seeding priority is host manual seed, then current eligible official rating descending (doubles team average), then greater eligible completed-match count descending, then deterministic random draw using a recorded seed/algorithm/order (`mulberry32-v1` in Addendum P-2). Doubles uses team average rating. Deterministic pool sizing for `N` entrants: `N=0` no pools; `N=1..4` one pool; `N=5` two pools of `3+2`; `N≥6` pool count `k = floor(N/3)`, base `floor(N/k)`, first `r = N mod k` pools receive `base+1`, rest `base` (sizes differ by at most one; sizes 3/4 for `N≥6`). Snake-distribute seeds across pools in alternating direction, skipping full pools.
- **Twelve-team scope:** The twelve-team structure — four pools of three, round robin per pool, top two per pool advancing to an eight-entrant championship, remaining four eligible for optional consolation — is a supported example/preset, **not a universal requirement or default** for other entrant counts. Where no qualification rule is configured, the UI requires explicit host configuration; never infer a universal advancing count. Pool standings: wins → head-to-head only when exactly two are tied → point differential → points scored; remaining ties are flagged for host resolution and never auto-broken by name/ID/seed/rating.
- **Brackets and byes:** Single-elimination bracket size is the next power of two; byes go to highest seeds and are explicit, never played matches or rating events. Canonical seed-slot order, bye distribution, and avoiding unnecessary first-round rematches are defined in Addendum P-6 and [`TOURNAMENTS.md`](./TOURNAMENTS.md).

### D-012 — Double elimination, consolation, and Swiss

- **Date:** December 18, 2026
- **Decision:** Double elimination eliminates a participant after two losses. The winners-bracket champion reaches the Grand Final with 0 losses; the losers-bracket champion reaches it with 1 loss. If the winners-bracket champion wins, they are champion. If the losers-bracket champion wins, both have one loss and a mandatory separate Grand Final Reset is played with the same tournament scoring snapshot; the reset winner is champion. Consolation is optional, configured before start with eligible championship-eliminated entrants and entry stage; it is a single-elimination path where one loss eliminates and the final determines the consolation champion. The 12-team example's four non-advancing entrants may enter but are not automatic.
- **Swiss:** Default rounds: `N≤1 → 0`, `N=2 → 1`, `N≥3 → max(3, ceil(log2(N)))` (minimum 3 when participant count allows; e.g., `N=3 → 3`). Host may configure a different positive round count before start. Points: win `1`, draw `0.5` only if a format explicitly permits draws, loss `0`, bye `1`. Pair after each round by similar standings while avoiding repeat opponents; give an eligible bye to the lowest-ranked participant without a previous bye, avoiding multiple byes unless unavoidable. Tiebreaks: tournament points → head-to-head only if exactly two tied and they played → opponents' cumulative tournament points → point differential → total points scored → original seed. Highest final standing is champion unless a separate championship match was explicitly configured before start. Full deterministic procedures: Addendum B.6 and [`TOURNAMENTS.md`](./TOURNAMENTS.md).

### D-013 — Tournament operations, scheduling/rest, and snapshots

- **Date:** December 18, 2026
- **Decision (operations):** Late-arrival grace defaults to 10 minutes, extendable/waivable by host. Forfeits use fixed administrative scores (`11–0` per game by format) and never affect ratings. Withdrawal before play removes the participant and rebuilds only if no dependent results exist; after play begins, preserve completed matches, mark withdrawn, and resolve remaining matches via administrative forfeits/walkovers. Replacement before first match is allowed; after play begins it requires host approval, preserves original history/results, records replacement and reason, and never rewrites completed matches. Walk-ins only when format/state permit without rewriting completed/progression results. Disqualification records participant, reason, time, responsible admin, affected matches, and resulting progression, never silently rewriting completed results. Corrections preserve the prior result, append a new version, recalculate standings, identify dependent matches, flag for host review, and never delete audit history.
- **Decision (scheduling/rest):** No simultaneous participation by a player or simultaneous use of a court; courts must be tournament-assigned. Default rest requires both at least one complete match between appearances and at least 15 minutes between match completion and next scheduled start; the stricter requirement applies. Host may override rest constraints in emergencies with recorded reason and audit (never simultaneous-play hard constraints). Scheduling priority: championship/progression-critical → longest-waiting participants → matches unlocking the next bracket stage → other eligible. Manual host scheduling is always available.
- **Decision (snapshots):** Create snapshots before bracket regeneration, format change, reseeding, pool rebuild, participant removal/replacement, progression-affecting result correction, and restoration. Snapshot contents include configuration, participants/teams, seeds, pools, matches, results, standings, court assignments, scheduling, timestamp, reason, and schema version. Retention defaults keep the union of: latest 50 snapshots per tournament, all snapshots at least 180 days old, all pinned snapshots, latest 10 snapshots, and the only known-good recovery snapshot; never auto-delete a protected snapshot, and manual deletion requires confirmation/audit. Restore validates the snapshot → previews → creates a current-state recovery snapshot → restores atomically → verifies consistency; any failure leaves current state untouched. Full rules: [`TOURNAMENTS.md`](./TOURNAMENTS.md) and [`PRD_V2.1_ADDENDUM.md`](./PRD_V2.1_ADDENDUM.md) B.5–B.9.

## 8. Recurring Open Play, backup, and legacy decisions (§18.12–§18.13)

### D-014 — Recurring Open Play occurrences and scopes

- **Date:** December 18, 2026
- **Decision:** Supported recurrences are daily, weekly, selected weekdays, every two weeks, and monthly. A series stores name, start time, duration, venue, courts, default match format, default attendance settings, and optional participant limit. Generate occurrences idempotently within the rolling next 8 weeks (56 local calendar days) using local device dates/times; monthly on a missing day-of-month clamps to the month's last day. Each occurrence is an independent session with its own attendance, matches, scores, results, statistics, and eligible rating effects. Edits support this occurrence only / this and future / entire series with historical/in-progress protection. Cancelling one occurrence does not cancel the series and creates no matches or rating changes; the cancelled occurrence is retained as an exception so regeneration does not recreate it. Full detail: [`OPEN_PLAY.md`](./OPEN_PLAY.md) and Addendum B.10.

### D-015 — Backup, restore, migrations, and legacy data

- **Date:** December 18, 2026
- **Decision:** Fresh installations start with an empty club database (default configuration/divisions only). Validate every backup before restore; invalid backups never partially overwrite current data. Restore is atomic with verification and exact rollback on failure. Existing backup files/copies remain untouched unless the host explicitly selects one for migration/import. Schema migrations are versioned, run on validated copies, validate before and after, persist atomically with read-back verification, and roll back safely on failure. Preserve offline-first behavior. Legacy format-1 backups/legacy demo data are not auto-imported or converted; the current app rejects format-1 backups unchanged. Full detail: [`BACKUP_AND_RECOVERY.md`](./BACKUP_AND_RECOVERY.md) and Addendum B.11.

## 9. Attribution and documentation decisions

### D-016 — Attribution of new defaults and Team Katungod references

- **Date:** December 18, 2026
- **Decision:** All new defaults, formulas, weights, thresholds, and rules recorded in the addendum are **owner-authorized Dinkr decisions**. They must never be attributed as historical Team Katungod decisions. References to Team Katungod appear only where already confirmed in existing records/history and must not be expanded or invented. The rating system is Dinkr's owner-authorized Elo-style formula, not DUPR.

### D-017 — Documentation set, hierarchy, and change control

- **Date:** December 18, 2026
- **Decision:** Permanent reference documents include [`PRD.md`](./PRD.md), [`PRD_V2.1_ADDENDUM.md`](./PRD_V2.1_ADDENDUM.md), [`DINKR_RULES.md`](./DINKR_RULES.md), [`RATING_SYSTEM.md`](./RATING_SYSTEM.md), [`MATCHMAKING.md`](./MATCHMAKING.md), [`MATCH_SCORING.md`](./MATCH_SCORING.md), [`EVENTS.md`](./EVENTS.md), [`TOURNAMENTS.md`](./TOURNAMENTS.md), [`OPEN_PLAY.md`](./OPEN_PLAY.md), [`ARCHITECTURE.md`](./ARCHITECTURE.md), [`DATA_MODEL.md`](./DATA_MODEL.md), [`BACKUP_AND_RECOVERY.md`](./BACKUP_AND_RECOVERY.md), this Decision Log, and [`DEVELOPMENT_GUIDE.md`](./DEVELOPMENT_GUIDE.md), together with root [`AGENTS.md`](../AGENTS.md) and [`README.md`](../README.md).
- **Change rule:** Future approved rule/behavior changes must update the addendum/decision log and all affected documents and tests together. Do not remove requirements or silently alter formulas/parameters. Any conflict between code and documented rules is recorded as an implementation gap to fix, not as permission to change the rule.

## 10. Known policy boundaries and implementation gaps after Stage 1

These are not unresolved rule contradictions; they are deliberate boundaries or implementation work:

- **No universal pool-advancement count:** beyond the supported 12-team top-two preset, the host must configure qualification explicitly. No automatic advancement is inferred.
- **No universal Swiss championship match:** the highest final standing is champion unless a separate championship match was explicitly configured before start.
- **No draws by default:** all approved scoring presets use win-by-two and cannot draw; draw outcomes/points apply only if an explicitly configured format permits draws.
- **No arbitrary scoring presets:** unlisted target/best-of combinations require explicit owner approval.
- **Stage 2 implementation status:** schema v3 with a tested v2→v3 migration, `dinkr-rating-v1` calculation/replay, approved scoring presets, event waitlists/offers/guests, recurring Open Play series, weighted matchmaking and pure tournament format helpers are implemented and unit-tested. Full tournament format commands/UI, operations, snapshot restore/retention, and parts of the host UI/E2E coverage remain incomplete; see [ARCHITECTURE.md](./ARCHITECTURE.md), [DATA_MODEL.md](./DATA_MODEL.md) and the topical documents. Documentation must not be read as proof of a completed feature.
- **Protected backup:** never access, search for, inspect, or modify it; existing external backups remain untouched. This remains a standing owner constraint beyond Stage 1.

## 11. Stage 2 implementation interpretations

### D-018 - Bracket node materialization and double-elimination wiring

- **Date:** December 18, 2026
- **Decision:** These are deterministic implementation interpretations of owner rules, not new sporting rules. (1) Bracket nodes are stored as `TournamentMatchReference` records; `matchId` may be null only while the node is pending on winner-of/loser-of sources or is an explicit bye (`byeEntryId`). A real `Match` is materialized only when both slots resolve, so no reference points at a nonexistent match. (2) Byes are explicit nodes with an empty slot and never create played matches, wins or rating events. (3) Losers-bracket drop-in rounds pair previous losers-bracket winners against winners-bracket losers in reverse order (the standard cross that avoids immediate rematches); consolidation rounds pair adjacent winners. (4) The Grand Final Reset node is created only when the losers-bracket finalist wins the first Grand Final, per Addendum DE-1. (5) Corrections and voids flag already-linked downstream matches for host review instead of silently rewriting or rebuilding them (O-5). Full bracket/Swiss/consolation commands are covered by `tests/unit/tournamentBracket.test.ts`; the host UI and remaining operations/scheduling/snapshot work are tracked in `docs/PRD_PHASE_TRACKER.md` and `docs/STAGE2_HANDOFF.md`.

### D-019 - Pool qualification, championship stage, and SC-3 ordering

- **Date:** December 18, 2026
- **Decision:** Deterministic implementation interpretations of P-4/P-5 and SC-3, not new sporting rules. (1) Pool qualification requires every pool fixture to be completed or void, at least one completed match per pool, and an explicitly configured advancing count; no advancement is ever inferred. Any tied entry at or inside the final advancing place blocks qualification until the host records an explicit tie resolution (entry IDs, reason, actor, timestamp). (2) The championship stage is generated only from persisted `qualifiedEntryIds`; single elimination reuses the canonical bracket blueprint under the `championship` stage so normal progression materializes rounds, while round robin creates every fixture. (3) SC-3's four priority tiers are applied as strict sort keys in their documented order - championship-critical, longest current wait, stage-unlock, then stage/round/position and stable match ID for presentation only - because the rule defines no threshold that would make tiers 2-4 exclusive buckets. Suggestions are read-only; the host still schedules manually. Covered by `tests/unit/tournamentQualification.test.ts` and `tests/unit/tournamentSchedulingPriority.test.ts`.

### D-020 - Rating parameter changes, replay scope, and remaining limitation

- **Date:** December 19, 2026
- **Decision:** Host-editable rating parameters are prospective club configuration (PRD §9.2, §12): a change applies to matches created afterwards, and every match keeps the parameter snapshot recorded when it was rated. Existing match records and ledger rows are never rewritten.
- **Implemented replay:** Deterministic chronological replay already exists for result corrections and voids (R-7/R-8/R-9). Prior ledger rows are marked superseded with a replacement link (never deleted), and eligible matches are recomputed in original completion order from initial-assessment baselines using each match's recorded parameter snapshot. Duplicate, retry and restore replay is idempotent.
- **Missing:** The separate, host-initiated replay that applies *edited* parameters to historical matches. R-8 and `RATING_SYSTEM.md` permit it only when it is explicit, previewed, snapshot-protected, audited, and implemented through supersession while preserving prior ledger rows and match snapshots. The current build has no club-wide snapshot/rollback anchor, no preview of affected matches and projected deltas, and no administrator/reason audit workflow for such an operation, so it is not offered. **P4-13 therefore remains PARTIAL.**
- **Safeguards required before implementation:** (1) a verified club-wide snapshot or export anchor with read-back verification; (2) a preview listing every affected match and projected before/after rating change; (3) explicit host confirmation with administrator and reason; (4) supersession of prior rows plus append-only replacement rows carrying the new parameter values and formula version; (5) every match parameter snapshot and prior ledger row preserved unchanged; (6) deterministic, idempotent replay tests including rollback on failure.
- **Never:** modify historical rating records in place, delete superseded rows, rewrite match parameter snapshots, or change the approved formula.
