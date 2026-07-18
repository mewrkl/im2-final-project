import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, PieChart, Pie, Cell, Legend } from 'recharts';
import { getDashboard } from '../api/dashboard.js';
import { ApiError } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { formatMoney, formatDate } from '../lib/format.js';
import TableSection from '../components/TableSection.jsx';
import Card from '../components/Card.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import StatTile from '../components/StatTile.jsx';
import Spinner from '../components/Spinner.jsx';
import Button from '../components/Button.jsx';
import MoneyCell from '../components/MoneyCell.jsx';
import { PlusIcon } from '../components/icons.jsx';
import { COL } from '../lib/tableWidths.js';

// "Returns due" — the Action-required band's largest cell. Only Overdue rows
// carry a day count (the server's listActionReturns only computes
// days_overdue for them), so the badge composite silently drops the "Nd"
// suffix for Due-today rows rather than showing a stray "null".
const RETURNS_COLUMNS = [
  { key: 'rental_id', header: 'ID', width: COL.id, render: (row) => <span className="font-medium text-gray-900">#{row.rental_id}</span> },
  { key: 'customer_name', header: 'Customer' },
  { key: 'expected_return_date', header: 'Expected return', width: COL.date, render: (row) => formatDate(row.expected_return_date) },
  {
    key: 'attention_status',
    header: 'Status',
    width: COL.status,
    truncate: false, // badge + day-count composite — a truncating wrapper could clip it
    render: (row) => (
      <span className="inline-flex items-center gap-1.5">
        <StatusBadge value={row.attention_status} />
        {row.attention_status === 'Overdue' && row.days_overdue != null && (
          <span className="text-xs font-semibold text-red-700">{row.days_overdue}d</span>
        )}
      </span>
    ),
  },
  { key: 'deposit_amount', header: 'Deposit', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.deposit_amount} /> },
];

// "Settlements waiting" — narrower cell (col-span-2), so the Returned-date
// column is dropped for width; the rental detail page still owns it.
// `amount` means "the held deposit" for an Awaiting row and "the uncovered
// balance" for a Balance-owed/Penalty-pending row (the server already
// aliases it to mean whichever applies).
const SETTLEMENTS_COLUMNS = [
  { key: 'rental_id', header: 'Rental', width: COL.id, render: (row) => <span className="font-medium text-gray-900">#{row.rental_id}</span> },
  { key: 'customer_name', header: 'Customer' },
  {
    key: 'settlement_status',
    header: 'Status',
    width: COL.status,
    render: (row) => <StatusBadge value={row.settlement_status} />,
  },
  { key: 'amount', header: 'Amount', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.amount} /> },
];

