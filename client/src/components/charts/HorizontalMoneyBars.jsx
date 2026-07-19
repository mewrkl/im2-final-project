import { CHART_FALLBACK_COLOR } from '../../lib/statusTones.js';
import { dropZeroRows } from '../../lib/chartData.js';

// Replaces the money-weighted donuts: for 3–4 statuses, label | bar |
// exact figure on one line reads faster than slices plus a separate
// legend. Bar widths are proportional to the LARGEST value (bar-chart
// semantics — compare magnitudes), not to the total.
//
// `data`: [{ name, value }] in display order (callers pass enum order).
// Zero-value rows are excluded (lib/chartData.js) — the stat cards keep
// the full vocabulary; an empty track here is noise.
// `colors`: name → hex (lib/statusTones.js maps); `formatValue` formats
// the right-hand figure. `size="lg"` is the hero-tile variant: thicker
// tracks, larger figures, looser rhythm.
export default function HorizontalMoneyBars({
  data,
  colors,
  formatValue = (value) => value,
  emptyMessage = 'No data yet.',
  size = 'default',
}) {
  const total = data.reduce((sum, row) => sum + Number(row.value), 0);
  if (total === 0) {
    return <p className="py-8 text-center text-sm text-gray-500">{emptyMessage}</p>;
  }

  const rows = dropZeroRows(data);
  const max = Math.max(...rows.map((row) => Number(row.value)));
  const large = size === 'lg';

  return (
    <ul className={`flex flex-col ${large ? 'gap-5' : 'gap-3'}`}>
      {rows.map((row) => (
        <li key={row.name} className="flex items-center gap-3">
          <span
            className={`w-28 shrink-0 truncate font-medium text-gray-600 ${large ? 'text-sm' : 'text-xs'}`}
            title={row.name}
          >
            {row.name}
          </span>
          <span className={`min-w-0 flex-1 overflow-hidden rounded-full bg-gray-100 ${large ? 'h-3' : 'h-2'}`}>
            <span
              className="block h-full rounded-full"
              style={{
                width: `${(Number(row.value) / max) * 100}%`,
                backgroundColor: colors[row.name] ?? CHART_FALLBACK_COLOR,
              }}
            />
          </span>
          <span
            className={`w-24 shrink-0 text-right font-semibold tabular-nums text-gray-900 ${large ? 'text-sm' : 'text-xs'}`}
          >
            {formatValue(Number(row.value))}
          </span>
        </li>
      ))}
    </ul>
  );
}
