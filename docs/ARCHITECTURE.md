# Dinkr Architecture and Implementation Guide

**Baseline at documentation:** commit `904aeb5bc798ca8efdb82e7669acb8a286158bd0`; the Stage 2 implementation is complete in the working tree and verified locally. GitHub Pages production verification remains pending deployment authorization.  
**Authoritative rules:** [PRD v2.1 Addendum](./PRD_V2.1_ADDENDUM.md), [Dinkr Rules](./DINKR_RULES.md), [`DATA_MODEL.md`](./DATA_MODEL.md), [`DEVELOPMENT_GUIDE.md`](./DEVELOPMENT_GUIDE.md)

## 1. Architectural principles

- **Local-first, single-device:** all club data lives on the device; no backend/accounts/cloud sync/payments/external API dependency for core operation.
- **Separation of concerns:** pure domain types/validation/commands/projections/generators are independent of React, browser storage, timers, and DOM. React components orchestrate UI only. Storage is behind an adapter boundary.
- **Commands as transactions:** UI invokes explicit commands. A command validates input/current state, creates a complete next database copy, applies changes, recomputes/verifies dependent integrity, and returns a validated `CommandResult`. Only after persistence succeeds is state published.
- **Canonical facts once, projections derive:** player counts/classification, standings, session game counts, dashboard metrics, waiting/availability, bracket progression, etc. derive from canonical match/attendance/ledger records; caches are rebuildable and validated.
- **Determinism:** pure generators use stable IDs/order and persisted options/seeds; same state/options produce same result. Computations use explicit precision/rounding rules from the addendum.
- **Offline/PWA safety:** storage writes are verified/rolled back on failure; live match snapshots persist independently; app updates may not discard unsaved/in-progress state.
- **Preserve identity:** existing React/CSS design system, responsive layouts, motion, typography, icons, and PWA manifest/service-worker behavior remain Dinkr's.

## 2. Current technology stack and runtime

- **React 19** + TypeScript 7 + Vite 8 single-page app.
- **PWA:** `vite-plugin-pwa` with `registerType: "prompt"` (no silent auto reload), manifest name Dinkr, standalone, portrait, warm paper/theme colors, icons in `public/`, Workbox caching generated assets; `vite.config.ts` sets GitHub Pages base `/Dinkr/`.
- **Routing:** hand-rolled hash router (`src/hooks/useHashRoute.ts`) for GitHub Pages project-site reload/navigation without server rewrites. Routes: Dashboard, Players, Open Play, Ratings, Events, Tournaments, Settings, plus transitional `#/live` resume of valid legacy v1 live snapshots. Parameters use hash query (e.g. `#/players?player=<id>`). Unknown hash falls back to Dashboard.
- **Storage:** browser LocalStorage single document under the historical key `dinkr.club.v2` (`ClubDatabase`, **schema version 3**), with safety/rescue keys. Schema-2 documents and selected schema-2 format-2 backups are migrated in memory and persisted once with read-back verification. Interface boundary is `StorageLike`; legacy v1 keys are not read/written by club DB. Do not migrate to IndexedDB or another engine without instrumentation, approved migration/rollback plan, and updated docs.
- **PWA update flow:** `src/pwa/updateCoordinator.ts`, `usePwaUpdate`, `UpdatePrompt`/`UpdateBanner` ensure update activation is explicit and deferred when unsafe.
- **Testing:** Vitest unit tests (`tests/unit`), Playwright responsive/offline E2E (`tests/e2e`), oxlint, `tsc -b`.
- **Deployment:** static GitHub Pages workflow (`.github/workflows/deploy.yml`); no server. Do not deploy/push before the application is complete and final verification passes unless explicitly directed by the owner.

## 3. Repository map

