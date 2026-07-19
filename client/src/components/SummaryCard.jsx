import { Link } from 'react-router-dom';
import { TONES } from '../lib/statusTones.js';

// Stat card for a list page's summary/overview state — a sibling of
// StatTile (the dashboard/reports tile), not an extension of it: the two
// share the same container, hover, and focus classes so they read as one
// family, but this one carries the count-first layout, a muted zero tone,
// and a built-in skeleton that StatTile deliberately doesn't have.
//
// `count` is THE number (the row count of the filtered table `to` opens);
// `secondary` is one already-formatted muted line under it, pinned to the
// card's bottom edge so stretched bento cells stay one rhythm.
//
// `accent`: a lib/statusTones.js tone name — renders an 8px dot before
// the label, and (urgent only) tints the count red. Omit for info cards
// that aren't statuses ("Total customers"). Restraint lives in the tone
// definitions: only `urgent` colors the number.
// tone: 'default' | 'muted' (zero-record status: gray dot + gray count,
// still a real link so the empty filtered table stays reachable).
// 'alert' is accepted as a legacy alias for an urgent count tint.
// size: 'default' | 'hero' — the page's one emphasized metric.
export default function SummaryCard({
  label,
  count,
  secondary,
  tone = 'default',
  accent,
  size = 'default',
  to,
  loading = false,
  className = '',
}) {
  const hero = size === 'hero';
  const baseClass = `block rounded-lg border border-gray-200 shadow-card ${hero ? 'p-5' : 'p-4'} ${className}`;
  const surfaceClass = tone === 'muted' ? 'bg-gray-50/60' : 'bg-white';
  const clickableClass =
    'transition-colors hover:border-accent-300 hover:bg-accent-50/40 focus:outline-none focus:ring-2 focus:ring-accent-500';

  const accentTone = accent ? (TONES[accent] ?? TONES.closed) : null;
  const countClass =
    tone === 'muted'
      ? 'text-gray-400'
      : tone === 'alert'
        ? 'text-red-600'
        : (accentTone?.count ?? 'text-gray-900');
  const dotClass = tone === 'muted' ? 'bg-gray-300' : accentTone?.dot;

  if (loading) {
    return (
      <div className={`${baseClass} bg-white`} aria-hidden="true">
        <div className="h-3 w-16 animate-pulse rounded bg-gray-200" />
        <div className="mt-2 h-9 w-14 animate-pulse rounded bg-gray-200" />
        <div className="mt-2 h-3 w-24 animate-pulse rounded bg-gray-200" />
      </div>
    );
  }

  const inner = (
    <span className="flex h-full flex-col">
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-gray-500">
        {accent && <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`} />}
        {label}
      </span>
      <span className={`mt-1 font-semibold tabular-nums ${hero ? 'text-4xl' : 'text-3xl'} ${countClass}`}>
        {count}
      </span>
      {/* Bottom-pinned reserved line: keeps one rhythm across a grid of
          cards with and without secondaries, even when cells stretch. */}
      <span className="mt-auto block truncate pt-1 text-xs text-gray-500">{secondary || ' '}</span>
    </span>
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
