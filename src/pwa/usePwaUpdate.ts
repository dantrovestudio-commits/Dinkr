import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { registerSW } from "virtual:pwa-register";
import {
  CHANNEL_NAME,
  COORD_PREFIX,
  HEARTBEAT_MS,
  UpdateCoordinator,
  type CoordStorage,
  type CoordinatorState,
} from "./updateCoordinator";

function resolveStorage(): CoordStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export interface UsePwaUpdateOptions {
  /** Active match or critical restore operation in this tab. */
  busy: boolean;
  reason: "match" | "restore" | null;
  workLabel: string;
}

export interface PwaUpdate {
  needRefresh: boolean;
  dismissed: boolean;
  confirming: boolean;
  setConfirming: (value: boolean) => void;
  state: CoordinatorState;
  updateNow: () => void;
  cancelUpdate: () => void;
  reloadNow: () => void;
  retry: () => void;
  dismiss: () => void;
}

const INITIAL_STATE: CoordinatorState = { phase: "idle", blockers: [], activatedWhileBusy: false, error: null };

/**
 * Prompt-based PWA update flow with cross-tab safety (M-1).
 *
 * This deliberately does not use `useRegisterSW`'s default reload behavior:
 * `onNeedReload` is intercepted so a `controllerchange` caused by another tab
 * can never reload a tab with active work. Activation (`SKIP_WAITING`) is only
 * sent after the cross-tab coordinator sees every fresh tab idle and acked.
 */
export function usePwaUpdate({ busy, reason, workLabel }: UsePwaUpdateOptions): PwaUpdate {
  const [needRefresh, setNeedRefresh] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [state, setState] = useState<CoordinatorState>(INITIAL_STATE);

  const [coordinator] = useState(
    () =>
      new UpdateCoordinator({
        storage: resolveStorage(),
        sendSkipWaiting: () => {},
        reload: () => window.location.reload(),
        onChange: (next) => setState(next),
      }),
  );

  const [updateServiceWorker] = useState(() =>
    registerSW({
      immediate: true,
      onNeedRefresh() {
        setNeedRefresh(true);
        setDismissed(false);
        coordinator.sync();
      },
      onNeedReload() {
        // Never reload here directly: controllerChanged checks this tab's own
        // busy state, independent of any cross-tab lease.
        setNeedRefresh(false);
        coordinator.controllerChanged();
      },
      onRegisterError(error) {
        console.error("Service worker registration failed", error);
      },
    }),
  );

  useEffect(() => {
    coordinator.setSender(() => {
      void updateServiceWorker();
    });
  }, [coordinator, updateServiceWorker]);

  useEffect(() => {
    coordinator.mount();
    const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL_NAME);
    if (channel) channel.onmessage = () => coordinator.sync();
    coordinator.setNotifier(channel ? () => channel.postMessage("sync") : null);

    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith(COORD_PREFIX)) coordinator.sync();
    };
    const onHeartbeat = () => {
      coordinator.heartbeat();
      // Not every browser (or embedding context) exposes Service Worker
      // support; never touch it unguarded from a recurring timer.
      if (!("serviceWorker" in navigator)) return;
      void navigator.serviceWorker
        .getRegistration()
        .then((registration) => {
          if (registration && !registration.waiting && !registration.installing) {
            coordinator.waitingGone();
            setNeedRefresh(false);
          }
        })
        .catch(() => {
          // Registration lookup is best-effort; the local guard still applies.
        });
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") onHeartbeat();
    };
    const onPageHide = () => coordinator.unmount();
    const onPageShow = () => coordinator.mount();
    const timer = window.setInterval(onHeartbeat, HEARTBEAT_MS);
    window.addEventListener("storage", onStorage);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      coordinator.setNotifier(null);
      channel?.close();
      coordinator.unmount();
    };
  }, [coordinator]);

  useLayoutEffect(() => {
    coordinator.setBusy(busy, reason, workLabel);
  }, [coordinator, busy, reason, workLabel]);

  const updateNow = useCallback(() => {
    setConfirming(false);
    coordinator.requestUpdate();
  }, [coordinator]);
  const cancelUpdate = useCallback(() => {
    coordinator.cancelUpdate();
  }, [coordinator]);
  const reloadNow = useCallback(() => {
    coordinator.reloadNow();
  }, [coordinator]);
  const retry = useCallback(() => {
    setConfirming(false);
    coordinator.retry();
  }, [coordinator]);
  const dismiss = useCallback(() => {
    setDismissed(true);
    setNeedRefresh(false);
    coordinator.cancelUpdate();
  }, [coordinator]);

  return { needRefresh, dismissed, confirming, setConfirming, state, updateNow, cancelUpdate, reloadNow, retry, dismiss };
}
