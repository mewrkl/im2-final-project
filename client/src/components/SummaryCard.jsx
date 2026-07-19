import { Link } from 'react-router-dom';

// Stat card for a list page's summary/overview state — a sibling of
// StatTile (the dashboard/reports tile), not an extension of it: the two
// share the same container, hover, and focus classes so they read as one
// family, but this one carries the count-first layout, a muted zero tone,
// and a built-in skeleton that StatTile deliberately doesn't have.
//
// `count` is THE number (the row count of the filtered table `to` opens);
// `secondary` is one already-formatted muted line under it — the line's
// height is reserved even when absent so a grid of cards with and without
// secondaries keeps one rhythm and the loading skeleton swaps in with
// zero layout shift.
//
// tone: 'default' | 'alert' (red count — an attention-worthy nonzero) |
// 'muted' (gray count on a washed surface — a zero-record status; the
// card stays a real link so the empty filtered table remains reachable).
// `className` lets a bento grid place the card (lg:col-span-*) — layout
// only, never visual overrides.
export default function SummaryCard({ label, count, secondary, tone = 'default', to, loading = false, className = '' }) {
  const baseClass = `block rounded-lg border border-gray-200 p-4 shadow-card ${className}`;
  const surfaceClass = tone === 'muted' ? 'bg-gray-50/60' : 'bg-white';
  const clickableClass =
    'transition-colors hover:border-accent-300 hover:bg-accent-50/40 focus:outline-none focus:ring-2 focus:ring-accent-500';
  const countClass =
    tone === 'alert' ? 'text-red-600' : tone === 'muted' ? 'text-gray-400' : 'text-gray-900';

  if (loading) {
    return (
      <div className={`${baseClass} bg-white`} aria-hidden="true">
        <div className="h-3 w-16 animate-pulse rounded bg-gray-200" />
        <div className="mt-2 h-8 w-12 animate-pulse rounded bg-gray-200" />
        <div className="mt-2 h-3 w-24 animate-pulse rounded bg-gray-200" />
      </div>
    );
  }

  const inner = (
    <>
      <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">{label}</p>
      <p className={`mt-1 text-2xl font-semibold tabular-nums ${countClass}`}>{count}</p>
      {/* Reserved line: ' ' keeps the height when there is no secondary. */}
      <p className="mt-1 truncate text-xs text-gray-500">{secondary || ' '}</p>
    </>
  );

  if (to) {
    return (
      <Link to={to} className={`${baseClass} ${surfaceClass} ${clickableClass}`}>
        {inner}
      </Link>
    );
  }

  return <div className={`${baseClass} ${surfaceClass}`}>{inner}</div>;
}