```text
PRD.md                         Original PRD v2.0 (immutable; hash verified)
README.md                      Project overview/documentation index
AGENTS.md                      Mandatory instructions for future coding assistants
docs/                          Permanent rules, decisions, architecture, guides
src/
  App.tsx, main.tsx, index.css App shell, navigation, module routing, styles
  data.ts, storage.ts          Transitional legacy live-session storage helpers
  app/
    commandState.ts            Single authoritative in-memory db + stored raw baseline
    executeCommand.ts          Runs command, persists with expected-raw concurrency, publishes outcome
    commandContext.ts          Creates IDs/timestamp context for commands
  domain/
    types.ts                   Canonical schema v3 TypeScript entities
    defaults.ts                Empty DB/config/division/rating/scoring defaults
    migration.ts               Pure deterministic v2 -> v3 schema migration
    openPlaySeries.ts          Pure local-calendar recurrence calculation
    validation.ts              Whole-database + cross-record validation
    commands/                  Pure command functions by area (players/settings/openPlay/attendance/matches/events/tournaments/result)
    projections/               Pure derived views (dashboard/session/attendance/ledger/player/event/tournament boards & standings)
    scoring/sideOut.ts         Pure traditional side-out scoring reducer/validator
    rating/                    dinkr-rating-v1 engine + chronological replay/supersession
    matchmaking/               Eligibility/capacity/metrics, weighted proposal generator, dry-run validation
    tournaments/               Round-robin fixtures + deterministic seeding/pools/bracket/Swiss/standings helpers
  storage/
    clubDb.ts                  Load/save/verify/rollback, rescue copies, format-2 backup/restore
    legacyLive.ts              Transitional legacy v1 live snapshot guard/resume
  pwa/                         Update coordination/hooks
  hooks/useHashRoute.ts        Hash route parsing/navigation
  components/
    players/ settings/ openPlay/ matches/ ratings/ events/ tournaments/
    shared Dashboard/Dialog/ui/Recovery/Update components and CSS classes
tests/
  unit/                        Domain/unit tests incl. commands/scoring/backup/store
  e2e/                         Playwright workflows at responsive widths/offline/PWA
```

## 4. Command, transaction, and persistence flow

1. UI calls `runCommand((currentDb) => command(currentDb, input, context))`.
2. `CommandState` tracks the latest database and exact raw stored baseline in one object to prevent stale callbacks mixing old DB/new baseline.
3. Pure command validates and returns either `{ok:false, issues}` (no state change) or `{ok:true, db, value, activity}` with a new complete database.
4. `saveClubDatabase` validates the whole database, serializes it, checks `expectedRaw` to prevent stale-tab overwrite, writes primary key, reads back, validates read-back, and rolls back to exact previous raw on failure. If save fails, in-memory state is not published; UI reports error.
5. `executeCommand` publishes the saved DB to React state and reports outcome; activity log entries are part of canonical DB.
6. Loading validates stored JSON; missing doc creates/persists a fresh empty DB; corrupt doc is left untouched with a verified rescue copy and recovery screen; newer schema is left untouched/unsupported.

The single-document store gives transactional replacement for one key; multi-key safety copies/safety-copy staging are managed around the primary document in `clubDb.ts`. Snapshot/tournament restore and schema migrations must reuse this pattern (validate copy → protect current state → atomic replace/read-back/verify → rollback on failure).

## 5. Current implemented baseline vs approved specification

Stage 2 working-tree implementation (on top of `904aeb5`):

- Foundation: schema-v3 empty database, pure v2→v3 migration, backup/restore with safety copies/rollback/rescue copies, hash routing, honest empty first launch, PWA update safety, original design identity.
- Players/divisions/settings/dashboard: CRUD, status, initial ratings/assessment ledger, default divisions, derived player summaries/statistics, dashboard from real records.
- Matches/Open Play: approved scoring presets, match lifecycle, pure traditional side-out engine/live snapshots/pause/resume/undo, administrative forfeit/walkover results, result corrections with preserved versions, locks, sessions, attendance state changes, weighted automatic matchmaking, independent court board/completion.
- Ratings: `dinkr-rating-v1` formula application on eligible completed matches, parameter snapshots, append-only ledger with supersession and deterministic chronological replay, ledger/classification projections.
- Events: CRUD with registration windows, confirmed-only capacity, monotonic waitlists, two-hour promotion offers/expiry/direct confirmation, guests, separate attendance, preserved history.
- Recurring Open Play: series template, rolling eight-week idempotent generation, occurrence exceptions, occurrence/this-and-future/entire-series edit scopes.
- Tournaments: draft CRUD, entries, manual seeds, deterministic Round Robin generation with BYEs/regeneration safeguards, balanced Pool Play, single/double elimination with conditional Grand Final Reset, consolation path, Swiss rounds, bracket progression, manual scheduling with rest checks/audited override, result versions/standings, snapshot pinning/retention/atomic restore; pure deterministic seeding/draw, pool sizing/snake, canonical bracket and Swiss/standings helpers; pool qualification with explicit tie resolution, championship generation, entry operations (status/exit/replace/walk-in), SC-3 ordered scheduling suggestions and a read-only bracket map. Remaining: none tracked beyond release verification.
- Scoring defaults: concrete owner presets enforced by commands and stored records; arbitrary target/best-of combinations are rejected.

