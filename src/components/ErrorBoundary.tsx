import React from 'react';

interface Props {
  children: React.ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'An unexpected error occurred.',
    };
  }

  render() {
    if (this.state.hasError) {
      let friendly = this.state.message;
      try {
        const parsed = JSON.parse(this.state.message) as { error?: string; operationType?: string };
        if (parsed.error) {
          friendly = `Database operation (${parsed.operationType ?? 'request'}) failed: ${parsed.error}`;
        }
      } catch {
        // Use plain message
      }

      return (
        <div className="min-h-screen bg-surface text-on-surface flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-surface-container border border-outline-variant rounded-md p-6 flex flex-col gap-4 shadow-sm">
            <div className="w-11 h-11 rounded-full bg-error-container text-on-error-container flex items-center justify-center">
              <span className="material-symbols-outlined text-[24px]" aria-hidden="true">
                error
              </span>
            </div>
            <div className="flex flex-col gap-1">
              <h1 className="font-headline text-[20px] font-bold text-on-surface">
                Something went wrong
              </h1>
              <p className="text-[14px] text-on-surface-variant break-words">{friendly}</p>
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full min-h-[44px] px-4 py-2.5 rounded bg-primary text-on-primary font-semibold text-[15px] hover:bg-on-primary-container transition-colors"
            >
              Reload OORVI
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
