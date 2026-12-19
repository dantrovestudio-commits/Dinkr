# Dinkr Backup, Recovery, and Data Safety

**Authoritative rules:** [PRD v2.0 §14](./PRD.md#14-persistence-backup-migration-and-recovery), [PRD v2.1 Addendum §18.13](./PRD_V2.1_ADDENDUM.md#1813--backup-and-legacy-data), clarifications BK-1/BK-2; [`DATA_MODEL.md`](./DATA_MODEL.md), [`ARCHITECTURE.md`](./ARCHITECTURE.md)

## 1. Storage model and safety principles

- Dinkr is local-first, offline-capable, and stores canonical club data in the browser's local storage through the `clubDb` storage adapter. No cloud backup, sync, server, or paid service exists or may be implied.
- Current persisted document: the single validated schema-v3 `ClubDatabase` JSON document under the historical key `dinkr.club.v2` (the key name is retained so existing installs migrate in place).
- Every confirmed mutation is persisted; active matches keep independent live snapshots; queues/attendance/court state persist. If persistence fails, the UI must not pretend the change saved.
- Fresh install creates and persists an **empty** club database with default configuration/divisions only—no demo players/matches/events/ratings/activity.
- Corrupted or unsupported stored data is never silently replaced with an empty database.
- The **protected backup copy outside the app must never be accessed, searched for, inspected, or modified.** Never assume or reveal a path to it. Application backup files are read-only inputs and must never be committed (backup files are git-ignored; never add them).
- Legacy/demo records are never auto-imported or converted. Preserve offline-first behavior throughout.

## 2. Current implemented backup/restore/recovery behavior

### 2.1 Load/save safety (`src/storage/clubDb.ts`)

**Load:**
- Missing document: creates and persists a fresh empty schema-3 database (or reports a warning if initial persistence fails).
- Stored schema-2 document: migrated in memory through the pure v2→v3 migration, validated, then persisted once with read-back verification; the original stays untouched if that write fails.
- Stored document: parsed and validated (record shape, IDs, references, cross-record history with `verifyHistoryContinuity`).
- Invalid/corrupt document: primary value is left untouched; an exact raw rescue copy is preserved at an unused rescue key (`dinkr.unreadable.dinkr.club.v2` or suffix) only after verified pick; if a copy cannot be verified, preservation fails and nothing is overwritten. App shows a recovery screen with issue details/rescue status.
- Newer schema version: stored raw value is reported `unsupported` and left untouched.
- Rescue copies never overwrite an existing different rescue copy and never treat an unreadable slot as empty.

**Save:**
- Validates the whole next database before writing.
- Optional `expectedRaw` concurrency check refuses stale-tab overwrite if storage changed since load (user told to reload; newer data preserved).
- Writes primary key, reads back exact value, re-validates read-back. On write/verify/validation failure restores exact previous raw value and reports honestly whether rollback succeeded.

**Recovery to empty:**
- Destructive recovery path requires the raw corrupted value to match expected value unchanged and requires a verified rescue copy first. Only then writes a fresh empty database with read-back verification/rollback; if rescue fails, corrupted data stays untouched.

### 2.2 Format-2 backup export

`ClubBackupV2` envelope includes:

```json
{
  "app": "Dinkr",
  "kind": "dinkr-backup",
  "format": 2,
  "schemaVersion": 3,
  "exportedAt": "<ISO-8601>",
  "payload": "<complete ClubDatabase>"
}
```

Payload includes all canonical records required to resume work: settings/divisions, players, venues/courts, Open Play sessions/participants, matches/result versions/live snapshots, rating applications/parameters, events/participants, tournaments/entries/pools/match references/snapshots, activity log (future schema adds guests/recurring series etc. as per data model).

Export validates the full database (including history continuity) before creating a JSON-cloned payload. Summary preview displays counts/timestamp/empty status.

### 2.3 Format-2 restore

Current apply flow is staged and verified:

1. Validate envelope (`app:"Dinkr"`, `kind:"dinkr-backup"`, `format:2`, matching supported `schemaVersion`, valid `exportedAt`, present payload object) and validate the full payload with history continuity—without modifying current data.
2. Show summary/preview to host before confirmation.
3. Create a verified **safety copy** of exact current primary raw document (including whether it existed) at a unique unused staging key; never overwrite previous safety copy before verification.
4. Publish/verify the new safety copy to the canonical safety key with rollback of previous safety copy on publication failure; a verified staging copy is preserved if publication fails.
5. Only after safety copy is verified, replace the single primary club document with the backup payload, read back and validate/verify. On any replacement failure restore exact previous raw and report actual primary state (`unchanged`, `replaced`, `rolled-back`, or `uncertain`) honestly.
6. Invalid backups never partially overwrite current data. Safety copies are kept.

**Legacy format 1:** current app explicitly rejects format-1 backups with a clear "not imported; nothing changed" error and leaves the file/source untouched. Do not auto-convert or import legacy demo records. If a future explicit migration feature is approved, it must follow §5 below.

**Schema-2 format-2 backups:** an explicitly selected format-2 backup with `schemaVersion: 2` is migrated in memory (never written back to the source file), validated, previewed, and then applied through the same staged restore transaction.

### 2.4 Transitional legacy live snapshot

`storage/legacyLive.ts` and `App` preserve/resume a valid old v1 live snapshot only through the transitional `#/live` route behavior. It does not import legacy demo players/results/events into the v2 club database. Do not modify protected backups or silently migrate legacy records.

### 2.5 PWA update safety

App updates use explicit prompt coordination (`pwa/updateCoordinator.ts`, `usePwaUpdate`); activation/reload is deferred while an active match is being scored or critical writes are pending. Updates must not discard in-progress match/unsaved state. Offline reload/navigation remains functional with cached assets. Before a forced update, host is prompted/required to save/finish or confirm.

## 3. Owner rules for future backup/restore and migrations

- Fresh installations start empty.
- Every backup is validated before restoration; invalid backups never partially overwrite current data.
- Restoration applies as one logical/atomic transaction with read-back verification and exact rollback on failure.
- Existing backup files/copies remain untouched unless the host explicitly selects one for migration/import.
- Schema migrations are versioned. Run on a validated copy, validate before and after, persist once with read-back verification, and roll back/leave previous data intact on failure. Never partially migrate or silently drop records.
- Preserve offline-first behavior; no cloud/paid dependencies.
- Backup includes all canonical data needed for complete recovery, including new Stage 2 entities (guests, recurring series, expanded rating ledger, tournament ops/snapshots) under a versioned schema/format. Backup validation must cover cross-record invariants for all included entities.
- Snapshot restore and backup restore are different scopes: tournament snapshot restore replaces only tournament-owned state and creates a tournament recovery snapshot; club backup restore replaces the entire club database with a local safety copy of current state. Both must validate/preview/rollback atomically. See [`TOURNAMENTS.md`](./TOURNAMENTS.md) §12.

## 4. Corruption handling and recovery UX

- Validate on load and before commit/restore.
- On invalid stored data: preserve raw rescue copy first, do not overwrite with empty, show a recovery screen with plain-language issues and available actions (retry/reload, validated backup restore, explicit recovery-to-empty with confirmation/backups reminder), and clearly state whether data is stored/empty/recovered/restored.
- Never silently discard a valid backup or claim a failed restore succeeded.
- Quota/write failures handled explicitly; no silent truncation. LocalStorage is used while size/write patterns remain safe; changing engine requires instrumentation/approved migration plan, not an invented threshold.
- Long histories/payload sizes remain validated/performance-tested; backup summary/preview helpful to host.

## 5. Versioned migration plan requirements (Stage 2 guidance)

When schema v2 → new schema is implemented:

1. Keep strict readers: reject newer unsupported schema without changes; read current schema through pure migration.
2. Validate source; operate on cloned data in memory; assign target schemaVersion; validate full migrated shape/references/history.
3. Protect current raw state with verified safety copy; persist migrated document atomically with read-back verification; on failure restore exact previous document and surface migration failure. Never write partial migrated state.
4. Provide migration tests for every schema step, invalid source rejection, rollback simulation, backup export/restore compatibility, and fresh empty database creation.
5. Update `DATA_MODEL.md`, `BACKUP_AND_RECOVERY.md`, `ARCHITECTURE.md`, README/AGENTS references if behavior changes.
6. Legacy format-1 backup migration remains unsupported unless explicitly selected in a separately approved feature with preview/validation/rollback; the protected external backup is never touched.

## 6. Required tests

Existing tests cover backup format-2 validation/restore/safety copy/cancel/failed replacement rollback, corrupt load rescue copies, stale save concurrency, unsupported newer schema, recovery-to-empty guards, rescue key allocation, and PWA update safety. Stage 2 must add tests for every new entity/migration, schema-version validation, failed migration rollback, snapshot restore isolation/atomicity, and expanded backup round-trips. Never weaken/delete existing safety tests to make new work pass.
