# Dinkr Data Model and Schema Guide

**Current persisted schema:** `CLUB_SCHEMA_VERSION = 3` in `src/domain/types.ts`  
**Storage key:** `dinkr.club.v2` (historical key name retained so existing installs migrate in place)  
**Authoritative rules:** [PRD v2.1 Addendum](./PRD_V2.1_ADDENDUM.md), [`PRD.md`](./PRD.md) §13, [`ARCHITECTURE.md`](./ARCHITECTURE.md)

> Stage 2 implements schema v3 with a pure deterministic v2→v3 migration (`src/domain/migration.ts`). Section 2 records the v2 baseline for migration reference; section 3 documents the v3 shape now in code.

## 1. General data rules

- Every entity has a stable opaque ID (UUID/collision-safe fallback); names are display labels, never IDs or keys.
- Store canonical facts once (`Match`, attendance rows, result versions, rating ledger, etc.) and derive totals/standings/classifications/progressions from them. Caches must be rebuildable and validated.
- Validate individual record shapes and all cross-record relationships on load and before every commit/backup/restore.
- Timestamps use unambiguous ISO-8601; local dates are `YYYY-MM-DD` and local times `HH:mm`, preserving local event display meaning.
- Never silently delete historical records/versions when deactivating/voiding/correcting; preserve audit trails.
- All persisted mutations happen through validated commands/transactions with read-back verification and rollback on failure.
- A fresh database (`createEmptyClubDatabase`) contains default configuration/divisions only and zero club records.

## 2. Schema v2 baseline (migrated from on load)

`src/domain/types.ts` defines the single versioned root:

