import { useRegisterSW } from "virtual:pwa-register/react";
import { RefreshCw, X } from "lucide-react";

/**
 * Shows a banner when a new version has been downloaded and is waiting.
 * Nothing is applied automatically: the update only happens when the user
 * presses the button, and never while a match is in progress.
 */
export default function UpdatePrompt({ matchActive }: { matchActive: boolean }) {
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
    <div className="update-banner" role="status" aria-live="polite">
      <span className="ub-ico" aria-hidden><RefreshCw size={18} /></span>
      <span className="ub-text">
        <b>Update available</b>
        <span className="ub-note">
          {matchActive
            ? "Finish your match first — Dinkr keeps the current version until you update."
            : "A new version of Dinkr is ready. Apply it now?"}
        </span>
      </span>
      <button
        className="btn btn-primary sm"
        disabled={matchActive}
        onClick={() => updateServiceWorker(true)}
      >
        {matchActive ? "Finish match to update" : "Update now"}
      </button>
      <button className="icon-btn ub-close" aria-label="Dismiss update" onClick={() => setNeedRefresh(false)}>
        <X size={16} />
      </button>
    </div>
  );
}
