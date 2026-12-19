import { createEmptyClubDatabase } from "../domain/defaults";
import { migrateIfNeeded } from "../domain/migration";
import { CLUB_SCHEMA_VERSION, type ClubDatabase } from "../domain/types";
import { validateClubDatabase, type ValidationIssue } from "../domain/validation";

/**
 * Persistence boundary for the v2 club database (PRD §14).
 *
 * One versioned document (`dinkr.club.v2`) holds every canonical club record.
 * Restore replaces that single document; it is not a multi-key transaction.
 * Legacy v1 keys (`dinkr.history.v1`, `dinkr.rsvps.v1`, `dinkr.stats.v1`,
 * `dinkr.live.v1`) are never read or written by this module.
 */

export const CLUB_DB_KEY = "dinkr.club.v2";
export const RESTORE_SAFETY_KEY = "dinkr.club.safety.v2";
export const CLUB_RESCUE_KEY = "dinkr.unreadable.dinkr.club.v2";
export const LEGACY_FORMAT_ERROR =
  "Legacy format-1 backups are not imported into the new club database. Nothing was changed.";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function resolveStorage(storage?: StorageLike): StorageLike | null {
  if (storage) return storage;
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "Storage operation failed.";
}

function describeIssues(issues: ValidationIssue[]): string {
  return issues
    .slice(0, 3)
    .map((issue) => (issue.path ? `${issue.path}: ${issue.message}` : issue.message))
    .join(" ");
}

function safeGet(storage: StorageLike, key: string): { ok: true; raw: string | null } | { ok: false; error: string } {
  try {
    return { ok: true, raw: storage.getItem(key) };
  } catch (error) {
    return { ok: false, error: errorText(error) };
  }
}

function restoreRaw(storage: StorageLike, key: string, previousRaw: string | null): boolean {
  try {
    if (previousRaw === null) {
      storage.removeItem(key);
      return storage.getItem(key) === null;
    }
    storage.setItem(key, previousRaw);
    return storage.getItem(key) === previousRaw;
  } catch {
    return false;
  }
}

/** Writes, reads back, and verifies the stored copy. Rolls back on failure. */
function replaceDocumentVerified(
  storage: StorageLike,
  key: string,
  nextRaw: string,
  previousRaw: string | null,
  verify?: (raw: string) => boolean,
): { ok: true } | { ok: false; error: string; rolledBack: boolean } {
  let writeError: string | null = null;
  try {
    storage.setItem(key, nextRaw);
  } catch (error) {
    writeError = errorText(error);
  }

  if (writeError === null) {
    const readBack = safeGet(storage, key);
    if (readBack.ok && readBack.raw === nextRaw && (!verify || verify(nextRaw))) {
      return { ok: true };
    }
    writeError = "The saved data could not be verified after writing.";
  }

  const rolledBack = restoreRaw(storage, key, previousRaw);
  return { ok: false, error: writeError, rolledBack };
}

// ————— Rescue copies (corrupted data is preserved before any recovery) —————

export interface RescueCopyResult {
  saved: boolean;
  key: string | null;
  error?: string;
}

/**
 * Preserves the exact raw corrupted value under a rescue key. Never overwrites
 * the primary key and never overwrites a different existing rescue copy.
 *
 * A candidate key is selected only after a successful read confirms it is
 * unused. A failed read is never treated as "empty": preservation aborts with
 * an error and writes nothing, so an earlier rescue copy can never be replaced
 * because a slot could not be inspected.
 */
