import { useCallback, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { getDepositsSummary, listDeposits } from '../api/deposits.js';
import { usePaginatedList } from '../hooks/usePaginatedList.js';
import { useSummary } from '../hooks/useSummary.js';
import { formatMoney, formatDate } from '../lib/format.js';
import { STATUS_CHART_COLORS } from '../lib/chartColors.js';
import Table from '../components/Table.jsx';
import TableSection from '../components/TableSection.jsx';
import Pagination from '../components/Pagination.jsx';
import FilterPills from '../components/FilterPills.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import DepositResolveModal from '../components/DepositResolveModal.jsx';
import MoneyCell from '../components/MoneyCell.jsx';
import ListSummary from '../components/ListSummary.jsx';
import Card from '../components/Card.jsx';
import HorizontalMoneyBars from '../components/charts/HorizontalMoneyBars.jsx';
import { COL } from '../lib/tableWidths.js';

const FILTERS = [
  { value: '', label: 'All' },
  { value: 'Held', label: 'Held' },
  { value: 'Full Refund', label: 'Full Refund' },
  { value: 'Partial Refund', label: 'Partial Refund' },
  { value: 'Forfeited', label: 'Forfeited' },
];

// A second, independent facet on Deposits.uncovered_status — what a
// customer still owes AFTER a deposit was resolved. Composes with `status`
// in the URL exactly like it composes on the server (deposits.service.js's
// `list`): an explicit `?uncovered=` suppresses the server's 'Held' default.
// Table-view-only control (never rendered on the summary) — balance-owed
// presentation was deliberately relocated off this page onto the dashboard
// (ADR-0013); this pill set survives purely as the dashboard deep-link's
// table filter, not as a thing the summary surfaces.
const UNCOVERED_FILTERS = [
  { value: '', label: 'All' },
  { value: 'Outstanding', label: 'Outstanding' },
  { value: 'Paid', label: 'Paid' },
  { value: 'Written Off', label: 'Written Off' },
];

// One secondary line per status card — the money figure that matters for
// that state, pre-formatted (the card renders it verbatim). Deliberately no
// uncovered/balance-owed figure here — that belongs to the dashboard, not
// this page's summary.
const CARD_SECONDARY = {
  Held: (row) => `${formatMoney(row.amount_total)} held`,
  'Full Refund': (row) => `${formatMoney(row.refund_total)} refunded`,
  'Partial Refund': (row) => `${formatMoney(row.refund_total)} refunded`,
  Forfeited: (row) => `${formatMoney(row.retained_total)} retained`,
};

// Whole-peso money for the by-status bars — centavos add noise at glance
// size (same rationale as the dashboard's axis formatter).
const wholePeso = new Intl.NumberFormat('en-PH', {
  style: 'currency',
  currency: 'PHP',
  maximumFractionDigits: 0,
});

function buildColumns(navigate) {
  return [
    { key: 'deposit_id', header: 'Deposit', width: COL.id, render: (row) => <span className="font-medium text-gray-900">#{row.deposit_id}</span> },
    {
      key: 'rental_id',
      header: 'Rental',
      width: COL.id,
      truncate: false, // renders a link-button — must not be clipped by the truncate wrapper
      render: (row) => (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            navigate(`/rentals/${row.rental_id}`);
          }}
          className="font-medium text-accent-600 hover:text-accent-700"
        >
          #{row.rental_id}
        </button>
      ),
    },
    { key: 'customer_name', header: 'Customer' },
    { key: 'rental_status', header: 'Rental status', width: COL.status, render: (row) => <StatusBadge value={row.rental_status} /> },
    { key: 'amount', header: 'Amount', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.amount} /> },
    { key: 'status', header: 'Deposit status', width: COL.status, render: (row) => <StatusBadge value={row.status} /> },
    {
      key: 'refund_amount',
      header: 'Refunded',
      align: 'right',
      width: COL.money,
      // MoneyCell already renders '—' for null/undefined; Held deposits carry
      // a null refund_amount, so no separate branch is needed here.
      render: (row) => <MoneyCell value={row.refund_amount} />,
    },
    {
      key: 'resolved_at',
      header: 'Resolved',
      width: COL.date,
      render: (row) => (row.resolved_at ? formatDate(row.resolved_at) : <span className="text-gray-400">—</span>),
    },
    {
      key: 'uncovered_amount',
      header: 'Balance owed',
      align: 'right',
      width: 12,
      truncate: false, // money+badge composite — a truncating flex wrapper would misalign it
      render: (row) =>
        row.uncovered_amount !== null && row.uncovered_amount !== undefined ? (
          <span className="inline-flex items-center gap-2">
            {formatMoney(row.uncovered_amount)}
            <StatusBadge value={row.uncovered_status} />
          </span>
        ) : (
          <span className="text-gray-400">—</span>
        ),
    },
  ];
}

