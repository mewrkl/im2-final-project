import { CHART_FALLBACK_COLOR } from '../../lib/chartColors.js';

// One slim stacked bar plus a counts legend (the Vercel usage-bar
// pattern). This is for the case where the stat cards above already carry
// every number and a donut would just re-plot them: the strip adds only
// the at-a-glance proportion, at ~40px tall instead of a 220px well.
//
// `data`: [{ name, value }] in display order; zero-value entries keep
// their legend item (muted) but paint no segment.
export default function CompositionStrip({
  data,
  colors,
  formatValue = (value) => value,
  emptyMessage = 'No data yet.',
}) {
  const total = data.reduce((sum, row) => sum + Number(row.value), 0);
  if (total === 0) {
    return <p className="py-4 text-center text-sm text-gray-500">{emptyMessage}</p>;
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex h-2 gap-0.5 overflow-hidden rounded-full">
        {data
          .filter((row) => Number(row.value) > 0)
          .map((row) => (
            <div
              key={row.name}
              className="h-full"
              style={{
                width: `${(Number(row.value) / total) * 100}%`,
                backgroundColor: colors[row.name] ?? CHART_FALLBACK_COLOR,
              }}
              title={`${row.name}: ${formatValue(Number(row.value))}`}
            />
          ))}
      </div>
      <ul className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {data.map((row) => (
          <li key={row.name} className="flex items-center gap-1.5 text-xs text-gray-600">
            <span
              aria-hidden="true"
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: Number(row.value) > 0 ? (colors[row.name] ?? CHART_FALLBACK_COLOR) : '#e5e7eb' }}
            />
            {row.name}
            <span className={`font-semibold tabular-nums ${Number(row.value) > 0 ? 'text-gray-900' : 'text-gray-400'}`}>
              {formatValue(Number(row.value))}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
