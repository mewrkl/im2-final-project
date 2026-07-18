import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getDashboard } from '../api/dashboard.js';
import { ApiError } from '../api/client.js';
import { formatMoney, formatDate } from '../lib/format.js';
import Table from '../components/Table.jsx';
import TableSection from '../components/TableSection.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import StatTile from '../components/StatTile.jsx';
import Spinner from '../components/Spinner.jsx';
import Button from '../components/Button.jsx';
import MoneyCell from '../components/MoneyCell.jsx';
import { PlusIcon } from '../components/icons.jsx';
import { COL } from '../lib/tableWidths.js';

// Shared by the Active, Due-today, and Overdue tables below — one column set
// for all three so the sibling tables align exactly.
const RENTAL_COLUMNS = [
  { key: 'rental_id', header: 'ID', width: COL.id, render: (row) => <span className="font-medium text-gray-900">#{row.rental_id}</span> },
  { key: 'customer_name', header: 'Customer' },
  { key: 'expected_return_date', header: 'Expected return', width: COL.date, render: (row) => formatDate(row.expected_return_date) },
  {
    key: 'status',
    header: 'Status',
    width: COL.status,
    truncate: false, // badge + day-count composite — a truncating wrapper could clip it
    // Only the overdue array supplies days_overdue; Active/Due-today rows
    // render just the badge.
    render: (row) => (
      <span className="inline-flex items-center gap-1.5">
        <StatusBadge value={row.status} />
        {row.days_overdue != null && (
          <span className="text-xs font-semibold text-red-700">{row.days_overdue}d</span>
        )}
      </span>
    ),
  },
  { key: 'item_count', header: 'Items', align: 'center', width: COL.count },
  { key: 'total_amount', header: 'Subtotal', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.total_amount} /> },
  { key: 'deposit_amount', header: 'Deposit', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.deposit_amount} /> },
];

// Closed-out rentals whose deposit is still Held. Its own column set: the
// operational question here is "how long has this cash been sitting and how
// much is it", so the return date replaces Expected return, and Items/Total
// are dropped as irrelevant once the gear is already back.
const AWAITING_COLUMNS = [
  { key: 'rental_id', header: 'Rental', width: COL.id, render: (row) => <span className="font-medium text-gray-900">#{row.rental_id}</span> },
  { key: 'customer_name', header: 'Customer' },
  {
    key: 'actual_return_date',
    header: 'Returned',
    width: COL.date,
    // Cancelled rentals are settleable too (deposits.service's
    // RESOLVABLE_RENTAL_STATUSES) but never came back, so they have no return
    // date — they sort first and read as cancelled rather than as a blank.
    render: (row) =>
      row.actual_return_date
        ? formatDate(row.actual_return_date)
        : <span className="text-gray-400">— cancelled</span>,
  },
  { key: 'deposit_amount', header: 'Deposit', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.deposit_amount} /> },
];

// The "who owes the most" preview table below — separate column set since it
// shows a balance owed, not a rental total, and doesn't need Expected
// return/Items/Status.
const OUTSTANDING_COLUMNS = [
  { key: 'rental_id', header: 'Rental', width: COL.id, render: (row) => <span className="font-medium text-gray-900">#{row.rental_id}</span> },
  { key: 'customer_name', header: 'Customer' },
  { key: 'uncovered_amount', header: 'Balance owed', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.uncovered_amount} /> },
];

export default function Dashboard() {
  const navigate = useNavigate();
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

  // The server sends "active" and "due today" as independent arrays, so a
  // rental due back today lands in both. It already gets its own row in the
  // Due today table below — drop it from Active here so it isn't listed twice.
  const dueTodayIds = useMemo(
    () => new Set((data?.due_today ?? []).map((row) => row.rental_id)),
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

            <div>
              <h2 className="mb-2 text-sm font-semibold text-gray-900">Active rentals</h2>
              <Table
                columns={RENTAL_COLUMNS}
                // A rental due today is already shown in its own "Due today"
                // table below — the server sends both arrays independently,
                // so drop those rows here to avoid listing it twice.
                rows={data.active.filter((row) => !dueTodayIds.has(row.rental_id))}
                rowKey="rental_id"
                onRowClick={(row) => navigate(`/rentals/${row.rental_id}`, { state: { from: 'dashboard' } })}
                emptyMessage="No active rentals right now."
              />
            </div>

            <div>
              <h2 className="mb-2 text-sm font-semibold text-gray-900">Due today</h2>
              <Table
                columns={RENTAL_COLUMNS}
                rows={data.due_today}
                rowKey="rental_id"
                onRowClick={(row) => navigate(`/rentals/${row.rental_id}`, { state: { from: 'dashboard' } })}
                emptyMessage="No rentals due back today."
              />
            </div>

            <div>
              <h2 className="mb-2 text-sm font-semibold text-gray-900">Overdue</h2>
              <Table
                columns={RENTAL_COLUMNS}
                rows={data.overdue}
                rowKey="rental_id"
                onRowClick={(row) => navigate(`/rentals/${row.rental_id}`, { state: { from: 'dashboard' } })}
                emptyMessage="No overdue rentals right now."
              />
            </div>

            <div>
              <h2 className="mb-2 text-sm font-semibold text-gray-900">Awaiting settlement</h2>
              {/* The gear is already back but the deposit is still Held, so
                  this cash is in the till pending a decision. Sometimes that
                  is staff's to make; sometimes the server is holding the
                  deposit open on purpose, because a Damaged/Lost line has no
                  assessment yet (ADR-0016) or a late penalty is still Pending
                  (ADR-0018). Either way it belongs on the landing screen —
                  without it the Held-deposits tile counts money that no table
                  on this page accounts for. */}
              <Table
                columns={AWAITING_COLUMNS}
                rows={data.awaiting_settlement}
                rowKey="rental_id"
                onRowClick={(row) => navigate(`/rentals/${row.rental_id}`, { state: { from: 'dashboard' } })}
                emptyMessage="Every returned rental's deposit has been settled."
              />
            </div>

            <TableSection
              title="Balances owed"
              count={data.stats.outstanding_balances}
              onViewAll={
                data.stats.outstanding_balances > data.outstanding.length
                  ? () => navigate('/deposits?uncovered=Outstanding')
                  : undefined
              }
              columns={OUTSTANDING_COLUMNS}
              rows={data.outstanding}
              rowKey="rental_id"
              onRowClick={(row) => navigate(`/rentals/${row.rental_id}`, { state: { from: 'dashboard' } })}
              emptyMessage="No outstanding balances right now."
            />
          </>
        )
      )}
    </div>
  );
}