// The "All" state: one bento grid — stat cards over two half-width chart
// tiles, never a table (instructor pattern — the table only renders once
// a status or balance filter is chosen). Mounted only while neither filter
// is active, so the summary fetch and the list fetch never run for a view
// that isn't showing. The old money-weighted donut is now horizontal bars:
// same amounts, but label, bar, and exact figure sit on one line instead
// of slices plus a separate legend.
//
// HARD rule: this view carries NO uncovered/balance-owed card, field, or
// figure — that presentation was deliberately relocated onto the dashboard
// (ADR-0013). `?uncovered=` survives only as the table view's filter.
const SUMMARY_SKELETON = [
  { kind: 'card' },
  { kind: 'card' },
  { kind: 'card' },
  { kind: 'card' },
  { kind: 'chart', colSpan: 2 },
  { kind: 'chart', colSpan: 2 },
];

function DepositsSummary() {
  const { data, loading, error } = useSummary(getDepositsSummary);

  const statusRows = data?.by_status ?? [];
  const barData = statusRows.map((row) => ({ name: row.status, value: Number(row.amount_total) }));

  // A NULL collection_method (rows predating the method column) still
  // holds real deposits — chart it as its own labeled bar instead of
  // silently dropping it from the total.
  const methodRows = (data?.by_collection_method ?? []).map((row) =>
    row.method == null ? { ...row, method: 'Unrecorded' } : row
  );
  const methodTotal = methodRows.reduce((sum, row) => sum + Number(row.count), 0);

  const tiles = data
    ? [
        ...statusRows.map((row) => ({
          key: row.status,
          card: {
            label: row.status,
            count: row.count,
            secondary: CARD_SECONDARY[row.status]?.(row),
            // Zero-record statuses stay visible but muted (still clickable —
            // the empty filtered table is a real destination).
            tone: row.count === 0 ? 'muted' : 'default',
            to: `/deposits?status=${encodeURIComponent(row.status)}`,
          },
        })),
        {
          key: 'value_by_status',
          colSpan: 2,
          content: (
            <Card title="Deposit value by status" className="h-full">
              {/* justify-center so the compact bar list sits balanced in a
                  tile whose height the taller method chart dictates. */}
              <div className="flex flex-1 flex-col justify-center">
                <HorizontalMoneyBars
                  data={barData}
                  colors={STATUS_CHART_COLORS}
                  formatValue={(value) => wholePeso.format(value)}
                  emptyMessage="No deposits yet."
                />
              </div>
            </Card>
          ),
        },
        {
          key: 'collection_method',
          colSpan: 2,
          content: (
            <Card title="Collection method" className="h-full">
              {methodTotal === 0 ? (
                <p className="py-8 text-center text-sm text-gray-500">No deposits yet.</p>
              ) : (
                <ResponsiveContainer width="100%" height={160}>
                  <BarChart data={methodRows} margin={{ top: 4, right: 8, left: 0, bottom: 4 }}>
                    <CartesianGrid vertical={false} stroke="#e2e8f0" />
                    <XAxis
                      dataKey="method"
                      tickLine={false}
                      axisLine={{ stroke: '#e2e8f0' }}
                      tick={{ fontSize: 11, fill: '#64748b' }}
                    />
                    <YAxis
                      tickLine={false}
                      axisLine={false}
                      width={32}
                      allowDecimals={false}
                      tick={{ fontSize: 11, fill: '#64748b' }}
                    />
                    <Tooltip cursor={{ fill: '#f1f5f9' }} />
                    <Bar dataKey="count" fill="#2955c7" radius={[3, 3, 0, 0]} maxBarSize={24} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </Card>
          ),
        },
      ]
    : [];

  return <ListSummary loading={loading} error={error} columns={4} tiles={tiles} skeleton={SUMMARY_SKELETON} />;
}

// The filtered view: one full paginated table for the selected status and/or
// balance filter. Owns the resolve modal too — rows (and therefore
// resolution) only exist here, and keeping reload() local means a resolve
// refreshes the very table it happened in without any cross-view plumbing.
function DepositsTable({ filter, uncoveredFilter }) {
  const navigate = useNavigate();
  const columns = buildColumns(navigate);
  const [selectedId, setSelectedId] = useState(null);

  const fetchDeposits = useCallback(
    ({ page, pageSize }) => listDeposits({ status: filter, uncovered: uncoveredFilter, page, pageSize }),
    [filter, uncoveredFilter],
  );
  const {
    rows: deposits,
    total,
    page,
    pageSize,
    loading,
    error: loadError,
    setPage,
    setPageSize,
    reload,
  } = usePaginatedList(fetchDeposits, { status: filter, uncovered: uncoveredFilter }, { pageSize: 20, persist: true });

  function closeModal(resolved) {
    setSelectedId(null);
    if (resolved) reload();
  }

  const title = filter || (uncoveredFilter ? `Balance: ${uncoveredFilter}` : 'All');
  const emptyMessage =
    filter && uncoveredFilter
      ? `No deposits match ${filter} with a ${uncoveredFilter} balance.`
      : filter
        ? `No deposits match ${filter}.`
        : `No deposits have a ${uncoveredFilter} balance.`;

  return (
    <>
      {loadError && (
        <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
          {loadError}
        </div>
      )}
      <TableSection title={title} loading={loading}>
        <div className="flex flex-col gap-3">
          <Table
            columns={columns}
            rows={deposits}
            rowKey="deposit_id"
            onRowClick={(row) => setSelectedId(row.deposit_id)}
            emptyMessage={emptyMessage}
          />
          <Pagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} onPageSizeChange={setPageSize} />
        </div>
      </TableSection>

      <DepositResolveModal
        depositId={selectedId}
        open={selectedId !== null}
        onClose={() => closeModal(false)}
        onResolved={() => closeModal(true)}
      />
    </>
  );
}

export default function Deposits() {
  const [searchParams, setSearchParams] = useSearchParams();
  // Filter state is DERIVED from the URL, not seeded into useState — pill
  // and card clicks push a history entry via setSearchParams, so browser
  // Back pops to the previous view (the summary), refresh keeps the
  // current one, and the dashboard's deep-links land pre-filtered. The old
  // read-once-on-mount idiom broke exactly the Back case.
  const filter = searchParams.get('status') || '';
  const uncoveredFilter = searchParams.get('uncovered') || '';

  function setFilter(value) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set('status', value);
      else next.delete('status');
      return next;
    });
  }

  function setUncoveredFilter(value) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set('uncovered', value);
      else next.delete('uncovered');
      return next;
    });
  }

  const showSummary = !filter && !uncoveredFilter;

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-lg font-semibold text-gray-900">Deposits</h1>
        <p className="mt-0.5 text-sm text-gray-500">Held liabilities awaiting refund, forfeiture, or partial resolution.</p>
      </div>

      <FilterPills options={FILTERS} value={filter} onChange={setFilter} />

      {/* Balance-owed is a table-only facet (the dashboard's "Outstanding
          balances" deep-link) — it must never surface on the summary. */}
      {!showSummary && (
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500">Balance owed</p>
          <FilterPills options={UNCOVERED_FILTERS} value={uncoveredFilter} onChange={setUncoveredFilter} />
        </div>
      )}

      {showSummary ? (
        <DepositsSummary />
      ) : (
        <DepositsTable key={`${filter}|${uncoveredFilter}`} filter={filter} uncoveredFilter={uncoveredFilter} />
      )}
    </div>
  );
}