export function preserveRescueCopy(
  raw: string,
  storageArg?: StorageLike,
  options?: { createCandidateSuffix?: () => string; maxCandidates?: number },
): RescueCopyResult {
  const storage = resolveStorage(storageArg);
  if (!storage) return { saved: false, key: null, error: "Local storage isn't available in this browser." };

  const base = safeGet(storage, CLUB_RESCUE_KEY);
  if (!base.ok) return { saved: false, key: null, error: base.error };
  if (base.raw === raw) return { saved: true, key: CLUB_RESCUE_KEY };

  const maxCandidates = Math.max(1, Math.floor(options?.maxCandidates ?? 10));
  const makeSuffix =
    options?.createCandidateSuffix ??
    (() => {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const token =
        typeof globalThis.crypto !== "undefined" && "randomUUID" in globalThis.crypto
          ? globalThis.crypto.randomUUID()
          : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      return `${stamp}-${token}`.replace(/[^A-Za-z0-9.-]/g, "-");
    });

  let key: string | null = null;
  if (base.raw === null) {
    // The base read above succeeded and returned null: a verified-unused slot.
    key = CLUB_RESCUE_KEY;
  } else {
    for (let attempt = 0; attempt < maxCandidates; attempt += 1) {
      const candidate = `${CLUB_RESCUE_KEY}.${makeSuffix()}`;
      const existing = safeGet(storage, candidate);
      if (!existing.ok) {
        // Unreadable is not empty. Abort before writing anywhere.
        return {
          saved: false,
          key: null,
          error: `Couldn't check whether rescue slot ${candidate} was free, so nothing was written. ${existing.error}`,
        };
      }
      if (existing.raw === null) {
        key = candidate;
        break;
      }
      // Occupied by a different rescue copy: try another verified-unused slot.
    }
    if (key === null) {
      return {
        saved: false,
        key: null,
        error: `Couldn't find an unused rescue slot after ${maxCandidates} attempt(s), so no existing rescue copy was overwritten.`,
      };
    }
  }

  try {
    storage.setItem(key, raw);
  } catch (error) {
    return { saved: false, key: null, error: errorText(error) };
  }
  const readBack = safeGet(storage, key);
  if (!readBack.ok) {
    return {
      saved: false,
      key: null,
      error: `The rescue copy at ${key} could not be verified after writing. ${readBack.error}`,
    };
  }
  if (readBack.raw !== raw) {
    return { saved: false, key: null, error: `The rescue copy at ${key} could not be verified after writing.` };
  }
  return { saved: true, key };
}

// ————— Loading the club database —————

export type ClubLoadResult =
  | {
      status: "ok";
      db: ClubDatabase;
      source: "stored" | "new";
      persisted: boolean;
      warning?: string;
    }
  | {
      status: "corrupt";
      raw: string;
      issues: string[];
      rescueKey: string | null;
      rescueSaved: boolean;
      rescueError?: string;
    }
  | {
      status: "unsupported";
      schemaVersion: number;
      raw: string;
    }
  | {
      status: "unavailable";
      error: string;
    };

function corruptState(storage: StorageLike, raw: string, issues: string[]): ClubLoadResult {
  const rescue = preserveRescueCopy(raw, storage);
  return {
    status: "corrupt",
    raw,
    issues,
    rescueKey: rescue.key,
    rescueSaved: rescue.saved,
    rescueError: rescue.error,
  };
}

function isValidatedDocument(parsed: unknown): ValidationIssue[] {
  return validateClubDatabase(parsed, { verifyHistoryContinuity: true });
}

/**
 * Loads the single versioned club document.
 * - Missing document: creates and persists a fresh, completely empty database.
 * - Invalid document: leaves it untouched and preserves a rescue copy; the
 *   caller must show a recovery screen rather than silently using empty data.
 * - Newer schema: refuses to touch it.
 */
