# Dinkr PRD Phase Tracker

**Source:** [`PRD.md`](./PRD.md) §19 (Implementation phases and phase gates) and the owner-authorized [`PRD_V2.1_ADDENDUM.md`](./PRD_V2.1_ADDENDUM.md).  
**Updated:** 2026-12-19  
**Rule:** the phase names below are copied from the PRD; status is honest about current-vs-required gaps and never claims a shell is a finished feature.

Legend: **Done** = required behavior implemented and tested · **In progress** = part implemented · **Blocked** = needs an owner rule (none remain after the addendum) · **Not started** = no implementation yet.

| Phase | PRD name | Status | Evidence / remaining gap |
|---|---|---|---|
| 0 | Specification and architecture gate | **Done** | PRD v2.0 baseline preserved; §18.1–§18.13 resolved by the owner addendum; architecture, data model, backup and development guides synchronized. |
| 1 | Foundation | **Done** | Dinkr shell/design/PWA preserved; domain types, IDs, validation and storage adapter; schema v3 with pure v2→v3 migration; empty first launch; backup/restore with safety copy and rollback; hash routing. |
| 2 | Players and Dashboard | **Done** | Player CRUD/status/divisions, optional avatar URL, contact fields, initial rating audit, derived classification and statistics, host dashboard derived only from canonical records with the PRD quick actions. |
| 3 | Match and Open Play foundation | **Done** | Match lifecycle, traditional side-out scoring, attendance, independent live snapshots, court board, manual assignment, owner-weighted automatic matchmaking, recurring Open Play series. |
| 4 | Ratings | **Done** | `dinkr-rating-v1` engine, append-only ledger, idempotency, supersession/replay, classifications, correction/reversal/replay and audit display; host-editable parameters with prospective-only scope (per-match snapshots remain authoritative). |
| 5 | Events | **Done** | Event CRUD, registration/attendance, capacity/waitlist/two-hour offers, guests, separate attendance, history and optional tournament linkage. |
| 6 | Tournaments | **Done** | Draft CRUD, entries/seeds, Round Robin, Pool Play, single elimination, double elimination with mandatory Grand Final Reset, consolation path, Swiss rounds, seeding/draw, standings/tiebreaks, result versions, regeneration snapshots, snapshot pinning/retention/atomic restore, rest-aware scheduling with audited override, entry exit resolution with administrative forfeits, host panels for pools/brackets/Swiss/snapshots, pool qualification with explicit tie resolution, championship-stage generation from qualified pools, entry operations UI (check-in/late/no-show/withdraw/disqualify/replace/walk-in), roster locking, SC-3 ordered scheduling suggestions, and a read-only bracket map. Verified by unit tests and E2E host-flow coverage. |
| 7 | Quality assurance and release | **In progress** | Unit/integration suite (38 files, 498 tests) green. Playwright suite is 91 tests: the last full run had 90 passed with one flaky Escape-dialog case in `backup.spec.ts` that passes 2/2 in isolation; earlier full runs were green. Remaining: GitHub Pages production verification (requires owner deployment authorization). |

## §18 release-gate mapping

All thirteen §18 gates are owner-resolved in the addendum. A resolved gate is not the same as a finished implementation: each affected feature is tracked by phase above and by the honest gap list in [`ARCHITECTURE.md`](./ARCHITECTURE.md) and [`STAGE2_HANDOFF.md`](./STAGE2_HANDOFF.md).

| Addendum gate | Topic | Implementation status |
|---|---|---|
| §18.1 / B.1 | Rating formula | Implemented (`dinkr-rating-v1`). |
| §18.2 / B.2 | Matchmaking | Implemented (owner-weighted generator). |
| §18.3 / B.3 | Scoring defaults | Implemented (approved presets). |
| §18.4 / B.4 | Event capacity | Implemented (waitlist, two-hour offers, guests). |
| §18.5 / B.5 | Seeding and pools | Implemented (deterministic draw, snake pools, bracket slots/byes). |
| §18.6 / B.5 | Double-elimination final | Implemented (mandatory conditional Grand Final Reset). |
| §18.7 / B.5 | Consolation | Implemented (host-selected eligible entries, single elimination). |
| §18.8 / B.6 | Swiss | Implemented (round defaults, pairing, byes, tiebreaks). |
| §18.9 / B.7 | Tournament operations | Implemented (entry status/exit resolution, administrative forfeits, prospective replacement, walk-in into draft or explicit vacant slots, host operations UI). |
| §18.10 / B.8 | Scheduling and rest | Implemented (court/queue assignment, hard simultaneous constraints, both rest rules, audited override, deterministic SC-3 ordered suggestions; suggestions are not auto-applied). |
| §18.11 / B.9 | Snapshot retention | Implemented (payload, pin/retention guards, atomic restore, preview and protected deletion UI). |
| §18.12 / B.10 | Recurring sessions | Implemented (rolling 8-week generation, exceptions, scoped edits). |
| §18.13 / B.11 | Legacy backup conversion | Resolved (new database starts empty; legacy import separated). |

## Final compliance audit (2026-12-19)

Every requirement in the seven official phases was re-audited against code and tests (96 requirements): **92 PASS, 2 PARTIAL, 1 FAIL/UNVERIFIED, 1 NOT APPLICABLE**.

- **PARTIAL:** tournament convenience defaults in Settings (no approved default values exist; formats and rules are configured explicitly per tournament) and historical replay under edited rating parameters (protected preview/snapshot/audit workflow not implemented; correction replay under per-match snapshots is implemented - see `DECISION_LOG.md` D-020).
- **FAIL/UNVERIFIED:** GitHub Pages production verification, blocked on owner-authorized deployment.
- **NOT APPLICABLE:** E2E for every tournament format (the PRD requires automated tests, which exist per format; host flows have E2E coverage).

Details: parameter editing (PRD §12), avatar support (PRD §4.1) and roster locking (PRD §10.13) were added during this audit. Verification at audit time: TypeScript, lint, production build and 498 unit tests pass; the 91-test Playwright suite had one flaky backup-dialog case in its last full run that passes in isolation. The application is not described as fully production-verified.
