/**
 * Cross-tab coordination for PWA updates (M-1).
 *
 * A new service worker waits until a tab sends `SKIP_WAITING`, and that
 * activation is global for the origin. Before any tab may send it, every fresh
 * tab lease must be idle and must have acknowledged the current update request.
 *
 * Records live under `dinkr.pwa.coord.v1.*` and are never club data, never
 * backed up, and never read by storage/domain modules.
 *
 * Safety model:
 * - Cross-tab leases decide when activation may be attempted.
 * - A tab's own busy state (match/restore) is an independent local guard:
 *   `controllerchange` never reloads a busy tab, whatever the leases say.
 * - Therefore an expired lease can unblock activation, but it is never treated
 *   as proof that a tab is safe to reload.
 */

export const COORD_PREFIX = "dinkr.pwa.coord.v1.";
export const TAB_KEY_PREFIX = `${COORD_PREFIX}tab.`;
export const REQUEST_KEY = `${COORD_PREFIX}request`;
export const ACTIVATION_KEY = `${COORD_PREFIX}activation`;
export const CHANNEL_NAME = "dinkr.pwa.coord.v1";

/**
 * A tab lease is fresh for 15 s. Tabs heartbeat every 5 s, so a lease survives
 * three missed beats: enough to tolerate a brief main-thread stall or ordinary
 * background throttling, while bounding how long a closed, crashed or frozen
 * tab can delay an update. Expiry only unblocks activation; every tab still
 * keeps its own no-reload guard.
 */
export const LEASE_TTL_MS = 15_000;
export const HEARTBEAT_MS = 5_000;

export const COORD_UNAVAILABLE =
  "Dinkr can't coordinate this update with its other tabs, so it was not applied automatically. Your work is kept. Close other Dinkr tabs or reload this tab when your work is saved.";

export interface CoordStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  key(index: number): string | null;
  readonly length: number;
}

export type CoordResult<T> = { ok: true; value: T } | { ok: false; error: string };

export interface TabLease {
  tabId: string;
  busy: boolean;
  reason: "match" | "restore" | null;
  workLabel: string | null;
  ackRequestId: string | null;
  updatedAt: number;
}

export interface UpdateRequest {
  id: string;
  tabId: string;
  requestedAt: number;
}

export interface ActivationClaim {
  claimId: string;
  requestId: string;
  tabId: string;
  at: number;
}

export interface BlockingTab {
  tabId: string;
  reason: "match" | "restore" | "pending";
  workLabel: string | null;
}

export interface CoordinatorState {
  phase: "idle" | "waiting" | "activating";
  blockers: BlockingTab[];
  /** A controller change happened while this tab had active work. */
  activatedWhileBusy: boolean;
  error: string | null;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isTabLease(value: unknown): value is TabLease {
  if (!isRecord(value)) return false;
  return (
    typeof value.tabId === "string" &&
    typeof value.busy === "boolean" &&
    (value.reason === null || value.reason === "match" || value.reason === "restore") &&
    (value.workLabel === null || typeof value.workLabel === "string") &&
    (value.ackRequestId === null || typeof value.ackRequestId === "string") &&
    typeof value.updatedAt === "number" &&
    Number.isFinite(value.updatedAt)
  );
}

function isUpdateRequest(value: unknown): value is UpdateRequest {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.tabId === "string" &&
    typeof value.requestedAt === "number" &&
    Number.isFinite(value.requestedAt)
  );
}

function isActivationClaim(value: unknown): value is ActivationClaim {
  return (
    isRecord(value) &&
    typeof value.claimId === "string" &&
    typeof value.requestId === "string" &&
    typeof value.tabId === "string" &&
    typeof value.at === "number" &&
    Number.isFinite(value.at)
  );
}

