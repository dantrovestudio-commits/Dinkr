import type { GameResult, MatchConfig, RecordedMatch, TeamId } from "./data";

/**
 * Storage helpers for Dinkr.
 *
 * Existing keys (never changed by this module):
 *   dinkr.history.v1 · dinkr.rsvps.v1 · dinkr.stats.v1
 *
 * New key for an unfinished live match:
 *   dinkr.live.v1
 */

export const LIVE_KEY = "dinkr.live.v1";

// ————— Safe JSON helpers (never throw, never crash the app) —————
export function readJSON<T = unknown>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function writeJSON(key: string, value: unknown): boolean {
  try {
    const raw = JSON.stringify(value);
    localStorage.setItem(key, raw);
    // Verify by reading it back before reporting success.
    return localStorage.getItem(key) === raw;
  } catch {
    return false;
  }
}

// ————— Live match snapshot types (full match state) —————
export interface LiveFeedItem {
  id: string;
  kind: "point" | "fault" | "sideout" | "serve" | "game" | "info";
  team?: TeamId;
  title: string;
  sub: string;
  time: string;
}

export interface LiveCore {
  a: number;
  b: number;
  serving: TeamId;
  serverNum: 1 | 2;
  gamesWonA: number;
  gamesWonB: number;
  gameResults: GameResult[];
  momentum: TeamId[];
  log: LiveFeedItem[];
  rallies: number;
  longestRally: number;
  totalShots: number;
  faultsA: number;
  faultsB: number;
  mvpPoints: Record<string, number>;
}

export interface StoredLiveMatch {
  version: 1;
  savedAt: number;
  config: MatchConfig;
  startScore?: { a: number; b: number };
  core: LiveCore;
  history: LiveCore[];
  shots: number;
  elapsed: number;
  paused: boolean;
  pendingWinner: TeamId | null;
  matchWinner: TeamId | null;
  endedEarly: boolean;
  timeouts: { A: number; B: number };
  recorded: boolean;
}

export type LiveMatchInput = Omit<StoredLiveMatch, "version" | "savedAt">;

// ————— Shape checks (a damaged value is never treated as a match) —————
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isTeam = (v: unknown): v is TeamId => v === "A" || v === "B";

function isConfig(v: unknown): v is MatchConfig {
  if (!isObj(v)) return false;
  return (
    (v.format === "singles" || v.format === "doubles") &&
    isStr(v.teamAName) && isStr(v.teamBName) &&
    Array.isArray(v.playersA) && v.playersA.every(isStr) &&
    Array.isArray(v.playersB) && v.playersB.every(isStr) &&
    isStr(v.court) && isNum(v.target) && v.target > 0 &&
    typeof v.winBy2 === "boolean" && isTeam(v.firstServer)
  );
}

function isGameResult(v: unknown): v is GameResult {
  return isObj(v) && isNum(v.a) && isNum(v.b) && isTeam(v.winner);
}

function isFeedItem(v: unknown): v is LiveFeedItem {
  return (
    isObj(v) && isStr(v.id) &&
    ["point", "fault", "sideout", "serve", "game", "info"].includes(v.kind as string) &&
    isStr(v.title) && isStr(v.sub) && isStr(v.time)
  );
}

function isCore(v: unknown): v is LiveCore {
  if (!isObj(v)) return false;
  return (
    isNum(v.a) && isNum(v.b) && isTeam(v.serving) && (v.serverNum === 1 || v.serverNum === 2) &&
    isNum(v.gamesWonA) && isNum(v.gamesWonB) &&
    Array.isArray(v.gameResults) && v.gameResults.every(isGameResult) &&
    Array.isArray(v.momentum) && v.momentum.every(isTeam) &&
    Array.isArray(v.log) && v.log.every(isFeedItem) &&
    isNum(v.rallies) && isNum(v.longestRally) && isNum(v.totalShots) &&
    isNum(v.faultsA) && isNum(v.faultsB) &&
    isObj(v.mvpPoints) && Object.values(v.mvpPoints).every(isNum)
  );
}

// ————— Live match read / write / clear —————
export function loadLiveMatch(): StoredLiveMatch | null {
  return parseLiveMatch(readJSON<unknown>(LIVE_KEY));
}

function parseLiveMatch(v: unknown): StoredLiveMatch | null {
  if (!isObj(v) || v.version !== 1 || !isConfig(v.config) || !isCore(v.core)) return null;
  if (!Array.isArray(v.history) || !v.history.every(isCore)) return null;
  return {
    version: 1,
    savedAt: isNum(v.savedAt) ? v.savedAt : 0,
    config: v.config,
    startScore:
      isObj(v.startScore) && isNum(v.startScore.a) && isNum(v.startScore.b)
        ? { a: v.startScore.a, b: v.startScore.b }
        : undefined,
    core: v.core,
    history: v.history,
    shots: isNum(v.shots) ? v.shots : 8,
    elapsed: isNum(v.elapsed) ? v.elapsed : 0,
    paused: v.paused === true,
    pendingWinner: isTeam(v.pendingWinner) ? v.pendingWinner : null,
    matchWinner: isTeam(v.matchWinner) ? v.matchWinner : null,
    endedEarly: v.endedEarly === true,
    timeouts:
      isObj(v.timeouts) && isNum(v.timeouts.A) && isNum(v.timeouts.B)
        ? { A: v.timeouts.A, B: v.timeouts.B }
        : { A: 0, B: 0 },
    recorded: v.recorded === true,
  };
}