// "Active rentals" — the Overview band's plain preview table; no status
// column (every row here is Active by definition of the query).
const ACTIVE_COLUMNS = [
  { key: 'rental_id', header: 'ID', width: COL.id, render: (row) => <span className="font-medium text-gray-900">#{row.rental_id}</span> },
  { key: 'customer_name', header: 'Customer' },
  { key: 'expected_return_date', header: 'Expected return', width: COL.date, render: (row) => formatDate(row.expected_return_date) },
];

// Fleet donut colors — deliberately not a generic categorical assignment:
// these four values are Inventory.availability (shared/enums.js), a fixed
// status-like set, not an open series a filter could add to. Available reads
// as the "good" state, Under Maintenance as the "needs attention" state, and
// Retired as a muted terminal state; Rented Out is ordinary operational
// information (equipment being used, not a problem), so it takes a neutral
// blue rather than a status hue. Same StatusBadge tone families the rest of
// the app already uses for these words, just as chart fills instead of chip
// tints.
const FLEET_COLORS = {
  Available: '#0ca30c',
  'Rented Out': '#2a78d6',
  'Under Maintenance': '#fab219',
  Retired: '#898781',
};

const axisMoneyFormatter = new Intl.NumberFormat('en-PH', {
  style: 'currency',
  currency: 'PHP',
  maximumFractionDigits: 0,
});

function RevenueTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-gray-200 bg-white px-3 py-2 text-sm shadow-panel">
      <p className="font-medium text-gray-900">{formatDate(label)}</p>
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

// The server only returns days that actually had revenue (dashboard.js's
// revenueLast30Days) — fills the other 29 in with zero so the bar chart shows
// a real 30-day axis instead of a sparse, misleadingly-short one.
function fillLast30Days(rows) {
  const byDay = new Map(rows.map((row) => [row.day, Number(row.revenue)]));
  const days = [];
  for (let n = 29; n >= 0; n--) {
    const day = localIsoDaysAgo(n);
    days.push({ day, revenue: byDay.get(day) ?? 0 });
  }
  return days;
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

  const revenueDays = useMemo(() => fillLast30Days(data?.revenue_30d ?? []), [data]);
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
              <StatTile
                label="Outstanding balances"
                value={data.stats.outstanding_balances}
                tone={data.stats.outstanding_balances > 0 ? 'alert' : 'default'}
                caption="Still owed beyond the deposit after settlement"
                to="/deposits?uncovered=Outstanding"
              />
            </div>

            {/* Band 1 — Action required: the two operational queues that
                change minute to minute. Returns due gets the wider cell
                since it is the one everyone checks first; Settlements
                waiting is narrower and never grows the page (fixed-height
                surface — everything here drills into its owning page). */}
            <div>
              <h2 className="mb-2 text-sm font-semibold text-gray-900">Action required</h2>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
                <div className="lg:col-span-3">
                  <TableSection
                    title="Returns due"
                    count={data.action_returns.total}
                    onViewAll={() => navigate('/rentals')}
                    columns={RETURNS_COLUMNS}
                    rows={data.action_returns.rows}
                    rowKey="rental_id"
                    onRowClick={(row) => navigate(`/rentals/${row.rental_id}`, { state: { from: 'dashboard' } })}
                    emptyMessage="No returns are overdue or due today."
                  />
                </div>

                <div className="lg:col-span-2">
                  <TableSection
                    title="Settlements waiting"
                    count={data.action_settlements.total}
                    onViewAll={() => navigate('/deposits')}
                    columns={SETTLEMENTS_COLUMNS}
                    rows={data.action_settlements.rows}
                    rowKey="rental_id"
                    onRowClick={(row) => navigate(`/rentals/${row.rental_id}`, { state: { from: 'dashboard' } })}
                    emptyMessage="No settlements waiting on a decision."
                  />
                </div>
              </div>
            </div>

            {/* Band 2 — Overview: informational, no urgency. Same row height
                across the band via the grid; charts stay at a fixed 220px so
                the whole surface never changes height. */}
            <div>
              <h2 className="mb-2 text-sm font-semibold text-gray-900">Overview</h2>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3 lg:auto-rows-fr">
                <TableSection
                  title="Active rentals"
                  count={data.active.total}
                  onViewAll={() => navigate('/rentals?status=Active')}
                  columns={ACTIVE_COLUMNS}
                  rows={data.active.rows}
                  rowKey="rental_id"
                  onRowClick={(row) => navigate(`/rentals/${row.rental_id}`, { state: { from: 'dashboard' } })}
                  emptyMessage="No active rentals right now."
                />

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
                              <Cell key={entry.availability} fill={FLEET_COLORS[entry.availability] ?? '#898781'} />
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
                  title="Revenue — last 30 days"
                  viewAllLabel="View report →"
                  onViewAll={
                    isAdmin
                      ? () => navigate(`/reports?tab=revenue&start=${localIsoDaysAgo(29)}&end=${localIsoDaysAgo(0)}`)
                      : undefined
                  }
                >
                  {(data.revenue_30d ?? []).length === 0 ? (
                    <p className="py-8 text-center text-sm text-gray-500">No revenue in the last 30 days.</p>
                  ) : (
                    <ResponsiveContainer width="100%" height={220}>
                      <BarChart data={revenueDays} margin={{ top: 4, right: 8, left: 0, bottom: 4 }}>
                        <CartesianGrid vertical={false} stroke="#e2e8f0" />
                        <XAxis
                          dataKey="day"
                          tickLine={false}
                          axisLine={{ stroke: '#e2e8f0' }}
                          tick={{ fontSize: 11, fill: '#64748b' }}
                          tickFormatter={(value) => formatDate(value).replace(/, \d{4}$/, '')}
                          interval={Math.max(0, Math.ceil(revenueDays.length / 6) - 1)}
                        />
                        <YAxis
                          tickLine={false}
                          axisLine={false}
                          width={56}
                          tick={{ fontSize: 11, fill: '#64748b' }}
                          tickFormatter={(v) => axisMoneyFormatter.format(v)}
                        />
                        <Tooltip content={<RevenueTooltip />} cursor={{ fill: '#f1f5f9' }} />
                        <Bar dataKey="revenue" fill="#2955c7" radius={[3, 3, 0, 0]} maxBarSize={16} />
                      </BarChart>
                    </ResponsiveContainer>
                  )}
                </Card>
              </div>
            </div>
          </>
        )
      )}
    </div>
  );
}