function readParsed<T>(
  storage: CoordStorage,
  key: string,
  isValid: (value: unknown) => value is T,
): CoordResult<T | null> {
  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch (error) {
    return { ok: false, error: `Couldn't read update coordination data. ${errorText(error)}` };
  }
  if (raw === null) return { ok: true, value: null };
  try {
    const parsed: unknown = JSON.parse(raw);
    return { ok: true, value: isValid(parsed) ? parsed : null };
  } catch {
    // A malformed record is never evidence that a tab is safe; it is simply
    // ignored and the tab's own local guard remains authoritative.
    return { ok: true, value: null };
  }
}

function writeVerified(storage: CoordStorage, key: string, value: string): CoordResult<void> {
  try {
    storage.setItem(key, value);
  } catch (error) {
    return { ok: false, error: `Couldn't save update coordination data. ${errorText(error)}` };
  }
  try {
    if (storage.getItem(key) !== value) {
      return { ok: false, error: "Update coordination data couldn't be verified after writing." };
    }
  } catch (error) {
    return { ok: false, error: `Couldn't verify update coordination data. ${errorText(error)}` };
  }
  return { ok: true, value: undefined };
}

function removeKey(storage: CoordStorage, key: string): CoordResult<void> {
  try {
    storage.removeItem(key);
  } catch (error) {
    return { ok: false, error: `Couldn't clear update coordination data. ${errorText(error)}` };
  }
  return { ok: true, value: undefined };
}

/** Fresh (non-expired) leases. An unreadable store is an error, not an empty list. */
export function readLeases(storage: CoordStorage, now: number): CoordResult<TabLease[]> {
  const keys: string[] = [];
  try {
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key !== null && key.startsWith(TAB_KEY_PREFIX)) keys.push(key);
    }
  } catch (error) {
    return { ok: false, error: `Couldn't inspect other Dinkr tabs. ${errorText(error)}` };
  }
  const leases: TabLease[] = [];
  for (const key of keys) {
    const read = readParsed(storage, key, isTabLease);
    if (!read.ok) return read;
    const lease = read.value;
    if (!lease) continue;
    if (now - lease.updatedAt > LEASE_TTL_MS) continue;
    leases.push(lease);
  }
  return { ok: true, value: leases };
}

/** Best-effort removal of expired leases. Never touches non-coordination keys. */
export function pruneStaleLeases(storage: CoordStorage, now: number): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key !== null && key.startsWith(TAB_KEY_PREFIX)) keys.push(key);
    }
    for (const key of keys) {
      const raw = storage.getItem(key);
      if (raw === null) continue;
      try {
        const parsed: unknown = JSON.parse(raw);
        if (isTabLease(parsed) && now - parsed.updatedAt > LEASE_TTL_MS) storage.removeItem(key);
      } catch {
        // Leave malformed records alone; they are ignored by readers.
      }
    }
  } catch {
    // Cleanup is optional; readers already ignore stale leases.
  }
}

export function readRequest(storage: CoordStorage): CoordResult<UpdateRequest | null> {
  return readParsed(storage, REQUEST_KEY, isUpdateRequest);
}

export function readActivation(storage: CoordStorage): CoordResult<ActivationClaim | null> {
  return readParsed(storage, ACTIVATION_KEY, isActivationClaim);
}

/** Removes the request only if it is still the one identified by `requestId`. */
export function clearRequest(storage: CoordStorage, requestId: string): CoordResult<void> {
  const current = readRequest(storage);
  if (!current.ok) return current;
  if (current.value?.id !== requestId) return { ok: true, value: undefined };
  return removeKey(storage, REQUEST_KEY);
}

/** Removes the activation claim only if it is still ours. */
export function clearActivation(storage: CoordStorage, claimId: string): CoordResult<void> {
  const current = readActivation(storage);
  if (!current.ok) return current;
  if (current.value?.claimId !== claimId) return { ok: true, value: undefined };
  return removeKey(storage, ACTIVATION_KEY);
}