export function loadClubState(storageArg?: StorageLike, now: string = new Date().toISOString()): ClubLoadResult {
  const storage = resolveStorage(storageArg);
  if (!storage) return { status: "unavailable", error: "Local storage isn't available in this browser." };

  const current = safeGet(storage, CLUB_DB_KEY);
  if (!current.ok) return { status: "unavailable", error: current.error };

  if (current.raw === null) {
    const db = createEmptyClubDatabase(now);
    const saved = writeClubDatabase(db, storage);
    if (saved.ok) return { status: "ok", db, source: "new", persisted: true };
    return {
      status: "ok",
      db,
      source: "new",
      persisted: false,
      warning: `The new empty club database could not be saved yet. ${saved.error}`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(current.raw);
  } catch {
    return corruptState(storage, current.raw, ["The stored club database is not valid JSON."]);
  }

  if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
    const version = (parsed as Record<string, unknown>).schemaVersion;
    if (typeof version === "number" && Number.isInteger(version) && version > CLUB_SCHEMA_VERSION) {
      return { status: "unsupported", schemaVersion: version, raw: current.raw };
    }
    if (version === 2) {
      // Versioned migration on a validated in-memory copy, then one verified write.
      const migrated = migrateIfNeeded(parsed);
      if (!migrated.ok) {
        return corruptState(
          storage,
          current.raw,
          migrated.issues.map((issue) => (issue.path ? `${issue.path}: ${issue.message}` : issue.message)),
        );
      }
      const saved = writeClubDatabase(migrated.db, storage, { expectedRaw: current.raw });
      if (saved.ok) return { status: "ok", db: migrated.db, source: "stored", persisted: true };
      return {
        status: "ok",
        db: migrated.db,
        source: "stored",
        persisted: false,
        warning: `The club database was read and migrated in memory, but the migrated document could not be saved yet. The stored data is unchanged. ${saved.error}`,
      };
    }
  }

  const issues = isValidatedDocument(parsed);
  if (issues.length > 0) {
    return corruptState(
      storage,
      current.raw,
      issues.map((issue) => (issue.path ? `${issue.path}: ${issue.message}` : issue.message)),
    );
  }

  return { status: "ok", db: parsed as ClubDatabase, source: "stored", persisted: true };
}

/** Validates and saves the whole club database with read-back verification. */
export type SaveFailureCode = "concurrent-change" | "validation" | "storage";

export type SaveClubResult =
  | { ok: true }
  | { ok: false; error: string; code?: SaveFailureCode };

export interface SaveClubOptions {
  /**
   * Raw stored value the in-memory database was loaded from. When provided,
   * the write is refused if storage no longer contains exactly that value,
   * so a stale tab cannot overwrite a newer database.
   */
  expectedRaw?: string | null;
}

export const CONCURRENT_CHANGE_ERROR =
  "Another Dinkr tab changed the club database. Reload Dinkr before saving so the newer data isn't overwritten.";

export function saveClubDatabase(
  db: ClubDatabase,
  storageArg?: StorageLike,
  options?: SaveClubOptions,
): SaveClubResult {
  const storage = resolveStorage(storageArg);
  if (!storage) return { ok: false, error: "Local storage isn't available in this browser.", code: "storage" };
  return writeClubDatabase(db, storage, options);
}

function writeClubDatabase(
  db: ClubDatabase,
  storage: StorageLike,
  options?: SaveClubOptions,
): SaveClubResult {
  const issues = validateClubDatabase(db);
  if (issues.length > 0) {
    return {
      ok: false,
      code: "validation",
      error: `The club database is invalid and was not saved. ${describeIssues(issues)}`,
    };
  }
  const nextRaw = JSON.stringify(db);
  const before = safeGet(storage, CLUB_DB_KEY);
  if (!before.ok) return { ok: false, error: before.error, code: "storage" };
  if (options && "expectedRaw" in options && before.raw !== options.expectedRaw) {
    return { ok: false, error: CONCURRENT_CHANGE_ERROR, code: "concurrent-change" };
  }

  const result = replaceDocumentVerified(storage, CLUB_DB_KEY, nextRaw, before.raw, (raw) => {
    try {
      return validateClubDatabase(JSON.parse(raw)).length === 0;
    } catch {
      return false;
    }
  });

  if (!result.ok) {
    return {
      ok: false,
      code: "storage",
      error: result.rolledBack
        ? `The club database could not be saved. ${result.error} The previous data was kept.`
        : `The club database could not be saved. ${result.error} The previous state could not be restored automatically.`,
    };
  }
  return { ok: true };
}

export interface RecoveryResult {
  ok: boolean;
  db?: ClubDatabase;
  rescueKey?: string | null;
  error?: string;
}

/**
 * Destructive recovery path: requires the raw corrupted value to be preserved
 * in a rescue copy AND unchanged in the primary key before replacing it with a
 * fresh empty database. Verifies the write and rolls back on failure.
 */