| Collection | Entity | Current fields (summary) |
|---|---|---|
| `settings` | `ClubSettings` | `clubName`, `clubDetails`, `divisions[]`, `venueIds[]`, `courtIds[]`, `defaultStartingRating`, `minimumRating`, `ratingParameters`, `scoringDefaults`, `openPlayDefaults`, `updatedAt`. `scoringDefaults` currently has nullable `targetScore`, `winByTwo`, `bestOf`; `openPlayDefaults` has `format` and nullable `maxGamesPerPlayer`. |
| `players` | `Player` | `id`, `fullName`, `avatarUrl`, `phone`, `email`, `status` (`active`/`inactive`), `divisionId`, `rating` (current cache), `createdAt`, `updatedAt`, `notes`. Classification/counts/stats derived. |
| `venues` | `Venue` | `id`, `name`, `address`, `notes`, `active`, `createdAt`, `updatedAt`. |
| `courts` | `Court` | `id`, `venueId`, `name`, `sortOrder`, `active`, `createdAt`, `updatedAt`. |
| `openPlaySessions` | `OpenPlaySession` | `id`, `name`, `date`, `startTime`, `endTime`, `venueId`, `courtIds[]`, `notes`, `format`, nullable `maxGamesPerPlayer`, `scoringSnapshot` (currently nullable), `status` (`planned`/`active`/`completed`/`cancelled`), `createdAt`, `updatedAt`. |
| `sessionParticipants` | `SessionParticipant` | `id`, `sessionId`, `playerId`, `status` (`rostered`/`present`/`late`/`sitting-out`/`departed`/`removed`), `arrivedAt`, `lastAvailableAt`, `departedAt`, `notes`, `createdAt`, `updatedAt`. |
| `matches` | `Match` | `id`, `category` (`open-play`/`tournament`/`event`/`practice`/`friendly`/`standalone`/`external-tournament`), `sessionId`, `eventId`, `tournamentId`, `format`, `sides.A/B` each `{label, players:[{playerId,name}]}`, `scoring:{mode:"side-out",targetScore,winByTwo,bestOf}`, `games[]` (`gameNumber`, `scoreA`, `scoreB`, `winner`), `winner`, `courtId`, `scheduledOrder`, `status` (`scheduled`/`in-progress`/`completed`/`void`), `ratingEligibility:{eligible,reason}`, `resultVersion`, `createdAt`, `startedAt`, `completedAt`, `updatedAt`, `notes`, `voidReason`, `voidedAt`, `hostLabel`. |
| `matchResultVersions` | `MatchResultVersion` | `id`, `matchId`, `version`, `games[]`, `winner`, `correctionReason`, `timestamp`, `hostLabel`. |
| `liveMatchSnapshots` | `LiveMatchSnapshot` | `id`, `matchId`, `currentGame`, `score.A/B`, `servingSide`, `serverNumber` (1/2), `timeouts.A/B`, `paused`, `undoHistory[]`, `engineState` JSON, `lastSavedAt`. One independent snapshot per active match. |
| `ratingApplications` | `RatingApplication` | `id`, nullable `matchId`, `playerId`, `ratingBefore`, `delta`, `ratingAfter`, nullable `parameterVersion`/`formulaVersion`, `timestamp`, `reversalReference`, `kind` (`match`/`initial-assessment`/`reversal`/`replay`), `reason`. Currently structure/audit display only; match application/replay intentionally not implemented. |
| `events` | `Event` | `id`, `name`, `type`, `date`, `startTime`, `endTime`, `venueId`, `description`, nullable `capacity`, `status` (`planned`/`active`/`completed`/`cancelled`), `notes`, `linkedTournamentId`, `createdAt`, `updatedAt`. |
| `eventParticipants` | `EventParticipant` | `id`, `eventId`, `playerId`, `status` (`registered`/`checked-in`/`late`/`withdrawn`/`no-show`/`waitlisted`), `registeredAt`, `checkedInAt`, `createdAt`, `updatedAt`. |
| `tournaments` | `Tournament` | `id`, `name`, `date`, `startTime`, `venueId`, `courtIds[]`, `format` (match format), `tournamentFormat` (`round-robin`/`swiss`/`pool-play`/`single-elimination`/`double-elimination`/`consolation`), `entryMode` (`singles`/`fixed-doubles`), nullable `scoringSnapshot` (`mode`, `targetScore`, `winByTwo`, `bestOf`), `seedingConfig` JSON, `qualificationRules` JSON, `status` (`draft`/`in-progress`/`completed`/`cancelled`), `rosterLockedAt`, `notes`, `createdAt`, `updatedAt`. |
| `tournamentEntries` | `TournamentEntry` | `id`, `tournamentId`, `name`, `playerIds[]`, nullable `seed`, `poolId`, `status` (`active`/`checked-in`/`late`/`no-show`/`withdrawn`/`disqualified`), `checkedInAt`, `replacementAudit[]` (`timestamp`, `operation`, `summary`), `createdAt`, `updatedAt`. |
| `tournamentPools` | `TournamentPool` | `id`, `tournamentId`, `name`, `entryIds[]`. |
| `tournamentMatchReferences` | `TournamentMatchReference` | `id`, `tournamentId`, nullable `matchId` (null only for a pending node or an explicit bye), `stage` (`round-robin`/`pool`/`swiss`/`winners`/`losers`/`consolation`/`championship`/`final`/`grand-final-reset`), `round`, `poolId`, `slotA`/`slotB` refs (`seed`, `entrant`, `winner-of`, `loser-of`, `empty`), optional `position`, `byeEntryId`, `sideEntryIds`. |
| `tournamentSnapshots` | `TournamentSnapshot` | `id`, `tournamentId`, `timestamp`, `reason`, `operation`, `payload` (`tournament`, `entries[]`, `pools[]`, `matches[]`, `matchReferences[]`), `schemaVersion`. |
| `activityLog` | `ActivityLog` | `id`, `timestamp`, `action`, `entityType`, `entityId`, `summary`, `beforeRef`, `afterRef`. |

### Current validation highlights

`src/domain/validation.ts` validates settings/divisions/venues/courts, unique IDs and references, player/division/venue/court constraints, session/participant/match relationships, match side composition/format/status/game validity/scoring consistency, court conflicts for in-progress/scheduled slots, live snapshot consistency, event links, tournament entries/pools/refs/results/standings/preservation rules, activity log shape, and history continuity where requested. Backups validate the full payload with history continuity before applying.

