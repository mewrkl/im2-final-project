import { useMemo } from 'react';
import { Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { CHART_FALLBACK_COLOR } from '../../lib/chartColors.js';

// Generalization of the dashboard's fleet donut (same 220px well,
// innerRadius 55 / outerRadius 80 / paddingAngle 2, count legend, center
// total) for the list pages' summary charts. Dashboard.jsx keeps its own
// inline copy for now — it's uncommitted owner WIP and must not be edited
// to adopt this; unify once that WIP lands.
//
// `data`: [{ name, value }] in display order (callers pass enum order).
// `colors`: name → hex (lib/chartColors.js maps); `formatValue` formats a
// slice value everywhere it appears (tooltip, legend, center total) —
// counts by default, pass formatMoney for money-weighted donuts.
// `centerSubLabel` is the unit line under the center total ("units",
// "deposits"…).

function DonutTooltip({ active, payload, formatValue }) {
  if (!active || !payload?.length) return null;
  const entry = payload[0];
  return (
    <div className="rounded-md border border-gray-200 bg-white px-3 py-2 text-sm shadow-panel">
      <p className="font-medium text-gray-900">{entry.name}</p>
      <p className="text-gray-600">
        <span className="font-semibold text-gray-900">{formatValue(entry.value)}</span>
      </p>
    </div>
  );
}

export default function StatusDonut({
  data,
  colors,
  formatValue = (value) => value,
  centerSubLabel = '',
  emptyMessage = 'No data yet.',
}) {
  const total = useMemo(() => data.reduce((sum, row) => sum + Number(row.value), 0), [data]);

  // An all-zero donut draws nothing — say so instead of showing a blank
  // 220px well (each chart owns its no-data line, like the dashboard's).
  if (total === 0) {
    return <p className="py-8 text-center text-sm text-gray-500">{emptyMessage}</p>;
  }

  return (
    <div className="relative">
      <ResponsiveContainer width="100%" height={220}>
        <PieChart>
          <Pie data={data} dataKey="value" nameKey="name" innerRadius={55} outerRadius={80} paddingAngle={2} strokeWidth={0}>
            {data.map((entry) => (
              <Cell key={entry.name} fill={colors[entry.name] ?? CHART_FALLBACK_COLOR} />
            ))}
          </Pie>
          <Tooltip content={<DonutTooltip formatValue={formatValue} />} />
          <Legend
            verticalAlign="bottom"
            height={48}
            formatter={(value) => {
              const row = data.find((r) => r.name === value);
              return (
                <span className="text-xs text-gray-700">
                  {value} ({formatValue(row?.value ?? 0)})
                </span>
              );
            }}
          />
        </PieChart>
      </ResponsiveContainer>
      {/* Center label so the total reads without hovering any slice. */}
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center pb-12">
        <span className="text-xl font-semibold tabular-nums text-gray-900">{formatValue(total)}</span>
        {centerSubLabel && <span className="text-xs text-gray-500">{centerSubLabel}</span>}
      </div>
    </div>
  );
}
