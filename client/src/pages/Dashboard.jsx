import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, PieChart, Pie, Cell, Legend } from 'recharts';
import { getDashboard } from '../api/dashboard.js';
import { ApiError } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { formatMoney, formatDate } from '../lib/format.js';
import { STATUS_CHART_COLORS, CHART_FALLBACK_COLOR } from '../lib/statusTones.js';
import TableSection from '../components/TableSection.jsx';
import Card from '../components/Card.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import StatTile from '../components/StatTile.jsx';
import Spinner from '../components/Spinner.jsx';
import Button from '../components/Button.jsx';
import MoneyCell from '../components/MoneyCell.jsx';
import { PlusIcon } from '../components/icons.jsx';
import { COL } from '../lib/tableWidths.js';

// "Recent rentals" — the 5 most recently rented-out rentals, newest first,
// one row per rental with a derived `status` (server's listRecentRentals:
// Due today, Active, Unsettled, Completed, or Cancelled). Excludes
// every rental Needs-attention claims instead (Overdue, Penalty pending,
// Balance owed) — a rental never appears in both tables. `rental_date` is
// the checkout date, not the return date.
//
// Four columns, matching Needs attention: the two tables share a row of equal
// halves, and a fifth track (44rem of fixed+floor width against ~35rem of
// cell) pushed Status out of view behind a horizontal scrollbar. `Due` earns
// the surviving date slot over `Rented` — the feed is already sorted newest
// checkout first under a heading that says "Recent", so the checkout date
// largely restates the row order, while the due date is the one operational
// fact the ordering can't tell you. No money column either: on a recency feed
// the amount isn't the actionable number, and a rental's true grand total is
// its subtotal PLUS the deposit, so `total_amount` alone understated the deal.
const RECENT_COLUMNS = [
  { key: 'rental_id', header: 'ID', width: COL.id, render: (row) => <span className="font-medium text-gray-900">#{row.rental_id}</span> },
  { key: 'customer_name', header: 'Customer' },
  { key: 'expected_return_date', header: 'Due', width: COL.date, render: (row) => formatDate(row.expected_return_date) },
  {
    key: 'status',
    header: 'Status',
    width: COL.status,
    render: (row) => <StatusBadge value={row.status} />,
  },
];

// "Needs attention" — the three alarm classes merged, worst-first (server's
// listAttention: Overdue by days_overdue, then Penalty pending by return
// date, then Balance owed by amount).
//
// The server's `amount` is polysemous — the held deposit on Overdue and
// Penalty-pending rows, the uncovered balance on Balance-owed ones — so the
// column showed two different quantities under one "Amount" header. It now
// renders ONLY on the Balance-owed arm, where the number is money the
// customer still owes; on the other two the actionable figure is the day
// count, not the deposit sitting safely in the till. That keys off the
// literal 'Balance owed' status emitted by arm 2 of the UNION
// (db/dashboard.js listAttention) — rename it there and this blanks out.
const ATTENTION_COLUMNS = [
  { key: 'rental_id', header: 'ID', width: COL.id, render: (row) => <span className="font-medium text-gray-900">#{row.rental_id}</span> },
  { key: 'customer_name', header: 'Customer' },
  {
    key: 'status',
    header: 'Status',
    width: COL.status,
    truncate: false, // badge + day-count composite (Overdue rows) — a truncating wrapper could clip it
    render: (row) => (
      <span className="inline-flex items-center gap-1.5">
        <StatusBadge value={row.status} />
        {row.days_overdue != null && <span className="text-xs font-semibold text-red-700">{row.days_overdue}d</span>}
      </span>
    ),
  },
  {
    key: 'amount',
    header: 'Amount',
    align: 'right',
    width: COL.money,
    render: (row) =>
      row.status === 'Balance owed' ? <MoneyCell value={row.amount} /> : <span className="text-gray-400">—</span>,
  },
];


// The three classes "Needs attention" merges, in the same worst-first order
// the rows use, each paired with the Rentals filter that lists exactly it.
//
// These sit in the header's top-right slot — where a normal section's
// "View all →" goes. There is no single View-all because no one page lists
// this union of three unrelated problems; these three links ARE the drill-in,
// one per class. Server-side each count is computed from the very predicate
// its link filters by (db/rentalPredicates.js), so the number clicked always
// matches the length of the list that opens.
const ATTENTION_CLASSES = [
  { key: 'overdue', label: 'overdue', to: '/rentals?status=Overdue' },
  { key: 'penalty_pending', label: 'penalty pending', to: '/rentals?settlement=penalty_pending' },
  { key: 'balance_owed', label: 'balance owed', to: '/rentals?settlement=balance_owed' },
];

// Zero-count arms are dropped rather than shown greyed: a link that opens an
// empty table is a dead end, and "0 overdue" is not news on a card whose job
// is to list what needs doing. Renders null when nothing needs attention at
// all, leaving the header's action slot empty.
function AttentionBreakdown({ counts, onNavigate }) {
  const shown = ATTENTION_CLASSES.filter((cls) => (counts?.[cls.key] ?? 0) > 0);
  if (shown.length === 0) return null;

  return (
    // justify-end so it hugs the right edge like View-all, and wraps back
    // under itself (never pushing the title) if a viewport ever gets tight.
    <span className="flex flex-wrap items-center justify-end gap-x-1.5 gap-y-0.5 text-xs">
      {shown.map((cls, i) => (
        <span key={cls.key} className="flex items-center gap-x-1.5">
          {i > 0 && <span aria-hidden="true" className="text-gray-300">·</span>}
          <button
            type="button"
            onClick={() => onNavigate(cls.to)}
            className="cursor-pointer font-medium text-accent-600 underline decoration-accent-300 underline-offset-2 hover:text-accent-700 hover:decoration-accent-600"
          >
            {counts[cls.key]} {cls.label}
          </button>
        </span>
      ))}
    </span>
  );
}

const axisMoneyFormatter = new Intl.NumberFormat('en-PH', {
  style: 'currency',
  currency: 'PHP',
  maximumFractionDigits: 0,
});

function RevenueTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  // The newest bucket is the month in progress, so its total is not
  // comparable with the two full months beside it — say so rather than let a
  // shorter bar read as a downturn.
  const isCurrentMonth = label === localIsoMonthsAgo(0);
  return (
    <div className="rounded-md border border-gray-200 bg-white px-3 py-2 text-sm shadow-panel">
      <p className="font-medium text-gray-900">
        {monthLabel(label)} {label.slice(0, 4)}
        {isCurrentMonth && <span className="ml-1 font-normal text-gray-500">(month to date)</span>}
      </p>
      <p className="text-gray-600">
        Revenue: <span className="font-semibold text-gray-900">{formatMoney(payload[0].value)}</span>
      </p>
    </div>
  );
}

function FleetTooltip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const entry = payload[0];
  return (
    <div className="rounded-md border border-gray-200 bg-white px-3 py-2 text-sm shadow-panel">
      <p className="font-medium text-gray-900">{entry.name}</p>
      <p className="text-gray-600">
        Units: <span className="font-semibold text-gray-900">{entry.value}</span>
      </p>
    </div>
  );
}

