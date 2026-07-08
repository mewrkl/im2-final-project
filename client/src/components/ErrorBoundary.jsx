import { Component } from 'react';

// Catches render errors anywhere below it so one broken page can't blank the
// whole SPA. Deliberately shows no error internals/stack — a full-page reload
// via a plain <a> is the recovery path (a clean remount, unlike client-side
// navigation which would keep the same crashed component tree in memory).
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error) {
    // eslint-disable-next-line no-console
    console.error(error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-gray-100 px-4">
          <div className="w-full max-w-sm rounded-lg border border-gray-200 bg-white p-8 text-center shadow-card">
            <h2 className="text-lg font-semibold text-gray-900">Something went wrong</h2>
            <p className="mt-1 text-sm text-gray-500">
              This page ran into a problem. Try going back to the dashboard.
            </p>
            <a
              href="/"
              className="mt-4 inline-flex items-center justify-center gap-2 rounded-md bg-accent-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-700"
            >
              Back to dashboard
            </a>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