export function hasLiveMatchRaw(): boolean {
  try {
    return localStorage.getItem(LIVE_KEY) !== null;
  } catch {
    return false;
  }
}

export function saveLiveMatch(input: LiveMatchInput): boolean {
  return writeJSON(LIVE_KEY, { ...input, version: 1, savedAt: Date.now() });
}

export function clearLiveMatch(): boolean {
  try {
    localStorage.removeItem(LIVE_KEY);
    return localStorage.getItem(LIVE_KEY) === null;
  } catch {
    return false;
  }
}

// ————— Hardened loading for the app's existing data —————
export interface SavedStats {
  rating: number;
  winRate: number;
  sessions: number;
  streak: number;
  wins: number;
  losses: number;
}

function isRecordedMatch(v: unknown): v is RecordedMatch {
  return (
    isObj(v) && isStr(v.id) && isStr(v.opponent) && isStr(v.opponentShort) &&
    isStr(v.meta) && isStr(v.detail) && isStr(v.gamesLabel) && isStr(v.dateLabel) &&
    isNum(v.a) && isNum(v.b) && isTeam(v.winner) &&
    typeof v.completed === "boolean" && isStr(v.color)
  );
}

export function isHistoryData(v: unknown): v is RecordedMatch[] {
  return Array.isArray(v) && v.every(isRecordedMatch);
}

export function isStatsData(v: unknown): v is SavedStats {
  return (
    isObj(v) &&
    isNum(v.rating) && isNum(v.winRate) && isNum(v.sessions) &&
    isNum(v.streak) && isNum(v.wins) && isNum(v.losses)
  );
}

export function isRsvpsData(v: unknown): v is Record<string, boolean> {
  return isObj(v) && Object.values(v).every((x) => typeof x === "boolean");
}

const RESCUE_PREFIX = "dinkr.unreadable.";

/**
 * Reads a stored value and checks its shape first. If the stored value is
 * damaged, it is kept under a rescue key instead of being silently lost.
 */
export function loadChecked<T>(key: string, isValid: (v: unknown) => v is T, fallback: () => T): T {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    return fallback();
  }
  if (raw === null) return fallback();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = undefined;
  }
  if (isValid(parsed)) return parsed;
  try {
    if (localStorage.getItem(RESCUE_PREFIX + key) === null) localStorage.setItem(RESCUE_PREFIX + key, raw);
  } catch {
    // Rescue is best effort; never crash the app.
  }
  return fallback();
}

// ————— Backup / restore (Export & Import) —————
export const IMPORT_BACKUP_KEY = "dinkr.import-backup.v1";
export const APP_DATA_KEYS = [
  "dinkr.history.v1",
  "dinkr.rsvps.v1",
  "dinkr.stats.v1",
  "dinkr.live.v1",
] as const;
export type AppDataKey = (typeof APP_DATA_KEYS)[number];

export interface BackupFile {
  app: "Dinkr";
  kind: "dinkr-backup";
  format: 1;
  exportedAt: string;
  data: Partial<Record<AppDataKey, unknown>>;
}

export function createBackup(): BackupFile {
  const data: BackupFile["data"] = {};
  for (const key of APP_DATA_KEYS) {
    const value = readJSON(key);
    if (value !== null && value !== undefined) data[key] = value;
  }
  return { app: "Dinkr", kind: "dinkr-backup", format: 1, exportedAt: new Date().toISOString(), data };
}

export type BackupCheck = { ok: true; backup: BackupFile } | { ok: false; error: string };