// Formats a 'YYYY-MM-DD' string as local-calendar today minus N days, string
// arithmetic only (no Date object touches anything the DB's CURDATE() also
// touches) — matches lib/format.js's todayIso rationale: never toISOString(),
// it reports the UTC calendar and lags a day behind PHT for the first eight
// hours of every day.
function localIsoDaysAgo(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// Same local-calendar rule as localIsoDaysAgo, for whole months: the month N
// months back, as 'YYYY-MM' — matching the server's DATE_FORMAT(..., '%Y-%m')
// bucket key. Computed as a month count rather than Date.setMonth() on
// purpose: setMonth() on a 31st overflows into the following month (Jul 31
// minus one month lands on Jul 1, not Jun 1).
function localIsoMonthsAgo(n) {
  const now = new Date();
  const months = now.getFullYear() * 12 + now.getMonth() - n;
  const year = Math.floor(months / 12);
  const month = String((months % 12) + 1).padStart(2, '0');
  return `${year}-${month}`;
}

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// 'YYYY-MM' → 'Jul'. Sliced, never parsed into a Date — a bare date string
// goes through the Date constructor as UTC and can land in the wrong month.
function monthLabel(value) {
  return MONTH_LABELS[Number(value.slice(5, 7)) - 1] ?? value;
}

// The server only returns months that actually had revenue (dashboard.js's
// revenueLast3Months) — fills any zero months in so the chart always shows a
// real 3-month axis instead of a sparse, misleadingly-short one.
function fillLast3Months(rows) {
  const byMonth = new Map(rows.map((row) => [row.month, Number(row.revenue)]));
  const months = [];
  for (let n = 2; n >= 0; n--) {
    const month = localIsoMonthsAgo(n);
    months.push({ month, revenue: byMonth.get(month) ?? 0 });
  }
  return months;
}

export default function Dashboard() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const isAdmin = user?.role === 'Administrator';
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const result = await getDashboard();
      setData(result);
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'Could not load the dashboard. Please try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const revenueMonths = useMemo(() => fillLast3Months(data?.revenue_3m ?? []), [data]);
  const fleetTotal = useMemo(
    () => (data?.fleet.by_availability ?? []).reduce((sum, row) => sum + Number(row.count), 0),
    [data],
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold text-gray-900">Dashboard</h1>
          <p className="mt-0.5 text-sm text-gray-500">Today's operational snapshot.</p>
        </div>
        <Button variant="primary" icon={<PlusIcon />} onClick={() => navigate('/rentals/new')}>
          New Rental
        </Button>
      </div>

      {/* Owner requirement: a fetch failure always shows this explicit banner
          — never a blank/empty-looking page. */}
      {loadError && (
        <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
          {loadError}
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-16">
          <Spinner size="lg" />
        </div>
      ) : (
        data && (
          <>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
              <StatTile
                label="Active rentals"
                value={data.stats.active_rentals}
                caption="Equipment currently checked out"
                to="/rentals?status=Active"
              />
              <StatTile
                label="Overdue"
                value={data.stats.overdue_rentals}
                tone={data.stats.overdue_rentals > 0 ? 'alert' : 'default'}
                caption="Past their expected return date"
                to="/rentals?status=Overdue"
              />
              <StatTile
                label="Available units"
                value={data.stats.available_units}
                caption="Units ready to rent out now"
                to="/inventory?availability=Available"
              />
              <StatTile
                label="Held deposits"
                value={formatMoney(data.stats.held_deposit_total)}
                caption="Cash held on rentals not yet settled"
                to="/deposits?status=Held"
              />
              {/* Lands on RENTALS, not Deposits: chasing an unpaid balance is
                  settlement work, and settlement work is single-homed on the
                  rentals page. Label matches SETTLEMENT_LABELS.balance_owed so
                  the tile, the pill it lands on, and the row badges all say
                  the same word. */}
              <StatTile
                label="Balance owed"
                value={data.stats.outstanding_balances}
                tone={data.stats.outstanding_balances > 0 ? 'alert' : 'default'}
                caption="Still owed beyond the deposit after settlement"
                to="/rentals?settlement=balance_owed"
              />
            </div>

            {/* Two tables, always exactly 5 rows tall (Table's minRows) so
                resolving a row never shrinks the surface around it:
                Recent rentals (a plain recency feed — no count badge, its
                total is meaningless) and Needs attention (the three alarm
                classes merged, worst first). Equal halves, and BOTH carry a
                caption — Needs attention's is load-bearing (the title alone
                doesn't say what it merges), so the sibling gets one too
                rather than dropping it, which keeps the two heading blocks
                the same height and the first rows level. */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div>
                <TableSection
                  title="Recent rentals"
                  caption="The latest checkouts and returns."
                  onViewAll={() => navigate('/rentals?view=all')}
                  columns={RECENT_COLUMNS}
                  rows={data.recent.rows}
                  rowKey="rental_id"
                  minRows={5}
                  // Matches Needs attention's own computed floor, so the two
                  // halves scroll at exactly the same width. Without it this
                  // table computes 35rem against a 559px client box (the card
                  // border eats the last pixel) and a 1px overflow renders a
                  // full 16px scrollbar under one table but not the other.
                  minWidth={34}
                  onRowClick={(row) => navigate(`/rentals/${row.rental_id}`, { state: { from: 'dashboard' } })}
                  emptyMessage="No rentals yet."
                />
              </div>

              <div>
                <TableSection
                  title="Needs attention"
                  // Kept short on purpose: the caption shares the header row
                  // with the breakdown links on its right, and a longer line
                  // squeezes them into a second row that pushes this table
                  // out of alignment with Recent rentals beside it.
                  caption="Overdue returns, penalties, and unpaid balances."
                  // The per-class links take the top-right slot (where the
                  // sibling table's View-all sits). AttentionBreakdown renders
                  // null when every arm is 0, leaving the slot empty.
                  action={<AttentionBreakdown counts={data.attention.by_class} onNavigate={navigate} />}
                  count={data.attention.total}
                  columns={ATTENTION_COLUMNS}
                  rows={data.attention.rows}
                  rowKey="rental_id"
                  minRows={5}
                  onRowClick={(row) => navigate(`/rentals/${row.rental_id}`, { state: { from: 'dashboard' } })}
                  emptyMessage="Nothing needs attention right now."
                />
              </div>
            </div>

            {/* Charts — informational, no urgency. Fixed 220px height so the
                surface never changes size regardless of data. */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <Card title="Fleet status" onViewAll={() => navigate('/inventory')}>
                {data.fleet.by_availability.length === 0 ? (
                  <p className="py-8 text-center text-sm text-gray-500">No inventory yet.</p>
                ) : (
                  <div className="relative">
                    <ResponsiveContainer width="100%" height={220}>
                      <PieChart>
                        <Pie
                          data={data.fleet.by_availability}
                          dataKey="count"
                          nameKey="availability"
                          innerRadius={55}
                          outerRadius={80}
                          paddingAngle={2}
                          strokeWidth={0}
                        >
                          {data.fleet.by_availability.map((entry) => (
                            <Cell key={entry.availability} fill={STATUS_CHART_COLORS[entry.availability] ?? CHART_FALLBACK_COLOR} />
                          ))}
                        </Pie>
                        <Tooltip content={<FleetTooltip />} />
                        <Legend
                          verticalAlign="bottom"
                          height={48}
                          formatter={(value) => {
                            const row = data.fleet.by_availability.find((r) => r.availability === value);
                            return <span className="text-xs text-gray-700">{value} ({row?.count ?? 0})</span>;
                          }}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                    {/* Center label so the total reads without hovering any slice. */}
                    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center pb-12">
                      <span className="text-xl font-semibold tabular-nums text-gray-900">{fleetTotal}</span>
                      <span className="text-xs text-gray-500">units</span>
                    </div>
                  </div>
                )}
              </Card>

              {/* The plain "View all →" affordance is admin-only: Reports
                  is a RequireAdmin route (App.jsx), so a non-admin would
                  only hit a redirect — the header link simply isn't
                  offered rather than offering a dead end. */}
              <Card
                title="Revenue — last 3 months"
                viewAllLabel="View report →"
                onViewAll={
                  isAdmin
                    // Reports takes full dates, so the window opens on the
                    // 1st of the earliest month the chart shows.
                    ? () => navigate(`/reports?tab=revenue&start=${localIsoMonthsAgo(2)}-01&end=${localIsoDaysAgo(0)}`)
                    : undefined
                }
              >
                {(data.revenue_3m ?? []).length === 0 ? (
                  <p className="py-8 text-center text-sm text-gray-500">No revenue in the last 3 months.</p>
                ) : (
                  <ResponsiveContainer width="100%" height={220}>
                    <BarChart data={revenueMonths} margin={{ top: 4, right: 8, left: 0, bottom: 4 }}>
                      <CartesianGrid vertical={false} stroke="#e2e8f0" />
                      <XAxis
                        dataKey="month"
                        tickLine={false}
                        axisLine={{ stroke: '#e2e8f0' }}
                        tick={{ fontSize: 11, fill: '#64748b' }}
                        tickFormatter={monthLabel}
                        interval={0} // only three bars — nothing to thin out
                      />
                      <YAxis
                        tickLine={false}
                        axisLine={false}
                        width={56}
                        tick={{ fontSize: 11, fill: '#64748b' }}
                        tickFormatter={(v) => axisMoneyFormatter.format(v)}
                      />
                      <Tooltip content={<RevenueTooltip />} cursor={{ fill: '#f1f5f9' }} />
                      {/* Wider cap than the old 30-day chart: at maxBarSize 16
                          three bars across this card would read as stray marks. */}
                      <Bar dataKey="revenue" fill="#2955c7" radius={[3, 3, 0, 0]} maxBarSize={72} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </Card>
            </div>
          </>
        )
      )}
    </div>
  );
}
