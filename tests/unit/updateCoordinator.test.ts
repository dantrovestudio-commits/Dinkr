import { describe, expect, it, beforeEach } from 'vitest';
import {
  ACTIVATION_KEY,
  LEASE_TTL_MS,
  REQUEST_KEY,
  TAB_KEY_PREFIX,
  UpdateCoordinator,
  claimActivation,
  readRequest,
  type TabLease,
  type UpdateCoordinatorOptions,
} from '../../src/pwa/updateCoordinator';
import { createMemoryLocalStorage, type MemoryStorage } from './helpers/memoryLocalStorage';

let store: MemoryStorage;
let clock: number;
let idCounter: number;
let sends: string[];
let reloads: string[];
const coordinators: UpdateCoordinator[] = [];

beforeEach(() => {
  store = createMemoryLocalStorage();
  clock = 10_000;
  idCounter = 0;
  sends = [];
  reloads = [];
  coordinators.length = 0;
});

function make(overrides: Partial<UpdateCoordinatorOptions> = {}): UpdateCoordinator {
  const coordinator = new UpdateCoordinator({
    storage: store,
    now: () => clock,
    createId: () => `id-${++idCounter}`,
    sendSkipWaiting: () => sends.push('skip'),
    reload: () => reloads.push('reload'),
    ...overrides,
  });
  coordinators.push(coordinator);
  return coordinator;
}

function writeLease(tabId: string, overrides: Partial<TabLease> = {}): void {
  const lease: TabLease = {
    tabId,
    busy: false,
    reason: null,
    workLabel: null,
    ackRequestId: null,
    updatedAt: clock,
    ...overrides,
  };
  store.setItem(TAB_KEY_PREFIX + tabId, JSON.stringify(lease));
}

function currentRequestId(): string {
  const request = readRequest(store);
  if (!request.ok || !request.value) throw new Error('expected an update request');
  return request.value.id;
}

function ownLease(tabId: string): TabLease {
  return JSON.parse(store.getItem(TAB_KEY_PREFIX + tabId)!) as TabLease;
}

