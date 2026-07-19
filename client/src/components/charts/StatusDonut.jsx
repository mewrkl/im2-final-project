import { useMemo } from 'react';
import { Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { CHART_FALLBACK_COLOR } from '../../lib/statusTones.js';
import { dropZeroRows } from '../../lib/chartData.js';

// Shared status donut for summary tiles. Zero-value categories are
// excluded from slices AND legend (lib/chartData.js) — the stat cards
// above the chart keep showing them; a zero slice here is noise. The
// center total still sums the FULL dataset, so it can never disagree
// with the cards.
//
// `data`: [{ name, value }] in display order (callers pass enum order).
// `colors`: name → hex (lib/statusTones.js maps); `formatValue` formats a
// slice value everywhere it appears (tooltip, legend, center total) —
// counts by default, pass formatMoney for money-weighted donuts.
// `centerSubLabel` is the unit line under the center total.
// `label`: always-visible outside labels ("Name · value (NN%)") instead
// of hover-only — for donuts with ≤3 slices (labels never collide).
// `legend`: the bottom count legend (default true; pass false with
// `label` — both would say the same thing twice).
// `height`: number or percent string; pass "100%" inside a sized flex
// cell (fill layouts), keep the 220 default for natural-height tiles.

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

const RADIAN = Math.PI / 180;

function makeOutsideLabel(formatValue) {
  return ({ cx, cy, midAngle, outerRadius, name, value, percent }) => {
    const r = outerRadius + 16;
    const x = cx + r * Math.cos(-midAngle * RADIAN);
    const y = cy + r * Math.sin(-midAngle * RADIAN);
    return (
      <text
        x={x}
        y={y}
        textAnchor={x > cx ? 'start' : 'end'}
        dominantBaseline="central"
        fontSize={13}
        fontWeight={600}
        fill="#334155"
      >
        {`${name} · ${formatValue(value)} (${Math.round(percent * 100)}%)`}
      </text>
    );
  };
}

export default function StatusDonut({
  data,
  colors,
  formatValue = (value) => value,
  centerSubLabel = '',
  emptyMessage = 'No data yet.',
  label = false,
  legend = true,
  height = 220,
}) {
  const total = useMemo(() => data.reduce((sum, row) => sum + Number(row.value), 0), [data]);
  const rows = useMemo(() => dropZeroRows(data), [data]);

  // An all-zero donut draws nothing — say so instead of a blank well.
  if (total === 0) {
    return <p className="py-8 text-center text-sm text-gray-500">{emptyMessage}</p>;
  }

  return (
    <div className="relative h-full min-h-[220px]">
      <ResponsiveContainer width="100%" height={height}>
        <PieChart>
          <Pie
            data={rows}
            dataKey="value"
            nameKey="name"
            // Label mode leaves an outer gutter for the text; legend mode
            // keeps the classic fixed ring.
            innerRadius={label ? '55%' : 55}
            outerRadius={label ? '72%' : 80}
            paddingAngle={2}
            strokeWidth={0}
            labelLine={false}
            label={label ? makeOutsideLabel(formatValue) : undefined}
          >
            {rows.map((entry) => (
              <Cell key={entry.name} fill={colors[entry.name] ?? CHART_FALLBACK_COLOR} />
            ))}
          </Pie>
          <Tooltip content={<DonutTooltip formatValue={formatValue} />} />
          {legend && (
            <Legend
              verticalAlign="bottom"
              height={48}
              formatter={(value) => {
                const row = rows.find((r) => r.name === value);
                return (
                  <span className="text-xs text-gray-700">
                    {value} ({formatValue(row?.value ?? 0)})
                  </span>
                );
              }}
            />
          )}
        </PieChart>
      </ResponsiveContainer>
      {/* Center label so the total reads without hovering any slice. */}
      <div
        className={`pointer-events-none absolute inset-0 flex flex-col items-center justify-center ${legend ? 'pb-12' : ''}`}
      >
        <span className="text-xl font-semibold tabular-nums text-gray-900">{formatValue(total)}</span>
        {centerSubLabel && <span className="text-xs text-gray-500">{centerSubLabel}</span>}
      </div>
    </div>
  );
}