/**
 * Tabs that still block activation: any other fresh tab that is busy, or that
 * has not acknowledged the current request yet.
 */
export function blockingTabs(leases: TabLease[], requestId: string, ownTabId: string): BlockingTab[] {
  return leases
    .filter((lease) => lease.tabId !== ownTabId && (lease.busy || lease.ackRequestId !== requestId))
    .map((lease) => ({
      tabId: lease.tabId,
      reason: lease.busy ? (lease.reason ?? "match") : "pending",
      workLabel: lease.workLabel,
    }));
}

/**
 * Best-effort single-flight claim. `SKIP_WAITING` is idempotent, so a rare
 * double send is harmless; the claim avoids duplicate work in normal use.
 */
export function claimActivation(
  storage: CoordStorage,
  requestId: string,
  tabId: string,
  now: number,
  createId: () => string,
): CoordResult<ActivationClaim | null> {
  const existing = readActivation(storage);
  if (!existing.ok) return existing;
  if (existing.value && now - existing.value.at <= LEASE_TTL_MS && existing.value.tabId !== tabId) {
    return { ok: true, value: null };
  }
  const claim: ActivationClaim = { claimId: createId(), requestId, tabId, at: now };
  const written = writeVerified(storage, ACTIVATION_KEY, JSON.stringify(claim));
  if (!written.ok) return written;
  const check = readActivation(storage);
  if (!check.ok) return check;
  if (check.value?.claimId !== claim.claimId) return { ok: true, value: null };
  return { ok: true, value: claim };
}

export interface UpdateCoordinatorOptions {
  storage: CoordStorage | null;
  now?: () => number;
  createId?: () => string;
  sendSkipWaiting: () => void;
  reload: () => void;
  onChange?: (state: CoordinatorState) => void;
}

function defaultCreateId(): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && "randomUUID" in cryptoObj) return cryptoObj.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Framework-free state machine behind the update banner. The React hook owns
 * timers, storage events and the service-worker registration; this class owns
 * the lease/request/activation protocol so it can be unit-tested deterministically.
 */
export class UpdateCoordinator {
  readonly tabId: string;
  private storage: CoordStorage | null;
  private now: () => number;
  private createId: () => string;
  private sendSkipWaiting: () => void;
  private reload: () => void;
  private onChange: ((state: CoordinatorState) => void) | undefined;
  private notify: (() => void) | null = null;
  private busy = false;  private reason: "match" | "restore" | null = null;
  private workLabel: string | null = null;
  private ackRequestId: string | null = null;
  private requestId: string | null = null;
  private claimId: string | null = null;
  private activating = false;
  private state: CoordinatorState = { phase: "idle", blockers: [], activatedWhileBusy: false, error: null };

  constructor(options: UpdateCoordinatorOptions) {
    this.storage = options.storage;
    this.now = options.now ?? (() => Date.now());
    this.createId = options.createId ?? defaultCreateId;
    this.sendSkipWaiting = options.sendSkipWaiting;
    this.reload = options.reload;
    this.onChange = options.onChange;
    this.tabId = this.createId();
  }

  setNotifier(notify: (() => void) | null): void {
    this.notify = notify;
  }

  /** The service-worker registration is created after the coordinator; wire it here. */
  setSender(sendSkipWaiting: () => void): void {
    this.sendSkipWaiting = sendSkipWaiting;
  }

  getState(): CoordinatorState {
    return { ...this.state, blockers: [...this.state.blockers] };
  }

  private publish(patch: Partial<CoordinatorState>): void {
    this.state = { ...this.state, ...patch };
    this.onChange?.(this.getState());
  }

  private fail(message: string): void {
    this.publish({ error: message });
  }

  private writeOwnLease(): CoordResult<void> {
    const storage = this.storage;
    if (!storage) return { ok: false, error: COORD_UNAVAILABLE };
    const lease: TabLease = {
      tabId: this.tabId,
      busy: this.busy,
      reason: this.reason,
      workLabel: this.workLabel,
      ackRequestId: this.ackRequestId,
      updatedAt: this.now(),
    };
    return writeVerified(storage, TAB_KEY_PREFIX + this.tabId, JSON.stringify(lease));
  }