Current recently added invariants include: a match cannot belong to both a session and tournament; tournament matches use tournament-assigned courts/category; scheduled matches sharing a queue position cannot share a player or court; started matches cannot be rescheduled; tournament round-robin regeneration preserves unrelated records/results/live state. These are consistent with owner rules as far as implemented.

## 3. Schema v3 changes (implemented)

Schema v3 is implemented in `src/domain/types.ts`; `migrateClubDatabaseV2ToV3` migrates a validated in-memory v2 copy, validates the result with history continuity, and the storage adapter persists it once with read-back verification. The target shape encodes the owner rules explicitly rather than hiding important state in free-form notes.

### 3.1 Configuration and scoring

- `ScoringDefaults` becomes concrete defaults from [`MATCH_SCORING.md`](./MATCH_SCORING.md): `mode:"side-out"`, `targetScore:11`, `winByTwo:true`, `bestOf:3`, plus short/long tournament presets as structured configuration. Remove nullable unresolved gate states after migration.
- Validation restricts `ScoringConfig` to owner-approved presets: `(11,true,3)`, `(11,true,1)`, `(15,true,1)`, `(21,true,1)`, `(11,true,5)`. `winByTwo` always true.
- `OpenPlayDefaults` includes target completions=3, soft maximum=4, format doubles, plus host override semantics. Session fields may store target/soft max overrides and effective values.
- `RatingParameters` defaults remain 2.50/2.00/0.060/0.500/0.350/±0.150; `maximumRating:null`; formula version default `dinkr-rating-v1`. Match retains parameter snapshot/version used.
- Existing schema-2 records with null scoring snapshots need a safe migration decision/preview or remain explicitly incomplete; never fabricate historical scoring configs silently. Stage 2 migration should define how legacy pending records are handled with validation.

### 3.2 Matches, results, scheduling, locks

Add/confirm fields:

- `Match.category` supports explicit eligibility categories, including `internal-mini-tournament` (or equivalent explicit approved-internal marker) and `exhibition`; `external-tournament`, friendly, practice, standalone/unapproved event remain ineligible. `ratingEligibility` is derived/validated from category + completion + explicit internal approval, never freely forged by UI.
- `Match.resultKind`: `"played"` vs `"forfeit"` vs `"walkover"` (or equivalent distinct administrative kind) stored with result; administrative results carry fixed games scores, display label, reason/actor, and can never be rating-eligible/eligible-match count/played stats.
- `Match.scheduledStartAt` (and/or schedule interval/end) for tournament rest checks; `locked`/manual-protection flag for matchmaking/regeneration; assignment origin (`generated`/`manual`) if needed for preservation.
- `MatchResultVersion` includes result kind and administrative metadata where applicable, preserving versions on corrections.
- `LiveMatchSnapshot` remains one independent snapshot per active match; pause/resume state and exact service/undo internals persist. Enforce snapshot ↔ match status consistency.
- Match scoring config target subset above; no rally mode.

### 3.3 Rating ledger

Extend `RatingApplication` or an aligned ledger record to satisfy owner §18.1 H:

- `playerId`, `matchId` (nullable for initial assessment), `ratingBefore`, `delta`/`ratingChange`, `ratingAfter`, `matchCategory`, full `calculationParameters` snapshot (or immutable reference to stored snapshot), `calculationVersion`, `sourceResultVersion`, `timestamp`.
- Supersession metadata: `supersededBy`, `supersededAt`, `supersededReason`, `administrator`/`hostLabel`, replay/correction batch ID/link.
- Existing `kind` (`match`/`initial-assessment`/`reversal`/`replay`) and `reversalReference` can remain aligned.
- Integrity: at most one active application per player/match/source-result-version; corrections append/supersede, never delete; player cached rating must match active ledger baseline/projection or be flagged inconsistent.

### 3.4 Open Play, waiting, and recurring series

