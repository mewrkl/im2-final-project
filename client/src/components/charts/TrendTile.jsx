// Bento tile that merges a KPI and its trend chart into one card
// (Stripe/Vercel pattern) — replaces the old "naked chart floating in a
// half-empty row" layout: label on top, the total big and tabular, the
// chart hugging the bottom. h-full so the tile fills its lg:row-span-2
// cell; the label/value classes deliberately mirror SummaryCard so a
// trend tile and a stat card in the same grid read as one family.
//
// `children` is the chart itself (the caller keeps its ResponsiveContainer
// and tooltip exactly as before) — or the caller's no-data line.
export default function TrendTile({ label, total, subLabel = '', children }) {
  return (
    <div className="flex h-full flex-col gap-3 rounded-lg border border-gray-200 bg-white p-4 shadow-card">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">{label}</p>
        <p className="mt-1 text-2xl font-semibold tabular-nums text-gray-900">
          {total}
          {subLabel && <span className="ml-1.5 text-xs font-normal tracking-normal text-gray-500">{subLabel}</span>}
        </p>
      </div>
      {/* mt-auto pins the chart to the tile's bottom edge, so any slack
          from grid-row stretching opens up between number and chart
          instead of leaving a ragged gap under the axis. */}
      <div className="mt-auto min-w-0">{children}</div>
    </div>
  );
}