  /** Registers this tab's lease and adopts any request already in flight. */
  mount(): void {
    if (!this.storage) {
      this.fail(COORD_UNAVAILABLE);
      return;
    }
    const request = readRequest(this.storage);
    if (!request.ok) {
      this.fail(request.error);
    } else if (request.value) {
      this.ackRequestId = request.value.id;
    }
    const wrote = this.writeOwnLease();
    if (!wrote.ok) {
      this.fail(wrote.error);
      return;
    }
    this.publish({ error: null });
    this.sync();
  }

  /** Releases this tab's lease (and any request it owns) on page hide/close. */
  unmount(): void {
    const storage = this.storage;
    if (!storage) return;
    if (this.requestId) clearRequest(storage, this.requestId);
    if (this.claimId) clearActivation(storage, this.claimId);
    this.requestId = null;
    this.claimId = null;
    this.activating = false;
    removeKey(storage, TAB_KEY_PREFIX + this.tabId);
    this.notify?.();
  }

  setBusy(busy: boolean, reason: "match" | "restore" | null, workLabel: string | null): void {
    const changed = this.busy !== busy || this.reason !== reason || this.workLabel !== workLabel;
    this.busy = busy;
    this.reason = reason;
    this.workLabel = workLabel;
    if (!changed) return;
    if (this.storage) {
      const wrote = this.writeOwnLease();
      if (!wrote.ok) this.fail(wrote.error);
      else this.notify?.();
    }
    if (this.requestId) this.maybeActivate();
  }

  heartbeat(): void {
    const storage = this.storage;
    if (!storage) return;
    pruneStaleLeases(storage, this.now());
    const request = readRequest(storage);
    if (!request.ok) {
      this.fail(request.error);
      return;
    }
    if (request.value) this.ackRequestId = request.value.id;
    const wrote = this.writeOwnLease();
    if (!wrote.ok) {
      this.fail(wrote.error);
      return;
    }
    this.sync();
  }

  /** Reconciles with records written by other tabs. */
  sync(): void {
    const storage = this.storage;
    if (!storage) {
      this.fail(COORD_UNAVAILABLE);
      return;
    }
    const request = readRequest(storage);
    if (!request.ok) {
      this.fail(request.error);
      return;
    }
    if (!request.value) {
      if (this.requestId) {
        this.requestId = null;
        this.activating = false;
        this.publish({ phase: "idle", blockers: [] });
      }
      return;
    }
    if (this.ackRequestId !== request.value.id) {
      this.ackRequestId = request.value.id;
      const wrote = this.writeOwnLease();
      if (!wrote.ok) {
        this.fail(wrote.error);
        return;
      }
    }
    if (this.requestId === request.value.id) {
      this.maybeActivate();
    } else if (this.requestId) {
      this.requestId = null;
      this.activating = false;
      this.publish({ phase: "idle", blockers: [] });
    }
  }

  requestUpdate(): void {
    const storage = this.storage;
    if (!storage) {
      this.fail(COORD_UNAVAILABLE);
      return;
    }
    const request: UpdateRequest = { id: this.createId(), tabId: this.tabId, requestedAt: this.now() };
    const wrote = writeVerified(storage, REQUEST_KEY, JSON.stringify(request));
    if (!wrote.ok) {
      this.fail(wrote.error);
      return;
    }
    this.requestId = request.id;
    this.ackRequestId = request.id;
    this.activating = false;
    const lease = this.writeOwnLease();
    if (!lease.ok) {
      this.fail(lease.error);
      return;
    }
    this.publish({ phase: "waiting", blockers: [], error: null });
    this.notify?.();
    this.maybeActivate();
  }

