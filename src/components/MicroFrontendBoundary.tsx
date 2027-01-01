import React, { Suspense } from 'react';
import { RefreshCw, AlertTriangle } from 'lucide-react';
import {
  isDynamicImportError,
  isReactDispatcherMismatchError,
  tryGuardedReload,
} from '../utils/lazyWithRetry';

interface MicroFrontendBoundaryProps {
  name: string;
  compact?: boolean;
  children: React.ReactNode;
}

interface ModuleErrorBoundaryProps {
  name: string;
  children: React.ReactNode;
}

interface MicroFrontendErrorState {
  hasError: boolean;
  message: string;
  retryKey: number;
}

const TypedModuleComponent = React.Component as unknown as new (
  props: ModuleErrorBoundaryProps
) => {
  props: ModuleErrorBoundaryProps;
  state: MicroFrontendErrorState;
  setState: (
    updater:
      | Partial<MicroFrontendErrorState>
      | ((prev: MicroFrontendErrorState) => Partial<MicroFrontendErrorState>)
  ) => void;
};

class ModuleErrorBoundary extends TypedModuleComponent {
  constructor(props: ModuleErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '', retryKey: 0 };
  }

  static getDerivedStateFromError(error: Error): Partial<MicroFrontendErrorState> {
    return {
      hasError: true,
      message: error?.message || 'Modul konnte nicht geladen werden.',
    };
  }

  componentDidCatch(error: Error): void {
    if (isDynamicImportError(error) || isReactDispatcherMismatchError(error)) {
      tryGuardedReload();
    }
  }

  handleRetry = () => {
    if (
      (isDynamicImportError(this.state.message) ||
        isReactDispatcherMismatchError(this.state.message)) &&
      typeof window !== 'undefined'
    ) {
      window.location.reload();
      return;
    }
    this.setState((prev) => ({
      hasError: false,
      message: '',
      retryKey: prev.retryKey + 1,
    }));
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex items-center justify-between gap-3 p-3 bg-[#0C1017] border border-[#F23645]/40 text-[11px] font-mono text-[#CBD5E1]">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-3.5 h-3.5 text-[#F23645] shrink-0" />
            <span className="truncate">
              <strong className="text-[#F87171]">{this.props.name}:</strong> {this.state.message}
            </span>
          </div>
          <button
            type="button"
            onClick={this.handleRetry}
            className="px-2 py-1 border border-[#1B2230] bg-[#131924] hover:border-[#00E5FF]/60 text-[10px] text-[#E6EDF3] shrink-0 cursor-pointer"
          >
            Neu laden
          </button>
        </div>
      );
    }
    return <React.Fragment key={this.state.retryKey}>{this.props.children}</React.Fragment>;
  }
}

export const MicroFrontendBoundary: React.FC<MicroFrontendBoundaryProps> = ({
  name,
  compact = false,
  children,
}) => {
  const fallback = compact ? (
    <div className="flex items-center gap-2 px-2.5 py-2 text-[10px] font-mono text-[#64748B] bg-[#07090E]">
      <RefreshCw className="w-3 h-3 animate-spin text-[#00E5FF]/70" />
      <span>{name} lädt …</span>
    </div>
  ) : (
    <div className="flex flex-1 min-h-[96px] items-center justify-center gap-2 p-4 text-[11px] font-mono text-[#64748B] bg-[#07090E]/80 border border-[#1B2230]/60">
      <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#00E5FF]" />
      <span>{name} wird bei Bedarf geladen …</span>
    </div>
  );

  return (
    <ModuleErrorBoundary name={name}>
      <Suspense fallback={fallback}>{children}</Suspense>
    </ModuleErrorBoundary>
  );
};