export function recoverToEmptyClubDatabase(
  expectedRaw: string,
  storageArg?: StorageLike,
  now: string = new Date().toISOString(),
): RecoveryResult {
  const storage = resolveStorage(storageArg);
  if (!storage) return { ok: false, error: "Local storage isn't available in this browser." };

  const current = safeGet(storage, CLUB_DB_KEY);
  if (!current.ok) return { ok: false, error: current.error };
  if (current.raw !== expectedRaw) {
    return { ok: false, error: "The stored data changed on this device. Reload and review it before recovering." };
  }

  const rescue = preserveRescueCopy(expectedRaw, storage);
  if (!rescue.saved) {
    return {
      ok: false,
      error: `Couldn't preserve a rescue copy of the corrupted data, so it was left untouched. ${rescue.error ?? ""}`.trim(),
    };
  }

  const empty = createEmptyClubDatabase(now);
  const saved = writeClubDatabase(empty, storage);
  if (!saved.ok) return { ok: false, error: saved.error, rescueKey: rescue.key };
  return { ok: true, db: empty, rescueKey: rescue.key };
}

// ————— Format-2 club backup / restore —————

export interface ClubBackupV2 {
  app: "Dinkr";
  kind: "dinkr-backup";
  format: 2;
  schemaVersion: typeof CLUB_SCHEMA_VERSION;
  exportedAt: string;
  payload: ClubDatabase;
}

export type ClubBackupCheck =
  | { ok: true; backup: ClubBackupV2; migratedFrom?: number }
  | { ok: false; error: string; legacyFormat?: boolean };

function validateBackupObject(parsed: unknown): ClubBackupCheck {
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { ok: false, error: "That isn't a Dinkr backup file. Nothing was changed." };
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.app !== "Dinkr" || obj.kind !== "dinkr-backup") {
    return { ok: false, error: "That isn't a Dinkr backup file. Nothing was changed." };
  }
  if (obj.format === 1) {
    return { ok: false, error: LEGACY_FORMAT_ERROR, legacyFormat: true };
  }
  if (obj.format !== 2) {
    return {
      ok: false,
      error: `Backup format version ${String(obj.format)} isn't supported by this version of Dinkr. Nothing was changed.`,
    };
  }
  if (typeof obj.exportedAt !== "string" || Number.isNaN(Date.parse(obj.exportedAt))) {
    return { ok: false, error: "The backup envelope is missing a valid export timestamp. Nothing was changed." };
  }
  if (typeof obj.payload !== "object" || obj.payload === null || Array.isArray(obj.payload)) {
    return { ok: false, error: "The backup file is missing its club database payload. Nothing was changed." };
  }
  if (obj.schemaVersion !== CLUB_SCHEMA_VERSION) {
    if (obj.schemaVersion === 2) {
      // Explicitly selected older backup: migrate the in-memory copy only.
      const migrated = migrateIfNeeded(obj.payload);
      if (!migrated.ok) {
        return {
          ok: false,
          error: `The schema-2 club database inside this backup cannot be migrated safely, so nothing was changed. ${describeIssues(migrated.issues)}`,
        };
      }
      return {
        ok: true,
        migratedFrom: 2,
        backup: { ...(obj as unknown as ClubBackupV2), schemaVersion: CLUB_SCHEMA_VERSION, payload: migrated.db },
      };
    }
    const version = typeof obj.schemaVersion === "number" ? obj.schemaVersion : String(obj.schemaVersion);
    return {
      ok: false,
      error: `This backup uses database schema version ${version}; this app reads schema version ${CLUB_SCHEMA_VERSION}. Nothing was changed.`,
    };
  }
  const issues = validateClubDatabase(obj.payload, { verifyHistoryContinuity: true });
  if (issues.length > 0) {
    return {
      ok: false,
      error: `The club database inside this backup is damaged, so nothing was changed. ${describeIssues(issues)}`,
    };
  }
  return { ok: true, backup: obj as unknown as ClubBackupV2 };
}

/** Read-only validation of a backup file's text. Never writes to storage. */
export function validateClubBackup(text: string): ClubBackupCheck {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: "That file isn't readable as a Dinkr backup (not valid JSON). Nothing was changed." };
  }
  return validateBackupObject(parsed);
}

