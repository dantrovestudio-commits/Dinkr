import { useState } from "react";
import { useRegisterSW } from "virtual:pwa-register/react";
import UpdateBanner from "./UpdateBanner";

function UpdateAvailable({
  workActive,
  workLabel,
  criticalWritePending,
  onUpdate,
  onDismiss,
}: {
  workActive: boolean;
  workLabel: string;
  criticalWritePending: boolean;
  onUpdate: () => void;
  onDismiss: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  return (
    <UpdateBanner
      workActive={workActive}
      workLabel={workLabel}
      criticalWritePending={criticalWritePending}
      confirming={confirming}
      onConfirm={() => setConfirming(true)}
      onCancelConfirm={() => setConfirming(false)}
      onUpdateNow={onUpdate}
      onDismiss={onDismiss}
    />
  );
}

/**
 * Connects the PWA registration state to the update banner. While
 * `needRefresh` is false nothing renders; when a new service worker is waiting
 * the host gets an explicit, two-step confirmation (PRD §14.6).
 */
export default function UpdatePrompt({
  workActive,
  workLabel = "match",
  criticalWritePending = false,
}: {
  workActive: boolean;
  workLabel?: string;
  criticalWritePending?: boolean;
}) {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisterError(error) {
      console.error("Service worker registration failed", error);
    },
  });

  if (!needRefresh) return null;

  return (
    <UpdateAvailable
      workActive={workActive}
      workLabel={workLabel}
      criticalWritePending={criticalWritePending}
      onUpdate={() => updateServiceWorker(true)}
      onDismiss={() => setNeedRefresh(false)}
    />
  );
}
