import { RefreshCw, X } from "lucide-react";
import type { ReactNode } from "react";
import type { BlockingTab } from "../pwa/updateCoordinator";

export interface UpdateBannerProps {
  workActive: boolean;
  workLabel: string;
  criticalWritePending: boolean;
  confirming: boolean;
  onConfirm: () => void;
  onCancelConfirm: () => void;
  onUpdateNow: () => void;
  onDismiss: () => void;
  /** Fresh tabs that still block activation (busy or not checked in). */
  blockers?: BlockingTab[];
  /** A cross-tab update was requested and activation is waiting on other tabs. */
  waiting?: boolean;
  /** Activation has been sent and the update is being applied. */
  activating?: boolean;
  /** The update activated while this tab had work in progress; reload is deferred. */
  activatedDeferred?: boolean;
  coordinationError?: string | null;
  onCancelUpdate?: () => void;
  onReloadNow?: () => void;
  onRetry?: () => void;
}

function blockerLabel(blocker: BlockingTab): string {
  if (blocker.reason === "restore") return "a restore in progress";
  if (blocker.reason === "pending") return "a tab still checking in";
  return `a ${blocker.workLabel ?? "match"} in progress`;
}

/**
 * Presentational update banner. Nothing is applied automatically (PRD §14.6):
 * - While a match is being scored or a critical write is pending, reload is
 *   deferred until the host finishes/leaves that work.
 * - Activation also waits for other Dinkr tabs; a tab with work is never
 *   reloaded because another tab confirmed the update.
 * - Otherwise the host must explicitly confirm the reload in a second step.
 */
export default function UpdateBanner({
  workActive,
  workLabel,
  criticalWritePending,
  confirming,
  onConfirm,
  onCancelConfirm,
  onUpdateNow,
  onDismiss,
  blockers = [],
  waiting = false,
  activating = false,
  activatedDeferred = false,
  coordinationError = null,
  onCancelUpdate,
  onReloadNow,
  onRetry,
}: UpdateBannerProps) {
  const blocked = workActive || criticalWritePending;
  const blockedText = criticalWritePending
    ? "A save is still being written. Dinkr keeps the current version until it finishes."
    : `A ${workLabel} is still in progress. Finish or leave it first — Dinkr keeps the current version until you update.`;
  const heading = activatedDeferred ? "Update installed" : coordinationError ? "Update paused" : "Update available";

  let note: string;
  let actions: ReactNode;

  if (activatedDeferred) {
    note = blocked
      ? "The new version is installed, but this tab still has work in progress. Finish or leave it, then reload."
      : "The new version is installed. Reload this tab to start using it.";
    actions = (
      <button className="btn btn-primary sm" onClick={onReloadNow} disabled={blocked}>
        Reload now
      </button>
    );
  } else if (coordinationError) {
    note = coordinationError;
    actions = onRetry ? (
      <button className="btn btn-primary sm" onClick={onRetry}>
        Try again
      </button>
    ) : null;
  } else if (blocked) {
    note = blockedText;
    actions = (
      <button className="btn btn-primary sm" disabled>
        {criticalWritePending ? "Saving…" : `Finish ${workLabel} to update`}
      </button>
    );
  } else if (waiting) {
    note =
      blockers.length > 0
        ? `Waiting for ${blockers.map(blockerLabel).join(", ")} in another Dinkr tab. That tab is not reloaded until its work is safe.`
        : "Waiting for another Dinkr tab to check in before applying the update.";
    actions = (
      <button className="btn btn-ghost sm" onClick={onCancelUpdate}>
        Cancel
      </button>
    );
  } else if (activating) {
    note = "Applying the update…";
    actions = (
      <button className="btn btn-primary sm" disabled>
        Updating…
      </button>
    );
  } else if (confirming) {
    note = "Reload now to apply the update? Make sure any work in progress is saved first.";
    actions = (
      <>
        <button className="btn btn-primary sm" onClick={onUpdateNow}>
          Reload &amp; update
        </button>
        <button className="btn btn-ghost sm ub-cancel" onClick={onCancelConfirm}>
          Cancel
        </button>
      </>
    );
  } else {
    note = "A new version of Dinkr is ready. Applying it reloads the app.";
    actions = (
      <button className="btn btn-primary sm" onClick={onConfirm}>
        Update now
      </button>
    );
  }

  return (
    <div className="update-banner" role="status" aria-live="polite">
      <span className="ub-ico" aria-hidden><RefreshCw size={18} /></span>
      <span className="ub-text">
        <b>{heading}</b>
        <span className="ub-note">{note}</span>
      </span>
      {actions}
      <button className="icon-btn ub-close" aria-label="Dismiss update" onClick={onDismiss}>
        <X size={16} />
      </button>
    </div>
  );
}
