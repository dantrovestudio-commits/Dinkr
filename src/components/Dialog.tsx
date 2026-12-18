import { useEffect, useId, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

function focusableWithin(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((element) => {
    if (element.hasAttribute("hidden")) return false;
    if (element.getAttribute("aria-hidden") === "true") return false;
    return element.getClientRects().length > 0;
  });
}

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  /** When provided, renders the standard dialog header with this title. */
  title?: ReactNode;
  /** Accessible name used when the content supplies its own visual heading. */
  ariaLabel?: string;
  /** ID of an element that describes the dialog (e.g. a description paragraph). */
  ariaDescribedBy?: string;
  eyebrow?: string;
  children: ReactNode;
  className?: string;
  /** Whether clicking the backdrop closes the dialog. Escape always closes. */
  closeOnBackdrop?: boolean;
  showClose?: boolean;
  initialFocusRef?: RefObject<HTMLElement | null>;
}

/**
 * Accessible modal dialog: rendered in a portal, labelled by its title,
 * closes on Escape, traps Tab focus, restores focus on close, locks body
 * scrolling, and scrolls internally on small screens.
 */
export default function Dialog({
  open,
  onClose,
  title,
  ariaLabel,
  ariaDescribedBy,
  eyebrow,
  children,
  className,
  closeOnBackdrop = true,
  showClose = true,
  initialFocusRef,
}: DialogProps) {
  const titleId = useId();
  const modalRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    const modal = modalRef.current;
    if (!modal) return;

    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    const previousPaddingRight = document.body.style.paddingRight;

    // Avoid layout shift when the scrollbar disappears on desktop.
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    document.body.style.overflow = "hidden";
    if (scrollbarWidth > 0) document.body.style.paddingRight = `${scrollbarWidth}px`;

    const preferred = initialFocusRef?.current;
    const target =
      preferred && modal.contains(preferred) && preferred.getClientRects().length > 0
        ? preferred
        : focusableWithin(modal)[0] ?? modal;
    target.focus({ preventScroll: true });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = focusableWithin(modal);
      if (focusable.length === 0) {
        event.preventDefault();
        modal.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !modal.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !modal.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown, true);

    return () => {
      document.removeEventListener("keydown", handleKeyDown, true);
      document.body.style.overflow = previousOverflow;
      document.body.style.paddingRight = previousPaddingRight;
      if (previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, [open, initialFocusRef]);

  if (!open || typeof document === "undefined") return null;

  const hasHeader = title !== undefined;

  return createPortal(
    <div
      className="scrim"
      onMouseDown={(event) => {
        if (closeOnBackdrop && event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={modalRef}
        className={`modal ${className ?? ""}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={hasHeader ? titleId : undefined}
        aria-describedby={ariaDescribedBy}
        aria-label={hasHeader ? undefined : ariaLabel}
        tabIndex={-1}
      >
        {hasHeader && (
          <div className="modal-head">
            <div style={{ minWidth: 0 }}>
              {eyebrow && <div className="eyebrow">{eyebrow}</div>}
              <h2 id={titleId} style={eyebrow ? { marginTop: 5 } : undefined}>{title}</h2>
            </div>
            {showClose && (
              <button type="button" className="icon-btn" onClick={onClose} aria-label="Close dialog">
                <X size={17} />
              </button>
            )}
          </div>
        )}
        {children}
      </div>
    </div>,
    document.body,
  );
}