export function createClubBackup(db: ClubDatabase, exportedAt: string = new Date().toISOString()): ClubBackupV2 {
  const issues = validateClubDatabase(db, { verifyHistoryContinuity: true });
  if (issues.length > 0) {
    throw new Error(`Cannot create a backup from an invalid club database. ${describeIssues(issues)}`);
  }
  // A JSON clone guarantees the exported payload cannot be mutated through
  // later state updates and that every record is serializable.
  const payload = JSON.parse(JSON.stringify(db)) as ClubDatabase;
  return {
    app: "Dinkr",
    kind: "dinkr-backup",
    format: 2,
    schemaVersion: CLUB_SCHEMA_VERSION,
    exportedAt,
    payload,
  };
}

export interface ClubBackupSummary {
  exportedAt: string;
  exportedAtLabel: string;
  counts: {
    players: number;
    venues: number;
    courts: number;
    openPlaySessions: number;
    matches: number;
    liveMatchSnapshots: number;
    ratingApplications: number;
    events: number;
    tournaments: number;
    tournamentSnapshots: number;
    activityLog: number;
  };
  parts: string[];
  isEmpty: boolean;
}

export function summarizeClubBackup(backup: ClubBackupV2): ClubBackupSummary {
  const payload = backup.payload;
  const counts = {
    players: payload.players.length,
    venues: payload.venues.length,
    courts: payload.courts.length,
    openPlaySessions: payload.openPlaySessions.length,
    matches: payload.matches.length,
    liveMatchSnapshots: payload.liveMatchSnapshots.length,
    ratingApplications: payload.ratingApplications.length,
    events: payload.events.length,
    tournaments: payload.tournaments.length,
    tournamentSnapshots: payload.tournamentSnapshots.length,
    activityLog: payload.activityLog.length,
  };
  const parts: string[] = [];
  if (counts.players > 0) parts.push(`${counts.players} player${counts.players === 1 ? "" : "s"}`);
  if (counts.venues > 0) parts.push(`${counts.venues} venue${counts.venues === 1 ? "" : "s"}`);
  if (counts.courts > 0) parts.push(`${counts.courts} court${counts.courts === 1 ? "" : "s"}`);
  if (counts.openPlaySessions > 0) {
    parts.push(`${counts.openPlaySessions} Open Play session${counts.openPlaySessions === 1 ? "" : "s"}`);
  }
  if (counts.matches > 0) parts.push(`${counts.matches} match${counts.matches === 1 ? "es" : ""}`);
  if (counts.liveMatchSnapshots > 0) {
    parts.push(`${counts.liveMatchSnapshots} live match snapshot${counts.liveMatchSnapshots === 1 ? "" : "s"}`);
  }
  if (counts.ratingApplications > 0) {
    parts.push(`${counts.ratingApplications} rating ledger entr${counts.ratingApplications === 1 ? "y" : "ies"}`);
  }
  if (counts.events > 0) parts.push(`${counts.events} event${counts.events === 1 ? "" : "s"}`);
  if (counts.tournaments > 0) parts.push(`${counts.tournaments} tournament${counts.tournaments === 1 ? "" : "s"}`);
  if (counts.activityLog > 0) parts.push(`${counts.activityLog} activity entr${counts.activityLog === 1 ? "y" : "ies"}`);

  const isEmpty =
    counts.players === 0 &&
    counts.venues === 0 &&
    counts.courts === 0 &&
    counts.openPlaySessions === 0 &&
    counts.matches === 0 &&
    counts.liveMatchSnapshots === 0 &&
    counts.ratingApplications === 0 &&
    counts.events === 0 &&
    counts.tournaments === 0 &&
    counts.tournamentSnapshots === 0 &&
    counts.activityLog === 0;

  const date = new Date(backup.exportedAt);
  return {
    exportedAt: backup.exportedAt,
    exportedAtLabel: Number.isNaN(date.getTime()) ? backup.exportedAt : date.toLocaleString(),
    counts,
    parts,
    isEmpty,
  };
}

export const RESTORE_SAFETY_PENDING_PREFIX = `${RESTORE_SAFETY_KEY}.pending.`;

