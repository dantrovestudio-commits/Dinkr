# Dinkr Development Guide

**Applies to:** all future contributors and AI coding assistants working on Dinkr  
**Authority:** owner-approved [PRD v2.0](./PRD.md) and [PRD v2.1 Addendum](./PRD_V2.1_ADDENDUM.md), then [Decision Log](./DECISION_LOG.md), then this guide and other architecture docs, then code/tests  
**Baseline:** commit `904aeb5bc798ca8efdb82e7669acb8a286158bd0`; Stage 1 documented the rules and Stage 2 implementation is in progress.

## 1. Read-first workflow

Before editing anything:

1. Read root [`AGENTS.md`](../AGENTS.md).
2. Read the relevant rules in [`DINKR_RULES.md`](./DINKR_RULES.md) and the detailed authoritative documents for your task:
   - Ratings: [`RATING_SYSTEM.md`](./RATING_SYSTEM.md), Addendum §18.1 and B.1
   - Matchmaking/Open Play: [`MATCHMAKING.md`](./MATCHMAKING.md), [`OPEN_PLAY.md`](./OPEN_PLAY.md), Addendum §18.2/§18.12 and B.2/B.10
   - Scoring: [`MATCH_SCORING.md`](./MATCH_SCORING.md), Addendum §18.3 and B.3
   - Events: [`EVENTS.md`](./EVENTS.md), Addendum §18.4 and B.4
   - Tournaments: [`TOURNAMENTS.md`](./TOURNAMENTS.md), Addendum §18.5–§18.11 and B.5–B.9
   - Storage/backup/migrations: [`DATA_MODEL.md`](./DATA_MODEL.md), [`BACKUP_AND_RECOVERY.md`](./BACKUP_AND_RECOVERY.md), Addendum §18.13 and B.11
3. Inspect the existing implementation, tests, and current behavior before changing code.
4. Confirm the requested change is owner-approved. Never invent a rule, parameter, coefficient, threshold, tiebreak, eligibility category, or default. If approval is missing, stop and ask/record the gap; do not fill it silently.
5. Note the current implementation gap rather than redefining the specification to match incomplete code.

## 2. Non-negotiable constraints

- **Root `PRD.md` is immutable:** never modify root PRD v2.0 or its exact copy `docs/PRD.md` (SHA-256 `067E045FFEDD97ADBC4942101D74641E1514E08A8DE393D75F9D7ACAA5A75B48`). Changes go in the addendum and Decision Log.
- **Protected backup:** never access, search for, inspect, modify, or delete the separate protected backup; never assume/reveal its path. Application backup exports are read-only inputs, are git-ignored, and must never be committed.
- **No silent product invention:** no cloud sync, accounts/login, backend, multi-device simultaneous operation, payments/subscriptions, external API dependency for core operation, or player self-service portal. Preserve local-first/offline-first operation.
- **Preserve Dinkr identity:** keep the existing warm paper/ink/lime/coral/amber/sky palette, Space Grotesk/Inter/JetBrains Mono typography, cards/shadows/spacing, animations/motion character, responsive layouts, scoring interface feel, PWA manifest/update behavior, and `base: '/Dinkr/'` GitHub Pages hash-routing setup. Do not introduce a competing design system or copy another product's UI.
- **Traditional side-out scoring only:** never add, select, label, or imply rally scoring.
- **Never delete history:** result versions, rating ledger rows, audit events, snapshot history, and past records are preserved; corrections append/supersede through documented workflows. Never silently migrate/delete/import legacy or demo data.
- **Do not push or deploy** unless explicitly instructed by the owner after completion and verification.
- **No fake completeness:** until a rule is implemented and tested, use honest unavailable/configuration-required states. Once Stage 2 implements a resolved rule, replace unresolved-gate messaging honestly with the working behavior; never leave dead controls.

## 3. Architecture and code patterns

Follow [`ARCHITECTURE.md`](./ARCHITECTURE.md) and [`DATA_MODEL.md`](./DATA_MODEL.md):

