import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * Catches render errors so the host sees an explicit error state instead of a
 * blank screen. It never clears or overwrites stored data.
 */
export default class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Dinkr encountered a rendering error", error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <div className="shell">
        <div className="recovery-wrap">
          <section className="card card-pad recovery-card" role="alert">
            <span className="recovery-ico warn" aria-hidden><AlertTriangle size={22} /></span>
            <div className="eyebrow">Something went wrong</div>
            <h1 className="display recovery-title">Dinkr hit an unexpected error</h1>
            <p className="muted recovery-text">
              The screen could not be displayed. Your saved club database on this device has not been changed or erased.
            </p>
            <div className="dialog-actions">
              <button className="btn btn-primary" onClick={() => window.location.reload()}>
                <RotateCcw size={15} /> Reload Dinkr
              </button>
            </div>
          </section>
        </div>
      </div>
    );
  }
}
