import Card from './Card.jsx';
import SummaryCard from './SummaryCard.jsx';

// Map of sanctioned grid widths — Tailwind can't build class names at
// runtime, so the per-page column count picks from this fixed set.
const GRID_COLS = {
  3: 'lg:grid-cols-3',
  4: 'lg:grid-cols-4',
  5: 'lg:grid-cols-5',
};

/**
 * The summary/overview state every list page shows instead of a table when
 * no filter is active: a stat-card grid (one card per status, counts that
 * exactly match the filtered tables the cards link to) and a chart area.
 *
 * `cards`: [{ key, label, count, secondary, tone, to }] — rendered in
 * order through SummaryCard. Zero-count statuses still appear (callers
 * pass tone 'muted'), so the full status vocabulary stays visible.
 *
 * `loading`: renders `skeletonCount` skeleton cards plus `chartSlots`
 * skeleton chart wells, all fixed-height (no spinner, no layout shift).
 * `error`: the app's standard red banner — cards and charts don't render,
 * matching the "never a blank/empty-looking page" rule.
 * `charts`: ReactNode below the grid (each chart handles its own
 * no-data line inside its Card); `chartSlots={0}` for pages without one.
 */
export default function ListSummary({
  loading = false,
  error = '',
  cards = [],
  charts = null,
  chartSlots = 1,
  columns = 5,
  skeletonCount = 4,
}) {
  const gridClass = `grid grid-cols-2 gap-4 sm:grid-cols-3 ${GRID_COLS[columns] ?? GRID_COLS[5]}`;

  if (error) {
    return (
      <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
        {error}
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex flex-col gap-4">
        <div className={gridClass}>
          {Array.from({ length: skeletonCount }, (_, i) => (
            <SummaryCard key={i} loading />
          ))}
        </div>
        {chartSlots > 0 && (
          <div className={`grid grid-cols-1 gap-4 ${chartSlots > 1 ? 'lg:grid-cols-2' : ''}`}>
            {Array.from({ length: chartSlots }, (_, i) => (
              <Card key={i}>
                <div className="h-[220px] animate-pulse rounded bg-gray-100" aria-hidden="true" />
              </Card>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className={gridClass}>
        {cards.map(({ key, ...card }) => (
          <SummaryCard key={key} {...card} />
        ))}
      </div>
      {charts}
    </div>
  );
}