describe('UpdateCoordinator (M-1)', () => {
  it('blocks activation while another fresh tab is busy, then activates once it is idle and acked', () => {
    const a = make();
    a.mount();
    writeLease('other', { busy: true, reason: 'match', workLabel: 'match' });

    a.requestUpdate();
    expect(sends).toEqual([]);
    expect(a.getState().blockers).toEqual([{ tabId: 'other', reason: 'match', workLabel: 'match' }]);
    const requestId = currentRequestId();

    writeLease('other', { busy: true, reason: 'match', workLabel: 'match', ackRequestId: requestId });
    a.sync();
    expect(sends).toEqual([]);

    writeLease('other', { busy: false, ackRequestId: requestId });
    a.sync();
    expect(sends).toEqual(['skip']);
    expect(a.getState().phase).toBe('activating');
  });

  it('does not wait forever on a stale busy lease', () => {
    const a = make();
    a.mount();
    writeLease('frozen', { busy: true, reason: 'match', updatedAt: clock - LEASE_TTL_MS - 1 });
    a.requestUpdate();
    expect(sends).toEqual(['skip']);
  });

  it('waits for a fresh idle tab to acknowledge before activating', () => {
    const a = make();
    a.mount();
    writeLease('idle-unacked');
    a.requestUpdate();
    expect(sends).toEqual([]);
    expect(a.getState().blockers[0]?.reason).toBe('pending');

    writeLease('idle-unacked', { ackRequestId: currentRequestId() });
    a.sync();
    expect(sends).toEqual(['skip']);
  });

  it('fails closed and never activates when a lease cannot be read', () => {
    const a = make();
    a.mount();
    writeLease('other', { busy: true, reason: 'match' });
    store.failNextGetKey = TAB_KEY_PREFIX + 'other';
    a.requestUpdate();
    expect(sends).toEqual([]);
    expect(a.getState().error).toMatch(/Couldn't read update coordination data/);
  });

  it('fails closed when its own lease cannot be written', () => {
    const a = make();
    a.mount();
    writeLease('other', { busy: true, reason: 'match' });
    store.failNextSetKey = TAB_KEY_PREFIX + a.tabId;
    a.requestUpdate();
    expect(sends).toEqual([]);
    expect(a.getState().error).toBeTruthy();
  });

  it('reports coordination as unavailable when storage is missing', () => {
    const a = make({ storage: null });
    a.mount();
    a.requestUpdate();
    expect(sends).toEqual([]);
    expect(a.getState().error).toMatch(/can't coordinate this update/i);
  });

  it('cancels its own request but never another tab’s request', () => {
    const a = make();
    a.mount();
    writeLease('other', { busy: true, reason: 'match' });
    a.requestUpdate();
    a.cancelUpdate();
    expect(store.getItem(REQUEST_KEY)).toBeNull();
    expect(a.getState().phase).toBe('idle');

    const otherRequest = { id: 'other-request', tabId: 'other', requestedAt: clock };
    store.setItem(REQUEST_KEY, JSON.stringify(otherRequest));
    a.cancelUpdate();
    expect(JSON.parse(store.getItem(REQUEST_KEY)!)).toEqual(otherRequest);
  });

  it('allows only one activation claim until it expires', () => {
    const first = claimActivation(store, 'req-1', 'tab-1', clock, () => 'claim-1');
    expect(first.ok && first.value?.claimId).toBe('claim-1');
    const second = claimActivation(store, 'req-1', 'tab-2', clock, () => 'claim-2');
    expect(second.ok && second.value).toBeNull();

    clock += LEASE_TTL_MS + 1;
    const third = claimActivation(store, 'req-1', 'tab-2', clock, () => 'claim-3');
    expect(third.ok && third.value?.claimId).toBe('claim-3');
    expect(JSON.parse(store.getItem(ACTIVATION_KEY)!).claimId).toBe('claim-3');
  });

  it('defers reload when activation happens during active work, and reloads only when safe', () => {
    const a = make();
    a.mount();
    a.setBusy(true, 'match', 'match');
    a.controllerChanged();
    expect(reloads).toEqual([]);
    expect(a.getState().activatedWhileBusy).toBe(true);

    a.reloadNow();
    expect(reloads).toEqual([]);

    a.setBusy(false, null, null);
    a.reloadNow();
    expect(reloads).toEqual(['reload']);
  });

  it('reloads immediately on controller change when idle', () => {
    const a = make();
    a.mount();
    a.controllerChanged();
    expect(reloads).toEqual(['reload']);
  });

  it('unblocks when a busy tab closes', () => {
    const a = make();
    a.mount();
    const other = make();
    other.mount();
    other.setBusy(true, 'restore', 'restore');
    a.requestUpdate();
    expect(sends).toEqual([]);

    other.unmount();
    a.sync();
    expect(sends).toEqual(['skip']);
  });

  it('ignores a malformed lease record', () => {
    const a = make();
    a.mount();
    store.setItem(TAB_KEY_PREFIX + 'broken', 'not json');
    a.requestUpdate();
    expect(sends).toEqual(['skip']);
  });

  it('resets the requester when its request disappears', () => {
    const a = make();
    a.mount();
    writeLease('other', { busy: true, reason: 'match' });
    a.requestUpdate();
    store.removeItem(REQUEST_KEY);
    a.sync();
    expect(a.getState().phase).toBe('idle');
    expect(sends).toEqual([]);
  });

  it('adopts and acknowledges an existing request on mount', () => {
    store.setItem(REQUEST_KEY, JSON.stringify({ id: 'req-existing', tabId: 'other', requestedAt: clock }));
    const a = make();
    a.mount();
    expect(ownLease(a.tabId).ackRequestId).toBe('req-existing');
  });

  it('heartbeat refreshes its lease and prunes stale leases', () => {
    const a = make();
    a.mount();
    const staleKey = TAB_KEY_PREFIX + 'stale';
    writeLease('stale', { updatedAt: clock - LEASE_TTL_MS - 1 });

    clock += 2_000;
    a.heartbeat();
    expect(store.getItem(staleKey)).toBeNull();
    expect(ownLease(a.tabId).updatedAt).toBe(clock);
  });

  it('keeps the deferred flag when the waiting worker disappears', () => {
    const a = make();
    a.mount();
    a.setBusy(true, 'match', 'match');
    a.controllerChanged();
    a.waitingGone();
    expect(a.getState().activatedWhileBusy).toBe(true);
  });

  it('retries a failed coordination write after storage recovers', () => {
    const a = make();
    a.mount();
    writeLease('other', { busy: true, reason: 'match' });
    store.failNextSetKey = REQUEST_KEY;
    a.requestUpdate();
    expect(a.getState().error).toBeTruthy();
    expect(sends).toEqual([]);

    a.retry();
    expect(a.getState().error).toBeNull();
    expect(sends).toEqual([]);
    expect(a.getState().blockers[0]?.reason).toBe('match');

    writeLease('other', { busy: false, ackRequestId: currentRequestId() });
    a.sync();
    expect(sends).toEqual(['skip']);
  });
});