export interface RestoreSafetyCopy {
  createdAt: string;
  key: string;
  existed: boolean;
  raw: string | null;
}

/**
 * Outcome of applying a backup. `safetyCopyKept` means a *verified* copy of
 * the exact pre-restore primary document exists on this device — either at
 * the canonical safety key (`safetyCopyKey === RESTORE_SAFETY_KEY` when
 * `safetyCopyPublished`) or at a preserved staging key. `primaryState`
 * describes the canonical club document, never an inference:
 * - "unchanged": the primary document was not replaced;
 * - "replaced": the restore succeeded and was read back verified;
 * - "rolled-back": replacement failed and the exact previous raw was restored+verified;
 * - "uncertain": rollback could not be confirmed, so no claim is made.
 */
export interface ApplyBackupResult {
  ok: boolean;
  error?: string;
  db?: ClubDatabase;
  safetyCopyKept: boolean;
  rolledBack?: boolean;
  safetyCopyKey?: string | null;
  safetyCopyPublished?: boolean;
  primaryState?: "unchanged" | "replaced" | "rolled-back" | "uncertain";
}

function safetyEnvelopeMatches(raw: string, expectedRaw: string | null): boolean {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return false;
    if (parsed.key !== CLUB_DB_KEY) return false;
    if (parsed.existed !== (expectedRaw !== null)) return false;
    if (parsed.raw !== expectedRaw) return false;
    if (typeof parsed.createdAt !== "string" || Number.isNaN(Date.parse(parsed.createdAt))) return false;
    return true;
  } catch {
    return false;
  }
}

/** Writes a brand-new key and verifies it. Caller must have confirmed the key is unused. */
function writeNewKeyVerified(
  storage: StorageLike,
  key: string,
  value: string,
  verify?: (raw: string) => boolean,
): { ok: true } | { ok: false; error: string } {
  try {
    storage.setItem(key, value);
  } catch (error) {
    return { ok: false, error: errorText(error) };
  }
  const readBack = safeGet(storage, key);
  if (!readBack.ok) return { ok: false, error: `The copy at ${key} could not be verified after writing. ${readBack.error}` };
  if (readBack.raw !== value || (verify && !verify(value))) {
    return { ok: false, error: `The copy at ${key} could not be verified after writing.` };
  }
  return { ok: true };
}

/**
 * Applies a previously validated format-2 backup as a staged transaction:
 * 1. Re-validates envelope and payload without changing anything.
 * 2. Reads the exact current raw document and the previous safety copy.
 * 3. Writes and fully verifies a NEW safety copy at a unique staging key,
 *    leaving the previous canonical safety copy untouched.
 * 4. Publishes the verified copy to the canonical safety key (with rollback
 *    of that key to the previous safety copy on failure) and re-verifies it.
 *    The previous safety copy is replaced only at this point.
 * 5. Only then replaces the single club document, reads it back, and validates it.
 * 6. On any replacement failure restores the exact previous raw value and
 *    reports the actual state (no multi-key atomicity is claimed).
 * A verified staging copy is never deleted when publication fails.
 */
