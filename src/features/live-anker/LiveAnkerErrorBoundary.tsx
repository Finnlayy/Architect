import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import {
  isDynamicImportError,
  isReactDispatcherMismatchError,
  tryGuardedReload,
} from '../../utils/lazyWithRetry';

interface LiveAnkerErrorBoundaryProps {
  children: React.ReactNode;
  onClose?: () => void;
}

interface LiveAnkerErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  retryKey: number;
}

const TypedComponent = React.Component as unknown as new (
  props: LiveAnkerErrorBoundaryProps
) => {
  props: LiveAnkerErrorBoundaryProps;
  state: LiveAnkerErrorBoundaryState;
  setState: (
    updater:
      | Partial<LiveAnkerErrorBoundaryState>
      | ((prev: LiveAnkerErrorBoundaryState) => Partial<LiveAnkerErrorBoundaryState>)
  ) => void;
};

export class LiveAnkerErrorBoundary extends TypedComponent {
  constructor(props: LiveAnkerErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
      retryKey: 0,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<LiveAnkerErrorBoundaryState> {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unerwarteter Fehler im Live Anker Modul.',
    };
  }

  componentDidCatch(error: Error): void {
    // Isolated inside boundary — main chart, ledger, and execution remain unaffected.
    // If a stale module graph after dev-server restart caused a React dispatcher mismatch,
    // trigger a single guarded reload so the module graph resynchronizes cleanly.
    if (isDynamicImportError(error) || isReactDispatcherMismatchError(error)) {
      tryGuardedReload();
    }
  }

  handleRetry = () => {
    if (
      (isDynamicImportError(this.state.errorMessage) ||
        isReactDispatcherMismatchError(this.state.errorMessage)) &&
      typeof window !== 'undefined'
    ) {
      window.location.reload();
      return;
    }
    this.setState((prev) => ({
      hasError: false,
      errorMessage: '',
      retryKey: prev.retryKey + 1,
    }));
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          onWheel={(e) => e.stopPropagation()}
          className="absolute top-3 right-[104px] z-30 w-[290px] bg-[#0C1017]/95 border border-[#F23645]/70 p-3 font-mono text-[10px] text-[#E6EDF3] space-y-2"
        >
          <div className="flex items-center gap-1.5 text-[#F23645] font-bold uppercase">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>LIVE ANKER · FEHLER ISOLIERT</span>
          </div>
          <p className="text-[#8B95A5] leading-snug break-words">{this.state.errorMessage}</p>
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleRetry}
              className="px-2 py-1 border border-[#00E5FF]/60 bg-[#00E5FF]/15 text-[#00E5FF] font-bold flex items-center gap-1"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Retry</span>
            </button>
            {this.props.onClose && (
              <button
                type="button"
                onClick={this.props.onClose}
                className="px-2 py-1 border border-[#1B2230] text-[#8B95A5] hover:text-[#E6EDF3]"
              >
                Schließen
              </button>
            )}
          </div>
        </div>
      );
    }

    return <React.Fragment key={this.state.retryKey}>{this.props.children}</React.Fragment>;
  }
}
