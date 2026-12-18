# AGENTS.md — Instructions for Future AI Coding Assistants

**Read this file first, before touching Dinkr.**

Dinkr is a single-device, local-first, offline-capable PWA for pickleball club and event management, operated by a host/organizer. It is not a player social network, cloud service, or rally-scoring app. Preserve Dinkr's identity, rules, architecture, data safety, and offline-first behavior. This repository is at **Stage 1: owner-authorized rules are permanently documented; Stage 2 implementation has not started.** Baseline application commit is `904aeb5bc798ca8efdb82e7669acb8a286158bd0`.

## 1. Mandatory reading order and authority

1. **Owner-approved rules:** root [`PRD.md`](./PRD.md) (untouched PRD v2.0 baseline) and [`docs/PRD_V2.1_ADDENDUM.md`](./docs/PRD_V2.1_ADDENDUM.md) (owner-authorized rules resolving §18.1–§18.13, authorization date December 18, 2026).
2. [`docs/DECISION_LOG.md`](./docs/DECISION_LOG.md) (binding decisions and interpretations).
3. Architecture/implementation docs in [`docs/`](./docs/) and this guide.
4. Existing code and tests.

Where code conflicts with a rule, the rule wins and the difference is an implementation gap to fix. Never change the specification to match incomplete code. Never claim documentation equals implemented behavior.

## 2. Required reading for any task

Read root [README.md](./README.md), then the relevant authoritative rules before inspecting/changing code:

- Master rules summary: [`docs/DINKR_RULES.md`](./docs/DINKR_RULES.md)
- Ratings: [`docs/RATING_SYSTEM.md`](./docs/RATING_SYSTEM.md), Addendum §18.1 and B.1
- Matchmaking/Open Play: [`docs/MATCHMAKING.md`](./docs/MATCHMAKING.md), [`docs/OPEN_PLAY.md`](./docs/OPEN_PLAY.md), Addendum §18.2/§18.12 and B.2/B.10
- Scoring: [`docs/MATCH_SCORING.md`](./docs/MATCH_SCORING.md), Addendum §18.3 and B.3
- Events: [`docs/EVENTS.md`](./docs/EVENTS.md), Addendum §18.4 and B.4
- Tournaments: [`docs/TOURNAMENTS.md`](./docs/TOURNAMENTS.md), Addendum §18.5–§18.11 and B.5–B.9
- Architecture/data/storage: [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md), [`docs/DATA_MODEL.md`](./docs/DATA_MODEL.md), [`docs/BACKUP_AND_RECOVERY.md`](./docs/BACKUP_AND_RECOVERY.md), Addendum §18.13 and B.11
- Workflow/testing: [`docs/DEVELOPMENT_GUIDE.md`](./docs/DEVELOPMENT_GUIDE.md)

The addendum and topical rule documents are authoritative. PRD v2.0's old "not approved" gates are resolved by the addendum; do not reintroduce them as reasons to ignore approved rules.

## 3. Non-negotiable rules for future assistants

