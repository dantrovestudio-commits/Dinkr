# Dinkr

**Dinkr is a local-first, offline-capable pickleball club and event management PWA for the host/organizer.** One device manages players, Open Play sessions, traditional side-out match scoring, events, tournaments, club ratings, backups, and recovery — with no backend, accounts, cloud sync, or paid services.

> **Project status (Stage 1):** owner-authorized rules resolving PRD v2.0 §18.1–§18.13 are now permanently documented in [`docs/`](./docs/). Stage 1 changes documentation only; the application remains at baseline commit `904aeb5bc798ca8efdb82e7669acb8a286158bd0`. Documented rules are not yet all implemented — see [Current implementation status](#current-implementation-status) and [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md).

## Run it

```bash
npm install
npm run dev        # Vite dev server
npm run build      # TypeScript build + production bundle
npm run preview    # Preview production build
```

Quality gates:

```bash
npm run lint
npx tsc -b
npm test
npm run test:e2e   # builds then runs Playwright workflows
```

## Documentation

Start with [`AGENTS.md`](./AGENTS.md) (mandatory instructions for future AI coding assistants), then the authoritative rules and guides:

| Document | Purpose |
|---|---|
| [`PRD.md`](./PRD.md) | Original owner-approved PRD v2.0 baseline — immutable (SHA-256 `067E045F…5A75B48`) |
| [`docs/PRD.md`](./docs/PRD.md) | Exact byte copy of the untouched PRD v2.0 baseline |
| [`docs/PRD_V2.1_ADDENDUM.md`](./docs/PRD_V2.1_ADDENDUM.md) | Owner-authorized rules resolving §18.1–§18.13 (authorized Dec 18, 2026) + deterministic clarifications |
| [`docs/DINKR_RULES.md`](./docs/DINKR_RULES.md) | Master navigable summary of all product and sporting rules |
| [`docs/RATING_SYSTEM.md`](./docs/RATING_SYSTEM.md) | Dinkr owner-authorized Elo-style rating formula, ledger, replay, worked examples |
| [`docs/MATCHMAKING.md`](./docs/MATCHMAKING.md) | Weighted Open Play matchmaking, eligibility, waiting, rest, host control |
| [`docs/MATCH_SCORING.md`](./docs/MATCH_SCORING.md) | Traditional side-out rules, defaults/presets, lifecycle, forfeits, corrections |
| [`docs/EVENTS.md`](./docs/EVENTS.md) | Capacity, confirmed/waitlisted registrations, 2-hour promotions, guests, attendance |
| [`docs/TOURNAMENTS.md`](./docs/TOURNAMENTS.md) | Seeding, pools, formats (RR/Swiss/SE/DE/consolation), ops, scheduling/rest, snapshots |
| [`docs/OPEN_PLAY.md`](./docs/OPEN_PLAY.md) | Open Play sessions, courts/rotation, recurring occurrences and edit scopes |
| [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) | Stack, repo map, commands/transactions, current baseline vs Stage 2 guidance |
| [`docs/DATA_MODEL.md`](./docs/DATA_MODEL.md) | Current schema v2 and target schema/migration requirements |
| [`docs/BACKUP_AND_RECOVERY.md`](./docs/BACKUP_AND_RECOVERY.md) | Storage safety, backup/restore rollback, corruption recovery, versioned migrations |
| [`docs/DECISION_LOG.md`](./docs/DECISION_LOG.md) | Permanent record of owner decisions and deterministic interpretations |
| [`docs/DEVELOPMENT_GUIDE.md`](./docs/DEVELOPMENT_GUIDE.md) | Workflow, architecture rules, Stage 2 sequence, testing/quality gates |

## What Dinkr is

- **Single-device host tool:** players are club records, not signed-in users. No accounts, login, messaging, payments, cloud sync, multi-device controls, or external API dependency for core work.
- **Local-first:** club data lives in browser storage on the device; core workflows work offline after PWA installation. Internet is needed only to obtain/update the app.
- **Traditional side-out pickleball only:** singles and doubles (doubles primary), win-by-two games, best-of formats, pure scoring engine with independent live snapshots per court. Rally scoring is unsupported.
- **Official club ratings are distinct from divisions:** ratings are numeric club values; classifications (Provisional/Developing/Established) derive from eligible completed matches. Divisions are host-managed groupings, never inferred from rating.
- **Data safety:** fresh installs start empty; backups are validated before restore; failed writes/restores roll back; corrupt data is preserved for recovery rather than silently replaced.

## Current implementation status

At baseline `904aeb5` (unchanged by Stage 1 documentation):

**Working foundations**
- Vite + React 19 + TypeScript PWA with hash routing (`#/dashboard`, `#/players`, `#/open-play`, `#/ratings`, `#/events`, `#/tournaments`, `#/settings`), installable offline shell, prompt-only updates protecting in-progress scoring.
- Empty first launch and validated schema-v2 local database (`dinkr.club.v2`) with safety/rescue copies, stale-save protection, format-2 backup export/restore with rollback, and legacy format-1 rejection without data changes.
- Player directory/divisions/settings, derived player summaries, and dashboard from real records.
- Open Play sessions, attendance state changes, manual assignment/proposal validation, independent court boards, pure traditional side-out scoring engine with live snapshots, pause/resume/undo, and result completion.
- Events CRUD with basic participants/check-in/attendance; tournaments draft/entries/manual seeds, deterministic Round Robin generation, manual court/queue scheduling with conflict validation, result versions/standings (ties flagged); rating ledger/classification/initial assessment display infrastructure.

**Documented for Stage 2 implementation (not yet complete in the app)**
- Rating formula application, match-derived ledger entries, supersession and chronological replay.
- Automatic weighted matchmaking, exact-tie host selection, lock-aware regeneration, waiting/reset semantics.
- Enforced owner scoring presets/defaults and distinct administrative forfeit/walkover result kinds.
- Event registration windows, confirmed-only capacity enforcement, waitlist positions, 2-hour promotion offers, guest records, separate attendance history.
- Pools, Single/Double Elimination, Consolation, Swiss, tournament operations (grace/withdrawals/replacements/walk-ins/disqualification), rest-aware scheduling, snapshot retention/restore.
- Recurring Open Play occurrences with edit scopes/cancellation exceptions.
- New schema/migration for expanded entities, plus all corresponding automated tests.

Read [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) and the topical docs for exact current-vs-required details. Nothing in this repository claims documented rules are already implemented in Stage 1.

## Rule highlights

- **Rating formula:** Dinkr's owner-authorized Elo-style formula (`dinkr-rating-v1`), **not DUPR**. Initial `2.50`, minimum `2.00`, K `0.060`, margin coefficient `0.500`, expected divisor `0.350`, clamp `±0.150`; doubles uses team-average ratings and shared effective K across four participants. Only Team Open Play and approved internal mini-tournament completed valid matches are eligible; forfeits/voids/external/friendly/practice/exhibition do not apply. Full detail and worked examples: [`docs/RATING_SYSTEM.md`](./docs/RATING_SYSTEM.md).
- **Matchmaking:** candidate scoring weights: fewer completed matches 30%, longer waiting 30%, balanced ratings 25%, avoid repeated partners 10%, avoid repeated opponents 5%; defaults target 3 completed matches, soft max 4, rest at least one complete match between appearances. Highest-scoring valid proposal preferred, exact ties shown to host, locked matches never altered. Full detail: [`docs/MATCHMAKING.md`](./docs/MATCHMAKING.md).
- **Scoring:** traditional side-out only; default target 11 win-by-two best-of-3; approved presets only; configuration snapshotted per match. Full detail: [`docs/MATCH_SCORING.md`](./docs/MATCH_SCORING.md).
- **Tournaments:** deterministic seeding/pools, supported 12-team pool example (four pools of three, top two to an eight-team championship, optional consolation for remaining four — a supported example, not a universal default), mandatory Grand Final Reset in double elimination when the losers-bracket champion wins, optional consolation, Swiss rounds/pairing rules, tournament operations, rest/scheduling constraints, snapshots/retention/atomic restore. Full detail: [`docs/TOURNAMENTS.md`](./docs/TOURNAMENTS.md).
- **Events:** only confirmed registrations consume capacity; waitlists sequential; 2-hour promotion offers; guests never become players or receive ratings; registration and attendance separate. Full detail: [`docs/EVENTS.md`](./docs/EVENTS.md).

## Design and stack

Vite + React 19 + TypeScript, custom CSS design system (`src/index.css`), Lucide icons, Space Grotesk/Inter/JetBrains Mono typography, warm paper/ink/lime/coral/amber/sky palette, responsive mobile/tablet/desktop layouts, reduced-motion support. No backend; state persists locally. The PWA uses `vite-plugin-pwa` with prompt-only updates and GitHub Pages base `/Dinkr/`.

## Install on Android (PWA)

The built app is designed for the static GitHub Pages workflow in `.github/workflows/deploy.yml` (no push/deploy is performed by Stage 1). Once a build is published:

1. Open the GitHub Pages app URL in Chrome on Android.
2. Menu (⋮) → **Install app** (or **Add to Home screen**).
3. Open Dinkr once while online, then it works offline.

## Your data and backups

Everything stays on the device (browser storage). Use the **Backups** card on the dashboard to export or restore a JSON backup. Backup exports may contain personal data, are read-only inputs for restore, and must never be committed (`dinkr-backup*.json` / `dinkr-manual-backup*.json` are git-ignored). A separate protected backup exists outside the application; never access, search for, inspect, or modify it. See [`docs/BACKUP_AND_RECOVERY.md`](./docs/BACKUP_AND_RECOVERY.md).
