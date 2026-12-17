import { RefreshCw, X } from "lucide-react";

export interface UpdateBannerProps {
  workActive: boolean;
  workLabel: string;
  criticalWritePending: boolean;
  confirming: boolean;
  onConfirm: () => void;
  onCancelConfirm: () => void;
  onUpdateNow: () => void;
  onDismiss: () => void;
}

/**
 * Presentational update banner. Nothing is applied automatically (PRD §14.6):
 * - While a match is being scored or a critical write is pending, reload is
 *   deferred until the host finishes/leaves that work.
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
}: UpdateBannerProps) {
  const blocked = workActive || criticalWritePending;
  const blockedText = criticalWritePending
    ? "A save is still being written. Dinkr keeps the current version until it finishes."
    : `A ${workLabel} is still in progress. Finish or leave it first — Dinkr keeps the current version until you update.`;

  return (
    <div className="update-banner" role="status" aria-live="polite">
      <span className="ub-ico" aria-hidden><RefreshCw size={18} /></span>
      <span className="ub-text">
        <b>Update available</b>
        <span className="ub-note">
          {blocked
            ? blockedText
            : confirming
              ? "Reload now to apply the update? Make sure any work in progress is saved first."
              : "A new version of Dinkr is ready. Applying it reloads the app."}
        </span>
      </span>
      {blocked ? (
        <button className="btn btn-primary sm" disabled>
          {criticalWritePending ? "Saving…" : `Finish ${workLabel} to update`}
        </button>
      ) : confirming ? (
        <>
          <button className="btn btn-primary sm" onClick={onUpdateNow}>
            Reload &amp; update
          </button>
          <button className="btn btn-ghost sm ub-cancel" onClick={onCancelConfirm}>
            Cancel
          </button>
        </>
      ) : (
        <button className="btn btn-primary sm" onClick={onConfirm}>
          Update now
        </button>
      )}
      <button className="icon-btn ub-close" aria-label="Dismiss update" onClick={onDismiss}>
        <X size={16} />
      </button>
    </div>
  );
}