Remaining gaps are tracked per domain in the topical docs and [`DATA_MODEL.md`](./DATA_MODEL.md). Do not claim a feature is complete merely because a shell, partial UI, or pure helper exists.

## 6. Stage 2 implementation architecture guidance

Keep the current modular architecture; extend it rather than replace Dinkr's UI or central store unless a documented reason requires migration.

Suggested domain/module boundaries (names flexible; separation and determinism required):

- `domain/scoring` — keep ground-truth side-out rules; enforce permitted scoring presets and fixed win-by-two; add clear result-kind handling for played vs administrative forfeit/walkover results; keep versioned live snapshots.
- `domain/ratings` — pure rating calculation (`dinkr-rating-v1`), parameter snapshot validation, eligibility determination, chronological application, correction replay/supersession, golden test fixtures from `RATING_SYSTEM.md`; commands update ledger/player rating cache atomically; projections present history/audit.
- `domain/matchmaking` — extend existing eligibility/capacity layer: waiting/reset derived from attendance/events, exact soft-max/rest gating, deterministic candidate enumeration/normalized scoring, exact-tie host selection, lock tracking, regeneration preview. Keep pure and time-injected for deterministic tests.
- `domain/events` — registration window validation, confirmed-only capacity accounting, waitlist positions, promotion offer state/expiry atomic commands, guest records/references, separate attendance status; unit tests for race/atomicity analog (single transaction) and time-injected expiry.
- `domain/tournaments` — pure deterministic generators/validators for seeding/draw, pool sizing/snake, Round Robin, single/double elimination, consolation, Swiss; standings/tiebreak projection; progression/source-reference validation; operations commands + snapshot creation/restore/retention; scheduling constraints/priority/rest override audit.
- `domain/openPlay` recurrence — series template/occurrence generation pure calendar calculation (local date/time, 56-day horizon, monthly clamp, exception keys), edit-scope commands, cancellation exception, no shared occurrence state.
- Storage schema migration — bump schema version through validated copy migration; adapt `ClubDatabase` entities per `DATA_MODEL.md`; preserve compatibility with current schema-2 data and backup format semantics; do not touch protected external backups.

Projection/UI guidance:

- Add components in existing module folders; reuse shared Dialog/form/button/card/list styles and Dinkr tone; avoid introducing a competing design system.
- Replace unresolved-gate messaging only as each approved rule is implemented and tested; keep unavailable states honest for remaining unimplemented pieces during development.
- Show explicit validation/empty/offline/saving/error states; empty states point to the next host action; destructive actions confirm; no dead decorative buttons.
- Respect responsive widths/no overflow, dialog scroll/focus/Escape/body lock, touch/keyboard accessibility, reduced motion.

## 7. Deployment and quality gates

- Keep `base: '/Dinkr/'` and hash routing for GitHub Pages.
- No backend or cloud dependencies; no paid services/external API required for core workflows.
- Required verification before completion/deployment: `npx tsc -b`, production build, lint, full Vitest suite, full Playwright suite, offline/PWA/responsive/accessibility checks, backup/corruption/rollback tests, rating golden tests, tournament/event/matchmaking/recurrence golden tests, long-history/performance sanity. Any known advisory must be reported honestly.
- Documentation must be updated whenever approved rules or implementation behavior change; tests must accompany functionality changes. Stage 1 by itself requires no code changes and no deployment.