- `OpenPlaySession` gains `seriesId` (nullable), `seriesOccurrenceKey` (unique per series/local date/time), optional occurrence override/metadata, concrete scoring snapshot, effective target/soft-max settings, and audit/series revision linkage.
- `SessionParticipant` current statuses remain; sorting/waiting derived from timestamps (`arrivedAt`, availability changes, match assignments/completions). Confirm `lastAvailableAt` semantics/reset rules or add explicit availability history/event logs so waiting is reproducible.
- Add `OpenPlaySeries` (or equivalent) entity: `id`, `name`, recurrence config (`kind: daily|weekly|selected-weekdays|every-two-weeks|monthly`, weekdays, anchor local date/time), `durationMinutes`, `venueId`, `courtIds[]`, default match format, default attendance settings/roster template, optional participant limit, active/template revision, timestamps.
- Cancelled occurrence persistence acts as exception so generation never recreates it; keep unique occurrence key/index.

### 3.5 Events and guests

- `Event`: add `registrationOpensAt`, `registrationClosesAt` (with validation after existing fields/migration defaults policy), keep capacity (null unlimited or explicit maximum), status, linked tournament, timestamps.
- Add `Guest`: `id`, `displayName`, optional `phone`/`email`, explicit `isGuest:true`/record kind, timestamps/notes; participation history derived from event participant references.
- Redesign `EventParticipant` to separate:
  - `participantKind`/reference: `playerId` XOR `guestId` (never both/neither).
  - `registrationStatus`: `confirmed`, `waitlisted`, `offered`, `cancelled`, `withdrawn` (or equivalent with preserved history).
  - `waitlistPosition`: monotonic sequential number nullable.
  - Promotion offer: `offeredAt`, `expiresAt` (2 hours), maybe `offerState`; enforce at most one reserved pending offer per place.
  - `attendanceStatus`: `not-recorded`, `checked-in`, `late`, `no-show`, `withdrawn` (separate from registration).
  - Registration/check-in/withdrawal timestamps, audit transitions.
- Capacity accounting derived from confirmed registrations only; event promotion processing atomic in commands.

### 3.6 Tournaments

- `Tournament`: concrete `scoringSnapshot`, structured typed `seedingConfig` (including drawSeed `uint32`, algorithm version `mulberry32-v1`, raw draw/order), typed `qualificationRules`/format configuration (pool sizes/advance counts, persisted qualified entry IDs, explicit pool tie resolutions with reason/actor/timestamp, bracket/consolation config, Swiss rounds/override, championship match config) rather than opaque unvalidated JSON; entered format/stage config persisted at start.
- `TournamentEntry`: stable IDs/playerIds fixed doubles; seed, pool, status/check-in/late/no-show/withdrawn/disqualified; operation/replacement history preserving original identity; replacement record should explicitly record original/replacement and prospective scope; seed/bracket slot remains entry property.
- `TournamentPool`: add ordering/seed/membership integrity and pool-round fixture links as needed.
- `TournamentMatchReference`: ensure stage coverage for double-elim winners/losers/final/reset (e.g., `grand-final-reset` if distinct), consolation, Swiss byes; source slots winner-of/loser-of/entrant/seed; preserve references after corrections/operations. Byes may need explicit bye records/slot markers so they aren't confused with played matches.
- `TournamentSnapshot`: expand payload/fields to include full result versions, standings/sufficient standings state, court assignments, scheduling, operation/timestamp/reason, schema version, and retention metadata (`pinned`, `knownGood`/recovery-anchor, createdAt). Retention pruning/pinning/restore must be represented.
- Tournament schedule fields are on matches (`courtId`, `scheduledOrder`, plus `scheduledStartAt` target); route/rest validation in domain.
- Consider explicit `TournamentOperation`/audit records (or ActivityLog entries) for withdrawals, replacements, disqualifications, corrections, overrides, snapshots; activity log already captures generic audit but structured affected-match/progression references help.

### 3.7 Activity log/audit

