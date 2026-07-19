import { CHART_FALLBACK_COLOR } from '../../lib/statusTones.js';

// Replaces the money-weighted donuts: for 3–4 statuses, label | bar |
// exact figure on one line reads faster than slices plus a separate
// legend. Bar widths are proportional to the LARGEST value (bar-chart
// semantics — compare magnitudes), not to the total.
//
// `data`: [{ name, value }] in display order (callers pass enum order —
// zero-value statuses keep their row so the vocabulary stays visible).
// `colors`: name → hex (lib/statusTones.js maps); `formatValue` formats
// the right-hand figure.
export default function HorizontalMoneyBars({
  data,
  colors,
  formatValue = (value) => value,
  emptyMessage = 'No data yet.',
}) {
  const total = data.reduce((sum, row) => sum + Number(row.value), 0);
  if (total === 0) {
    return <p className="py-8 text-center text-sm text-gray-500">{emptyMessage}</p>;
  }

  const max = Math.max(...data.map((row) => Number(row.value)));

  return (
    <ul className="flex flex-col gap-3">
      {data.map((row) => (
        <li key={row.name} className="flex items-center gap-3">
          <span className="w-28 shrink-0 truncate text-xs font-medium text-gray-600" title={row.name}>
            {row.name}
          </span>
          <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-gray-100">
            <span
              className="block h-full rounded-full"
              style={{
                width: `${(Number(row.value) / max) * 100}%`,
                backgroundColor: colors[row.name] ?? CHART_FALLBACK_COLOR,
              }}
            />
          </span>
          <span className="w-24 shrink-0 text-right text-xs font-semibold tabular-nums text-gray-900">
            {formatValue(Number(row.value))}
          </span>
        </li>
      ))}
    </ul>
  );
}