- **Pure domain layer first:** domain types, validation, commands, projections, generators, and calculation modules must be deterministic and independent of React, browser storage, timers, and DOM. Inject time/IDs where determinism/tests need control. Randomness uses persisted seeds and documented algorithms (e.g., `mulberry32-v1`).
- **Commands as transactions:** UI invokes commands via the command runner. A command validates input and current state, computes a complete next `ClubDatabase` copy, validates cross-record invariants, and returns a `CommandResult`; only after storage persistence succeeds is state published. UI components never mutate canonical collections or recompute sporting rules independently.
- **Single source of truth:** store canonical facts once (matches, result versions, attendance rows, rating ledger, references, snapshots) and derive stats/standings/classifications/queues/projections. Derived caches must be rebuildable and validated.
- **Stable opaque IDs and local time:** UUID/collision-safe IDs; names are display labels/snapshots only, never identity or bracket references. Persist unambiguous ISO-8601 timestamps; store local date/time as local values where required (especially recurrence/event scheduling) and preserve local display meaning.
- **Storage boundary:** current adapter uses single LocalStorage key `dinkr.club.v2` with `expectedRaw` concurrency checks, read-back verification, rescue copies, safety copies, and exact rollback. Do not change storage engine or key semantics without an approved migration/rollback plan and updated documentation.
- **UI structure:** add components within existing module folders, reuse shared dialogs/forms/buttons/cards/list styles, and keep all user-visible state honest (loading, saving, validation, offline, error, empty, success). Respect responsive widths (320/360/390/768/1024/desktop), no horizontal overflow, dialog scroll/focus/Escape/body lock, keyboard/touch access, and `prefers-reduced-motion`.
- **PWA/offline safety:** service worker updates use prompt coordination; never discard in-progress scoring/unsaved state. Verify offline reload/navigation/resume behavior after changes that touch caching, routing, storage, or app lifecycle.

## 4. Stage 2 implementation guidance

Implement under a future owner instruction. A sensible dependency-aware sequence:

1. **Schema and migration foundation:** define target schema (e.g., schema 3) per [`DATA_MODEL.md`](./DATA_MODEL.md), implement tested pure migration from schema 2, stricter versioned readers/backup validation, and rollback. Do not silently fabricate historical scoring configs or import legacy data.
2. **Scoring defaults/presets and result kinds:** resolve Settings defaults to owner presets, restrict accepted `(targetScore, winByTwo, bestOf)` to approved configurations, add distinct administrative forfeit/walkover result kinds and UI, and keep side-out engine/live snapshots as ground truth.
3. **Ratings:** implement `dinkr-rating-v1` using documented precision/clamp/half-away-from-zero/floor rules, eligibility derivation, classification before-match counts, parameter snapshots, ledger fields, idempotent application, supersession/replay, projections, and all worked examples as golden tests.
4. **Matchmaking and Open Play:** extend eligibility/capacity with time-injected waiting lifecycle, candidate enumeration and normalized factor scoring, exact-tie host selection, soft-max/rest gating, locks, host overrides/audit, and regeneration previews. Add recurring series/occurrence generation, edit scopes, cancellation exceptions, and occurrence isolation.
5. **Events:** add registration windows, confirmed-only capacity, monotonic waitlist positions, atomic 2-hour promotion offers/expiry/direct confirmation near event start, guest records, and separate attendance/participation history.
6. **Tournaments:** implement deterministic seeding/draw, pool sizing/snake placement, all formats (Round Robin, Single/Double Elimination, Consolation, Swiss), explicit byes, source references, progression/tie handling, operations (grace/forfeits/withdrawals/replacements/walk-ins/disqualification/corrections), scheduling/rest constraints and priority with audited emergency overrides, and snapshots/retention/atomic restore.
7. **UI/PWA/accessibility integration:** wire each implemented rule into honest UI states, validate responsive/accessibility/reduced-motion behavior, and remove stale unresolved-gate text only as corresponding behavior ships.
8. **Final verification:** run all quality gates, backup/corruption/migration tests, golden fixtures, responsive/offline/PWA E2E, and update documentation to reflect actual implemented behavior.

Do not attempt to implement everything in one opaque change; keep rule modules pure, audited, and covered by tests. If an owner rule and existing data shape conflict, add an explicit validated migration/interpretation; never silently discard data.

## 5. Testing and quality gates

Use the repository scripts from `package.json`:

```bash
npm run lint          # oxlint
npx tsc -b            # TypeScript project references
npm run build         # tsc -b && vite build
npm test              # Vitest unit tests (tests/unit)
npm run test:e2e      # production build + Playwright E2E (tests/e2e)
```

