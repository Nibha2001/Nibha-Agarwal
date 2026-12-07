import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { FIREBASE_CONSOLE_DATA_URL } from '../firebase.ts';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected application error occurred.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('BioDock ErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      const isQuotaError =
        this.state.errorMessage.includes('Quota exceeded') ||
        this.state.errorMessage.includes('Free daily');

      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white border border-slate-200 rounded-xl p-6 flex flex-col gap-4">
            <h1 className="text-lg font-display font-semibold text-slate-900">
              {isQuotaError ? 'Firestore Daily Quota Reached' : 'Workspace Sync Interrupted'}
            </h1>
            <p className="text-xs text-slate-600 leading-relaxed">
              {isQuotaError
                ? 'The free-tier daily Firestore quota has been reached. Quota resets at midnight Pacific Time, or you can inspect your database tier in Firebase Console.'
                : 'BioDock encountered a data or permission error while syncing with cloud storage.'}
            </p>
            <pre className="text-[11px] font-mono bg-slate-100 border border-slate-200 rounded-lg p-3 overflow-x-auto text-slate-700 max-h-40">
              {this.state.errorMessage}
            </pre>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800"
              >
                Reload Workspace
              </button>
              {isQuotaError && (
                <a
                  href={FIREBASE_CONSOLE_DATA_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="px-4 py-2 text-xs font-medium text-cyan-800 bg-cyan-50 border border-cyan-200 rounded-lg hover:bg-cyan-100"
                >
                  Open Firebase Console
                </a>
              )}
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