export function validateBackup(text: string): BackupCheck {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: "That file isn't readable as a Dinkr backup (not valid JSON)." };
  }
  if (!isObj(parsed) || parsed.kind !== "dinkr-backup" || parsed.app !== "Dinkr") {
    return { ok: false, error: "That isn't a Dinkr backup file." };
  }
  if (parsed.format !== 1) {
    return { ok: false, error: `That backup version (${String(parsed.format)}) isn't supported by this Dinkr.` };
  }
  if (!isObj(parsed.data)) {
    return { ok: false, error: "The backup file is missing its data section." };
  }
  const data = parsed.data;
  let known = 0;
  for (const key of APP_DATA_KEYS) {
    if (!(key in data)) continue;
    known++;
    const v = data[key];
    if (key === "dinkr.history.v1" && !isHistoryData(v)) {
      return { ok: false, error: "The match history inside this backup is damaged, so nothing was changed." };
    }
    if (key === "dinkr.rsvps.v1" && !isRsvpsData(v)) {
      return { ok: false, error: "The RSVPs inside this backup are damaged, so nothing was changed." };
    }
    if (key === "dinkr.stats.v1" && !isStatsData(v)) {
      return { ok: false, error: "The rating/statistics inside this backup are damaged, so nothing was changed." };
    }
    if (key === "dinkr.live.v1" && parseLiveMatch(v) === null) {
      return { ok: false, error: "The unfinished match inside this backup is damaged, so nothing was changed." };
    }
  }
  if (known === 0) return { ok: false, error: "This backup doesn't contain any Dinkr data." };
  return { ok: true, backup: parsed as unknown as BackupFile };
}

export function describeBackup(b: BackupFile): string {
  const parts: string[] = [];
  const h = b.data["dinkr.history.v1"];
  if (Array.isArray(h)) parts.push(`${h.length} match${h.length === 1 ? "" : "es"} in history`);
  const s = b.data["dinkr.stats.v1"];
  if (isObj(s) && isNum(s.rating)) parts.push(`rating ${s.rating.toFixed(2)}`);
  const r = b.data["dinkr.rsvps.v1"];
  if (isObj(r)) {
    const n = Object.keys(r).length;
    if (n > 0) parts.push(`${n} RSVP${n === 1 ? "" : "s"}`);
  }
  if (b.data["dinkr.live.v1"]) parts.push("1 unfinished match");
  const d = new Date(b.exportedAt);
  if (b.exportedAt && !Number.isNaN(d.getTime())) parts.push(`saved ${d.toLocaleString()}`);
  return parts.join(" · ");
}

export interface ImportResult {
  ok: boolean;
  error?: string;
  restored: AppDataKey[];
  safetyCopyKept: boolean;
}

function snapshotAllRaw(): Partial<Record<AppDataKey, string>> | null {
  const out: Partial<Record<AppDataKey, string>> = {};
  try {
    for (const key of APP_DATA_KEYS) {
      const raw = localStorage.getItem(key);
      if (raw !== null) out[key] = raw;
    }
    return out;
  } catch {
    return null;
  }
}

function writeRawVerified(entries: Partial<Record<AppDataKey, string>>): boolean {
  try {
    for (const key of APP_DATA_KEYS) {
      if (!(key in entries)) continue;
      localStorage.setItem(key, entries[key]!);
      if (localStorage.getItem(key) !== entries[key]) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function restoreRaw(before: Partial<Record<AppDataKey, string>>): boolean {
  try {
    for (const key of APP_DATA_KEYS) {
      if (key in before) localStorage.setItem(key, before[key]!);
      else localStorage.removeItem(key);
    }
    for (const key of APP_DATA_KEYS) {
      if (localStorage.getItem(key) !== (before[key] ?? null)) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Validates nothing here (use validateBackup first). Saves a recoverable copy
 * of the current data, applies the backup, verifies every write, and puts the
 * original data back completely if anything goes wrong.
 */
export function applyBackup(backup: BackupFile): ImportResult {
  const keys = APP_DATA_KEYS.filter((k) => k in (backup.data ?? {}));
  if (keys.length === 0) return { ok: false, error: "This backup contains no Dinkr data.", restored: [], safetyCopyKept: false };

  const before = snapshotAllRaw();
  if (before === null) return { ok: false, error: "Storage isn't available in this browser.", restored: [], safetyCopyKept: false };

  if (!writeJSON(IMPORT_BACKUP_KEY, { createdAt: new Date().toISOString(), data: before })) {
    return { ok: false, error: "Couldn't create the safety copy, so nothing was changed.", restored: [], safetyCopyKept: false };
  }

  const next: Partial<Record<AppDataKey, string>> = {};
  for (const key of keys) next[key] = JSON.stringify(backup.data[key]);

  if (!writeRawVerified(next)) {
    return restoreRaw(before)
      ? { ok: false, error: "The restore failed. Your original data was put back completely.", restored: [], safetyCopyKept: true }
      : { ok: false, error: "The restore failed and the automatic rollback was incomplete. Your safety copy is kept.", restored: [], safetyCopyKept: true };
  }

  // The restored unfinished match must still be readable by the app.
  if ("dinkr.live.v1" in next && !loadLiveMatch()) {
    return restoreRaw(before)
      ? { ok: false, error: "The unfinished match in this file couldn't be read. Your original data was put back.", restored: [], safetyCopyKept: true }
      : { ok: false, error: "Restore failed and rollback was incomplete. Your safety copy is kept.", restored: [], safetyCopyKept: true };
  }

  return { ok: true, restored: keys, safetyCopyKept: true };
}