Development server: `npm run dev`; preview production build: `npm run preview`. Playwright defaults to installed Chrome on Windows in `playwright.config.ts`; set `PLAYWRIGHT_CHANNEL` if needed.

Testing requirements:

- Add or update automated tests for every behavior/rule change; never weaken or delete existing safety tests to make new work pass.
- Pure unit tests for formulas, rounding edge cases, tie rules, eligibility, state transitions, deterministic generators, validators, migrations, command atomicity, replay, retention, and calendar recurrence.
- Golden fixtures for rating (including every worked example in `RATING_SYSTEM.md`), matchmaking weights/ties/gating, scoring presets/forfeits, event capacity/promotion windows, tournament formations/operations/snapshots, and recurring occurrences. Inject time/IDs for determinism.
- E2E/UI checks for workflows, empty first launch, validation/error states, backup/restore safety, known-save failures/rollback, responsive widths (320/360/390/768/1024/desktop), keyboard/focus/dialogs, reduced motion, offline reload/navigation/resume, and PWA update deferral.
- Performance sanity with long histories/large snapshots; keep local storage validation/serialization responsive and honest on quota errors.
- Documentation-only changes require no code/test changes; do not alter runtime merely to satisfy docs.

## 6. Storage, backup, and migration safety

Follow [`BACKUP_AND_RECOVERY.md`](./BACKUP_AND_RECOVERY.md):

- Validate record shapes and cross-record invariants before every save, backup, restore, snapshot restore, migration, and load handoff.
- Empty first install creates default configuration/divisions only; zero demo players/matches/events/ratings/activity.
- Corrupted/unreadable/schema-newer stored data is never overwritten silently with empty data; preserve verified rescue copy, leave original intact, show recovery UI.
- Restores and migrations are staged transactions: validate source → preview (where user-facing) → verified safety/recovery copy of current raw state → atomic replace → read-back validate/verify → rollback exact prior raw on failure. Report actual state honestly (`unchanged`, `replaced`, `rolled-back`, `uncertain`) if failure occurs.
- Tournament snapshot restore affects only tournament-owned records and creates a recovery snapshot; full club backup restore affects the whole club database. Both validate/preview/atomically rollback.
- Legacy format-1 backups remain read-only inputs and are rejected unchanged by default; any explicit migration feature requires explicit host selection, preview, versioned validation, and rollback; unselected backups stay untouched.
- Backups/exports may contain personal data; keep them out of git and never commit `dinkr-backup*.json`/`dinkr-manual-backup*.json`.

## 7. Documentation synchronization and review checklist

When behavior or approved rules change, update documentation in the same change:

- New owner decisions: add to `PRD_V2.1_ADDENDUM.md` (only if owner supplies) and append a dated entry to `DECISION_LOG.md`; never alter past decisions silently.
- Update affected topical docs (`RATING_SYSTEM.md`, `MATCHMAKING.md`, `MATCH_SCORING.md`, `EVENTS.md`, `TOURNAMENTS.md`, `OPEN_PLAY.md`), `DINKR_RULES.md`, `ARCHITECTURE.md`, `DATA_MODEL.md`, `BACKUP_AND_RECOVERY.md`, and `README.md` when current-vs-implemented status changes.
- Update root `AGENTS.md` if workflow/instructions change. Never modify root `PRD.md` or `docs/PRD.md`.
- Ensure formulas, parameters, thresholds, and examples remain consistent across all copies; the addendum/topical rule wins over summaries if text drifts, then fix the drift.

Before declaring work complete:

- [ ] Relevant authoritative rules read; implementation inspected; no invented rule/parameter/tiebreak.
- [ ] Changed behavior matches the documented owner rules and architecture invariants.
- [ ] Unit + E2E tests added/updated and all gate commands pass (or failures reported honestly).
- [ ] Offline/PWA/storage safety, responsive/a11y/reduced-motion preserved.
- [ ] Docs/gap statements updated to reflect implementation truthfully; no stale "not implemented/not approved" claims.
- [ ] Root `PRD.md` hash unchanged; protected backup untouched; no backup files staged; no unintended files modified.
- [ ] Commit contains a coherent, scoped change with no push/deployment unless explicitly instructed.