  cancelUpdate(): void {
    const storage = this.storage;
    if (storage) {
      if (this.requestId) clearRequest(storage, this.requestId);
      if (this.claimId) clearActivation(storage, this.claimId);
    }
    this.requestId = null;
    this.claimId = null;
    this.activating = false;
    this.publish({ phase: "idle", blockers: [] });
    this.notify?.();
  }

  /** Clears a reported coordination error and retries the pending request. */
  retry(): void {
    this.publish({ error: null });
    if (this.requestId) this.maybeActivate();
    else this.requestUpdate();
  }

  private maybeActivate(): void {
    const requestId = this.requestId;
    if (!requestId || this.activating) return;
    const storage = this.storage;
    if (!storage) {
      this.fail(COORD_UNAVAILABLE);
      return;
    }
    const request = readRequest(storage);
    if (!request.ok) {
      this.fail(request.error);
      return;
    }
    if (!request.value || request.value.id !== requestId) {
      this.requestId = null;
      this.publish({ phase: "idle", blockers: [] });
      return;
    }
    const leases = readLeases(storage, this.now());
    if (!leases.ok) {
      this.fail(leases.error);
      return;
    }
    const blockers = blockingTabs(leases.value, requestId, this.tabId);
    if (blockers.length > 0) {
      this.publish({ phase: "waiting", blockers, error: null });
      return;
    }
    const claim = claimActivation(storage, requestId, this.tabId, this.now(), this.createId);
    if (!claim.ok) {
      this.fail(claim.error);
      return;
    }
    if (!claim.value) {
      // Another tab claimed activation for this request. It is idempotent and
      // this tab will reload on `controllerchange`.
      this.publish({ phase: "activating", blockers: [], error: null });
      return;
    }
    this.claimId = claim.value.claimId;
    // Final re-check after claiming; a tab may have started work meanwhile.
    const reRequest = readRequest(storage);
    const reLeases = readLeases(storage, this.now());
    const reBlockers = reLeases.ok ? blockingTabs(reLeases.value, requestId, this.tabId) : [];
    if (!reRequest.ok || !reLeases.ok || reRequest.value?.id !== requestId || reBlockers.length > 0) {
      clearActivation(storage, this.claimId);
      this.claimId = null;
      if (!reRequest.ok) this.fail(reRequest.error);
      else if (!reLeases.ok) this.fail(reLeases.error);
      else this.publish({ phase: "waiting", blockers: reBlockers, error: null });
      return;
    }
    this.activating = true;
    this.publish({ phase: "activating", blockers: [], error: null });
    this.sendSkipWaiting();
    this.notify?.();
  }

  /**
   * Called on `controllerchange`. A busy tab is never reloaded here: it keeps
   * its work and gets an explicit reload action once it becomes safe.
   */
  controllerChanged(busy: boolean = this.busy): void {
    const storage = this.storage;
    if (storage) {
      if (this.requestId) clearRequest(storage, this.requestId);
      if (this.claimId) clearActivation(storage, this.claimId);
    }
    this.requestId = null;
    this.claimId = null;
    this.activating = false;
    if (busy) {
      this.publish({ phase: "idle", blockers: [], activatedWhileBusy: true, error: null });
    } else {
      this.publish({ phase: "idle", blockers: [], activatedWhileBusy: false, error: null });
      this.reload();
    }
  }

  reloadNow(): void {
    if (this.busy) return;
    this.reload();
  }

  /** The waiting worker disappeared without a controller change (e.g. redundant). */
  waitingGone(): void {
    const storage = this.storage;
    const hadRequest = this.requestId !== null;
    if (storage && this.requestId) clearRequest(storage, this.requestId);
    this.requestId = null;
    this.activating = false;
    if (!this.state.activatedWhileBusy && (hadRequest || this.state.phase !== "idle")) {
      this.publish({ phase: "idle", blockers: [] });
    }
  }
}