export function applyClubBackup(
  backup: ClubBackupV2,
  storageArg?: StorageLike,
  options?: { createStagingSuffix?: () => string; maxStagingCandidates?: number },
): ApplyBackupResult {
  const check = validateBackupObject(backup);
  if (!check.ok) return { ok: false, error: check.error, safetyCopyKept: false, safetyCopyKey: null, primaryState: "unchanged" };

  const storage = resolveStorage(storageArg);
  if (!storage) {
    return {
      ok: false,
      error: "Local storage isn't available in this browser.",
      safetyCopyKept: false,
      safetyCopyKey: null,
      primaryState: "unchanged",
    };
  }

  const before = safeGet(storage, CLUB_DB_KEY);
  if (!before.ok) {
    return { ok: false, error: before.error, safetyCopyKept: false, safetyCopyKey: null, primaryState: "unchanged" };
  }

  const previousSafety = safeGet(storage, RESTORE_SAFETY_KEY);
  if (!previousSafety.ok) {
    return {
      ok: false,
      error: `Couldn't read the existing safety copy, so the restore was stopped before changing anything. Your current club database is unchanged. ${previousSafety.error}`,
      safetyCopyKept: false,
      safetyCopyKey: null,
      safetyCopyPublished: false,
      primaryState: "unchanged",
    };
  }

  const safety: RestoreSafetyCopy = {
    createdAt: new Date().toISOString(),
    key: CLUB_DB_KEY,
    existed: before.raw !== null,
    raw: before.raw,
  };
  const safetyRaw = JSON.stringify(safety);

  // Stage the new safety copy at a verified-unused key. The previous canonical
  // safety copy is not touched in this phase.
  const maxCandidates = Math.max(1, Math.floor(options?.maxStagingCandidates ?? 10));
  const makeSuffix =
    options?.createStagingSuffix ??
    (() => {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const token =
        typeof globalThis.crypto !== "undefined" && "randomUUID" in globalThis.crypto
          ? globalThis.crypto.randomUUID()
          : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      return `${stamp}-${token}`.replace(/[^A-Za-z0-9.-]/g, "-");
    });

  let stagingKey: string | null = null;
  for (let attempt = 0; attempt < maxCandidates; attempt += 1) {
    const candidate = `${RESTORE_SAFETY_PENDING_PREFIX}${makeSuffix()}`;
    const existing = safeGet(storage, candidate);
    if (!existing.ok) {
      return {
        ok: false,
        error: `Couldn't check whether a staging safety slot was free, so the restore was stopped. Your current club database and previous safety copy were not changed. ${existing.error}`,
        safetyCopyKept: false,
        safetyCopyKey: null,
        safetyCopyPublished: false,
        primaryState: "unchanged",
      };
    }
    if (existing.raw === null) {
      stagingKey = candidate;
      break;
    }
  }
  if (stagingKey === null) {
    return {
      ok: false,
      error: "Couldn't find an unused staging slot for the safety copy, so the restore was stopped. Your current club database and previous safety copy were not changed.",
      safetyCopyKept: false,
      safetyCopyKey: null,
      safetyCopyPublished: false,
      primaryState: "unchanged",
    };
  }

  const staged = writeNewKeyVerified(storage, stagingKey, safetyRaw, (raw) => safetyEnvelopeMatches(raw, before.raw));
  if (!staged.ok) {
    return {
      ok: false,
      error: `A safety copy of your current database could not be created and verified, so the restore was stopped. Your current club database is unchanged and your previous safety copy was not replaced. Unverified staging copy (if any) was left at ${stagingKey}. ${staged.error}`,
      safetyCopyKept: false,
      safetyCopyKey: null,
      safetyCopyPublished: false,
      primaryState: "unchanged",
    };
  }

  // The primary document must still be the exact value we are about to protect.
  const stillBeforePublish = safeGet(storage, CLUB_DB_KEY);
  if (!stillBeforePublish.ok) {
    return {
      ok: false,
      error: `Couldn't re-read the club database before publishing the safety copy, so the restore was stopped. This restore did not change the club database. A verified safety copy of the database as it was when this restore started is kept at ${stagingKey}; your previous safety copy was not replaced. ${stillBeforePublish.error}`,
      safetyCopyKept: true,
      safetyCopyKey: stagingKey,
      safetyCopyPublished: false,
      primaryState: "unchanged",
    };
  }
  if (stillBeforePublish.raw !== before.raw) {
    return {
      ok: false,
      error: `The club database changed on this device while the restore was being prepared, so the restore was stopped before replacing it. A verified safety copy of the database as it was when this restore started is kept at ${stagingKey}; your previous safety copy was not replaced. Review the current database and try the restore again.`,
      safetyCopyKept: true,
      safetyCopyKey: stagingKey,
      safetyCopyPublished: false,
      primaryState: "unchanged",
    };
  }

  // Publish to the canonical key. On failure replaceDocumentVerified restores
  // the exact previous canonical safety value (or its absence) and verifies it;
  // the verified staging copy is preserved regardless.
  const published = replaceDocumentVerified(storage, RESTORE_SAFETY_KEY, safetyRaw, previousSafety.raw, (raw) =>
    safetyEnvelopeMatches(raw, before.raw),
  );
  if (!published.ok) {
    return {
      ok: false,
      error: published.rolledBack
        ? `The verified safety copy could not be published to the usual safety slot, so the restore was stopped. Your current club database is unchanged and your previous safety copy was kept; the new verified safety copy is also kept at ${stagingKey}. ${published.error}`
        : `The safety copy could not be published as verified, so the restore was stopped. Your current club database is unchanged. A verified copy of the pre-restore database is kept at ${stagingKey}, and the usual safety slot could not be restored automatically. ${published.error}`,
      safetyCopyKept: true,
      safetyCopyKey: stagingKey,
      safetyCopyPublished: false,
      primaryState: "unchanged",
      rolledBack: published.rolledBack,
    };
  }
  // Published and verified: the staging duplicate is now optional. Its removal
  // is best-effort and never fails an otherwise-safe restore.
  try {
    storage.removeItem(stagingKey);
    // Ignore a leftover duplicate; the canonical copy is the verified one.
    void safeGet(storage, stagingKey);
  } catch {
    // Leave the duplicate in place rather than risking a verified copy.
  }

  const stillBeforeReplace = safeGet(storage, CLUB_DB_KEY);
  if (!stillBeforeReplace.ok) {
    return {
      ok: false,
      error: `Couldn't re-read the club database before replacing it, so the restore was stopped. This restore did not change the club database. The safety copy at ${RESTORE_SAFETY_KEY} holds the database as it was when this restore started. ${stillBeforeReplace.error}`,
      safetyCopyKept: true,
      safetyCopyKey: RESTORE_SAFETY_KEY,
      safetyCopyPublished: true,
      primaryState: "unchanged",
    };
  }
  if (stillBeforeReplace.raw !== before.raw) {
    return {
      ok: false,
      error: `The club database changed on this device while the restore was being prepared, so the restore was stopped before replacing it. The safety copy at ${RESTORE_SAFETY_KEY} holds the database as it was when this restore started. Review the current database and try the restore again.`,
      safetyCopyKept: true,
      safetyCopyKey: RESTORE_SAFETY_KEY,
      safetyCopyPublished: true,
      primaryState: "unchanged",
    };
  }

  const nextRaw = JSON.stringify(check.backup.payload);
  const replaced = replaceDocumentVerified(storage, CLUB_DB_KEY, nextRaw, before.raw, (raw) => {
    try {
      const parsed = JSON.parse(raw);
      return validateClubDatabase(parsed).length === 0;
    } catch {
      return false;
    }
  });

  if (!replaced.ok) {
    return {
      ok: false,
      error: replaced.rolledBack
        ? "The restore failed. Your previous club database was put back completely, and a verified safety copy of it is kept on this device."
        : "The restore failed and the previous club database could not be restored automatically. A verified safety copy of the previous database is kept on this device so it can be recovered.",
      safetyCopyKept: true,
      safetyCopyKey: RESTORE_SAFETY_KEY,
      safetyCopyPublished: true,
      primaryState: replaced.rolledBack ? "rolled-back" : "uncertain",
      rolledBack: replaced.rolledBack,
    };
  }

  // Publish the exact saved result (read back from storage, not the input).
  const saved = safeGet(storage, CLUB_DB_KEY);
  if (!saved.ok || saved.raw !== nextRaw) {
    const rolledBack = restoreRaw(storage, CLUB_DB_KEY, before.raw);
    return {
      ok: false,
      error: rolledBack
        ? "The restore could not be verified. Your previous club database was put back completely, and a verified safety copy of it is kept on this device."
        : "The restore could not be verified and automatic rollback was incomplete. A verified safety copy of the previous database is kept on this device so it can be recovered.",
      safetyCopyKept: true,
      safetyCopyKey: RESTORE_SAFETY_KEY,
      safetyCopyPublished: true,
      primaryState: rolledBack ? "rolled-back" : "uncertain",
      rolledBack,
    };
  }
  const db = JSON.parse(saved.raw) as ClubDatabase;
  return { ok: true, db, safetyCopyKept: true, safetyCopyKey: RESTORE_SAFETY_KEY, safetyCopyPublished: true, primaryState: "replaced" };
}
