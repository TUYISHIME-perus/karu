import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

function formatReadableError(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as { error?: string; operationType?: string; path?: string };
    if (parsed && parsed.error) {
      if (parsed.error.toLowerCase().includes('permission')) {
        return `Cloud access permission denied (${parsed.operationType || 'read'} on ${parsed.path || 'database'}). Please sign in with an authorized administrator Google account.`;
      }
      return parsed.error;
    }
  } catch {
    // Plain error string
  }
  return raw || 'An unexpected application error occurred.';
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: formatReadableError(error.message),
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Application ErrorBoundary caught error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#FAF9F6] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-stone-200 rounded-lg p-6 shadow-sm space-y-4">
            <h1 className="font-serif text-xl font-semibold text-[#1C1917]">
              Something went wrong
            </h1>
            <p className="text-sm text-stone-600 leading-relaxed">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded cursor-pointer"
            >
              Reload GS Karuganda
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