All operations (attendance, matchmaking overrides/locks, scoring, corrections, waitlist offers, guests, tournament operations, snapshots/restores, settings changes) append audit records with stable entity references/timestamps/summaries. Keep prior audit immutable. Do not store sensitive unnecessary data; backups include all canonical/audit state as required.

## 4. Core relationships and invariants

- Player ↔ Division (`divisionId`), Player ↔ SessionParticipant/EventParticipant/Match sides/RatingApplication/TournamentEntry via stable IDs. Deleting players referenced by history is blocked; deactivation preserves history.
- Venue ↔ Court (`venueId`); Session/Tournament selected court IDs must reference existing active/valid courts and venues as applicable.
- SessionParticipant unique per (session, player) active roster; Match.sessionId must reference existing session; EventParticipant references event + player/guest; Match.eventId references existing event; Match.tournamentId references existing tournament; session/tournament mutually exclusive.
- Match side counts/format: singles exactly1 distinct player/side; doubles exactly2 distinct players/side; no duplicate player across sides; no simultaneous duplicate active/in-progress/scheduled conflict under rules.
- Match lifecycle consistency: scheduled has no started/completed result/live snapshot? (live only in-progress); in-progress has started/possibly snapshot, no final completed result; completed has valid result version matching current games/winner/resultVersion; void records reason/time and excludes stats/ratings; corrected result appends version and increments current version.
- Live snapshot unique per active match; state validates against match format/scoring snapshot and side-out rules; no shared global live snapshot across courts.
- RatingApplications reference existing player/match (where applicable), valid parameters/formula/source version, chronological consistent baseline/supersession for active rows; ineligible/scheduled/void/forfeit never apply.
- EventParticipant player XOR guest unique active registration per participant; confirmed count ≤ capacity; one active offer per reserved place; waitlist positions sequential/monotonic; attendance separate from registration.
- Tournament entries/pools/references/matches consistent: entry tournament matches pool membership, references source matches exist/same tournament, stages/rounds valid, bracket progression consistent with results, standings derived only from valid completed matches/forfeits per rules, unresolved ties surfaced not auto-ordered, byes explicit, no duplicate pairings in Round Robin/pools.
- Snapshots reference same tournament and validate full payload before restore; restore replaces only tournament-owned records atomically, preserves unrelated data and player/venue references; retention never deletes protected/pinned/latest/known-good snapshots.
- Recurring occurrence unique key per series/local datetime; independent child records; cancelled exception retained; generated sessions/scoring snapshots link series template version.

## 5. Derived projections (must remain rebuildable)

- Player summary: eligible-match count/classification, wins/losses/statistics split appropriately, match/rating history, derived rating cache consistency check.
- Session board/summary: availability/waiting, completed-match/game counts per player, court states, queues, live match states.
- Matchmaking readiness/metrics before selection; after Stage 2, candidate scores derived from canonical state.
- Dashboard metrics/counts/recent activity/upcoming events/tournaments from real canonical records only.
- Event capacity/confirmed/waitlist/offer state/attendance summaries/guest history.
- Tournament standings/pools/qualification/bracket progression/snapshot previews; rating ledger projections/history.
- Backup summary/counts. Projections never mutate canonical records; caches validated rather than trusted.

## 6. Schema migration and backup format rules

- Current backup envelope is `app:"Dinkr"`, `kind:"dinkr-backup"`, `format:2`, `schemaVersion`, `exportedAt`, `payload: ClubDatabase`; validation checks envelope/schema/payload/history continuity. Future format/schema versions must validate strictly, reject unsupported versions without changes, keep legacy format-1 untouched/rejected unless explicit migration is introduced, and migrate in memory on validated copies with read-back verification/rollback.
- Any schema bump requires: updated types/defaults/validation, pure deterministic migration, tests for current schema-2 data + invalid/unusable data + rollback/read-back, updated backup/restore handling and docs. Never silently drop historical records or demo-convert protected backups.
- Stage 1 explicitly makes no schema/type/backup code changes; current schema remains v2 until Stage 2 implements approved rules.
