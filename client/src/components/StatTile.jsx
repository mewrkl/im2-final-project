import { Link } from 'react-router-dom';

// tone='alert' reddens the value for an attention-worthy count (e.g.
// overdue > 0) — default tone renders exactly as before this prop existed.
// `caption` is an optional one-line muted subtext explaining the metric.
// `to` makes the whole tile a click-through that navigates to the given
// route; it renders as a real <Link> (anchor) so keyboard, screen readers,
// and cmd/ctrl-click all work natively. Omit `to` for a static tile.
export default function StatTile({ label, value, tone = 'default', caption, to }) {
  const baseClass = 'block rounded-lg border border-gray-200 bg-white p-4 shadow-card';
  const clickableClass =
    'transition-colors hover:border-accent-300 hover:bg-accent-50/40 focus:outline-none focus:ring-2 focus:ring-accent-500';

  const inner = (
    <>
      <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">{label}</p>
      <p className={`mt-1 text-lg font-semibold ${tone === 'alert' ? 'text-red-600' : 'text-gray-900'}`}>{value}</p>
      {caption && <p className="mt-1 text-xs text-gray-500">{caption}</p>}
    </>
  );

  if (to) {
    return (
      <Link to={to} className={`${baseClass} ${clickableClass}`}>
        {inner}
      </Link>
    );
  }

  return <div className={baseClass}>{inner}</div>;
}
