import Card from './Card.jsx';
import SummaryCard from './SummaryCard.jsx';

// Maps of sanctioned grid/span widths — Tailwind can't build class names
// at runtime, so per-page layout picks from these fixed sets.
const GRID_COLS = {
  3: 'lg:grid-cols-3',
  4: 'lg:grid-cols-4',
  5: 'lg:grid-cols-5',
  6: 'lg:grid-cols-6',
};
const COL_SPAN = {
  2: 'lg:col-span-2',
  3: 'lg:col-span-3',
  4: 'lg:col-span-4',
  6: 'lg:col-span-6',
};
const ROW_SPAN = {
  2: 'lg:row-span-2',
};

// Viewport-fill presets (lg only — below lg everything stacks at natural
// height). min-height, never a fixed height: short viewports let the grid
// grow and `main` scroll rather than crushing tiles. The calc reserves
// the page chrome above the grid (main padding + header + filter row).
// 'fill-chart-last': one row of cards, then the chart row absorbs the
// rest. 'fill-hero-first': two stretched rows (a 2×2 hero chart beside
// cards), then a natural bottom card row.
const LAYOUTS = {
  'fill-chart-last': 'lg:min-h-[calc(100vh-15rem)] lg:grid-rows-[auto_minmax(0,1fr)]',
  'fill-hero-first': 'lg:min-h-[calc(100vh-15rem)] lg:grid-rows-[minmax(0,1fr)_minmax(0,1fr)_auto]',
};

// Chart/custom tiles are full-width below lg (a squeezed half-column chart
// is unreadable on a phone); the lg spans carve the bento shape.
function contentTileClass({ colSpan, rowSpan }) {
  return ['col-span-full', COL_SPAN[colSpan] ?? '', ROW_SPAN[rowSpan] ?? ''].join(' ').trim();
}

/**
 * The summary/overview state every list page shows instead of a table when
 * no filter is active.
 *
 * Bento mode (`tiles`): ONE grid, tiles in reading order, each either
 *   { key, card: {…SummaryCard props}, colSpan? }  — a stat card, or
 *   { key, content: <node>, colSpan?, rowSpan? }   — a chart/custom tile
 *     (content should fill its cell — TrendTile and Card take h-full).
 * Spans complete the rectangle so no cell sits empty — the reason this
 * mode exists. `skeleton` is the static shape of the same layout
 * ([{ kind: 'card'|'chart', colSpan?, rowSpan? }]) rendered while
 * loading, so the skeleton occupies exactly the cells the data will.
 *
 * Legacy mode (`cards` + `charts`): the original stat-card grid with a
 * chart area below. Kept working verbatim — Maintenance.jsx (uncommitted
 * WIP) still renders through it; collapse the two modes once that lands.
 *
 * `error`: the app's standard red banner — nothing else renders,
 * matching the "never a blank/empty-looking page" rule.
 */
export default function ListSummary({
  loading = false,
  error = '',
  cards = [],
  charts = null,
  chartSlots = 1,
  columns = 5,
  skeletonCount = 4,
  tiles = null,
  skeleton = [],
  layout = null,
}) {
  const gridClass = `grid grid-cols-2 gap-4 sm:grid-cols-3 ${GRID_COLS[columns] ?? GRID_COLS[5]} ${LAYOUTS[layout] ?? ''}`;

  if (error) {
    return (
      <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
        {error}
      </div>
    );
  }

  if (tiles) {
    if (loading) {
      return (
        <div className={gridClass}>
          {skeleton.map((shape, i) =>
            shape.kind === 'chart' || shape.kind === 'strip' ? (
              <Card key={i} className={contentTileClass(shape)}>
                <div
                  className={`${
                    shape.kind === 'strip'
                      ? 'h-[56px]'
                      : layout
                        ? 'h-full min-h-[220px]'
                        : shape.rowSpan === 2
                          ? 'h-[220px]'
                          : 'h-[160px]'
                  } animate-pulse rounded bg-gray-100`}
                  aria-hidden="true"
                />
              </Card>
            ) : (
              <SummaryCard key={i} loading className={COL_SPAN[shape.colSpan] ?? ''} />
            )
          )}
        </div>
      );
    }

    return (
      <div className={gridClass}>
        {tiles.map(({ key, card, content, colSpan, rowSpan }) =>
          card ? (
            <SummaryCard key={key} {...card} className={COL_SPAN[colSpan] ?? ''} />
          ) : (
            // min-w-0 so a wide chart shrinks with its cell instead of
            // forcing the whole grid (and page) to scroll sideways.
            <div key={key} className={`min-w-0 ${contentTileClass({ colSpan, rowSpan })}`}>
              {content}
            </div>
          )
        )}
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
