import { CHART_FALLBACK_COLOR } from '../../lib/statusTones.js';
import { dropZeroRows } from '../../lib/chartData.js';

// One slim stacked bar plus a counts legend (the Vercel usage-bar
// pattern). This is for the case where the stat cards above already carry
// every number and a donut would just re-plot them: the strip adds only
// the at-a-glance proportion, at ~40px tall instead of a 220px well.
//
// `data`: [{ name, value }] in display order. Zero-value entries are
// excluded from segments AND legend (lib/chartData.js) — the stat cards
// keep the full vocabulary; a zero legend row here is noise.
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

  const rows = dropZeroRows(data);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex h-2 gap-0.5 overflow-hidden rounded-full">
        {rows.map((row) => (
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
        {rows.map((row) => (
          <li key={row.name} className="flex items-center gap-1.5 text-xs text-gray-600">
            <span
              aria-hidden="true"
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: colors[row.name] ?? CHART_FALLBACK_COLOR }}
            />
            {row.name}
            <span className="font-semibold tabular-nums text-gray-900">{formatValue(Number(row.value))}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
