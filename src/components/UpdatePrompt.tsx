import { usePwaUpdate } from "../pwa/usePwaUpdate";
import UpdateBanner from "./UpdateBanner";

/**
 * Connects the PWA registration state to the update banner. While there is no
 * waiting worker, no deferred update and no coordination error, nothing
 * renders. When a new service worker is waiting, the host gets an explicit,
 * two-step confirmation (PRD §14.6) and activation is coordinated across tabs
 * so a tab with active work is never reloaded by another tab's confirmation.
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
  const update = usePwaUpdate({
    busy: workActive || criticalWritePending,
    reason: criticalWritePending ? "restore" : workActive ? "match" : null,
    workLabel,
  });

  if (update.dismissed) return null;
  if (!update.needRefresh && !update.state.activatedWhileBusy && !update.state.error) return null;

  return (
    <UpdateBanner
      workActive={workActive}
      workLabel={workLabel}
      criticalWritePending={criticalWritePending}
      confirming={update.confirming}
      waiting={update.needRefresh && update.state.phase === "waiting"}
      activating={update.needRefresh && update.state.phase === "activating"}
      blockers={update.state.blockers}
      activatedDeferred={update.state.activatedWhileBusy}
      coordinationError={update.state.error}
      onConfirm={() => update.setConfirming(true)}
      onCancelConfirm={() => update.setConfirming(false)}
      onUpdateNow={update.updateNow}
      onCancelUpdate={update.cancelUpdate}
      onReloadNow={update.reloadNow}
      onRetry={update.retry}
      onDismiss={update.dismiss}
    />
  );
}