1. **Never invent rules or remove requirements.** Do not invent formulas, coefficients, thresholds, weights, tiebreaks, eligibility categories, defaults, or sporting consequences. If approval is missing or ambiguous, ask/record the gap rather than guessing. Do not silently weaken, remove, or rewrite an approved requirement.
2. **Obey documented formulas and sporting rules exactly.** Rating formula is Dinkr's owner-authorized Elo-style formula (`dinkr-rating-v1`), **not DUPR**: initial `2.50`, minimum `2.00`, K `0.060`, margin coefficient `0.500`, expected divisor `0.350`, max delta `±0.150`, Provisional/Developing/Established criteria and K multipliers, doubles team averages and shared `Effective_K`, clamp/round/floor, eligibility, ledger fields, and chronological supersession/replay. Follow exact matchmaking weights/normalization/ties, traditional side-out-only scoring and presets, event capacity/2-hour promotions/guest separation, tournament seeding/pools/format/tiebreak/ops/scheduling/snapshot rules, and recurring Open Play rules as documented. Preserve deterministic interpretations in Addendum Part B.
3. **Never modify root `PRD.md` or `docs/PRD.md`.** Root PRD v2.0 remains byte-identical (SHA-256 `067E045FFEDD97ADBC4942101D74641E1514E08A8DE393D75F9D7ACAA5A75B48`). Add changes only through owner-approved addendum/decision log updates.
4. **Never access, search for, inspect, modify, or delete the separate protected backup.** Never assume or reveal its path. Application backup exports are read-only inputs, may contain personal data, are git-ignored, and must never be committed. Fresh installs start with an empty club database and no demo data; never auto-import legacy/demo data.
5. **Inspect implementation before editing.** Read relevant code/tests, verify current behavior and invariants, and make changes consistent with existing patterns, naming, styling, and architecture. Do not overwrite or delete unfamiliar work without understanding it.
6. **Preserve architecture and data integrity.** Domain logic/commands/generators/projections stay pure/deterministic and independent of React/storage/DOM; commands validate and return a complete next database copy; persist atomically through the storage adapter with read-back verification/rollback; publish state only after persistence. Store canonical facts once, derive projections, use stable IDs/names snapshots, never delete historical result versions/ledger rows/audits, preserve versions/backups through safe migrations, and never change storage engines/schema without versioned migration + rollback + docs + tests.
7. **Preserve Dinkr identity and offline-first/PWA behavior.** Keep the existing visual identity (warm paper/ink/lime/coral/amber/sky palette, Space Grotesk/Inter/JetBrains Mono type, cards/motion), scoring interface feel, responsive mobile/tablet/desktop layouts, accessibility/reduced-motion support, hash routing, `base: '/Dinkr/'`, installable PWA, prompt-only update deferral that protects in-progress scoring, and complete offline reload/navigation/resume. Never add backend/accounts/cloud sync/payments/external API dependency for core workflows.
8. **Keep scoring traditional side-out only.** Rally scoring is unsupported and must never be offered or implied. Preserve exact side-out service transitions, initial-service exception, doubles court swaps, undo, pause/resume persistence, win-by-two, and approved presets; forfeits/walkovers are distinct administrative results, never played matches/ratings.
9. **Update docs with approved behavior changes.** When an owner rule or implemented behavior changes, update the addendum (if owner-approved) and append a dated entry to `docs/DECISION_LOG.md`, then synchronize all affected topical docs, `DINKR_RULES.md`, `ARCHITECTURE.md`, `DATA_MODEL.md`, `BACKUP_AND_RECOVERY.md`, `DEVELOPMENT_GUIDE.md`, `README.md`, and this file as needed. Be honest about current-vs-required gaps; do not claim a feature is implemented because a shell exists.
10. **Add/update tests for every functionality change.** Follow [`docs/DEVELOPMENT_GUIDE.md`](./docs/DEVELOPMENT_GUIDE.md). Run lint, TypeScript build, production build, Vitest unit tests, and Playwright E2E as applicable. Never delete/weaken existing safety tests to pass. Verify responsive/a11y/offline/PWA/backup-rollback behavior.

## 4. Workflow checklist

1. Read this file; read relevant rules and decision log before coding.
2. Inspect current implementation/tests; identify approved behavior vs implementation gap.
3. Plan a focused change; if user instruction conflicts with documented owner rules, stop and surface the conflict instead of silently changing rules.
4. Implement pure domain logic + commands + validation + UI as appropriate, preserving data/identity/offline constraints.
5. Add/update unit and E2E tests, including golden examples and failure/rollback paths.
6. Run quality gates (`npm run lint`, `npx tsc -b`, `npm run build`, `npm test`, `npm run test:e2e`); report any failures honestly.
7. Update documentation and gap status accurately.
8. Confirm root PRD hash unchanged, protected backup untouched, no backup/generated files staged, and diff scoped appropriately.
9. Commit locally only when appropriate; **do not push or deploy** without explicit owner instruction.

## 5. Stage 1 current state reminder

- Stage 1 changes are documentation-only (`docs/**`, root `AGENTS.md`, root `README.md`); application code, tests, schema, and behavior remain at baseline `904aeb5`.
- Owner rules are fully documented, but several features (rating formula/ledger replay, weighted matchmaking, event waitlists/guests, non-round-robin tournaments/operations/snapshots/rest, recurring Open Play, versioned schema migration) remain Stage 2 implementation work. See [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) for the honest gap list.
- When in doubt: follow the authoritative docs, preserve data and identity, test, and ask rather than invent.
