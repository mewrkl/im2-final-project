import { useCallback, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { getPenaltiesSummary, listPenalties } from '../api/penalties.js';
import { usePaginatedList } from '../hooks/usePaginatedList.js';
import { useSummary } from '../hooks/useSummary.js';
import { formatDate, formatMoney } from '../lib/format.js';
import { STATUS_CHART_COLORS, toneOf } from '../lib/statusTones.js';
import Table from '../components/Table.jsx';
import TableSection from '../components/TableSection.jsx';
import Pagination from '../components/Pagination.jsx';
import FilterPills from '../components/FilterPills.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import PenaltyResolveModal from '../components/PenaltyResolveModal.jsx';
import MoneyCell from '../components/MoneyCell.jsx';
import ListSummary from '../components/ListSummary.jsx';
import HorizontalMoneyBars from '../components/charts/HorizontalMoneyBars.jsx';
import TrendTile from '../components/charts/TrendTile.jsx';
import { COL } from '../lib/tableWidths.js';

const FILTERS = [
  { value: '', label: 'All' },
  { value: 'Pending', label: 'Pending' },
  { value: 'Resolved', label: 'Resolved' },
  { value: 'Waived', label: 'Waived' },
];

// One secondary line per status card — the money figure that matters for
// that state, pre-formatted (the card renders it verbatim).
const CARD_SECONDARY = {
  Pending: (row) => `${formatMoney(row.amount_total)} awaiting settlement`,
  Resolved: (row) => `${formatMoney(row.amount_total)} collected`,
  Waived: (row) => `${formatMoney(row.amount_total)} written off`,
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
    { key: 'penalty_id', header: 'Penalty', width: COL.id, render: (row) => <span className="font-medium text-gray-900">#{row.penalty_id}</span> },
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
    { key: 'days_overdue', header: 'Days late', align: 'center', width: COL.days, render: (row) => <span className="font-semibold text-red-700">{row.days_overdue}</span> },
    { key: 'daily_penalty_rate', header: 'Daily rate', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.daily_penalty_rate} /> },
    { key: 'penalty_amount', header: 'Amount', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.penalty_amount} /> },
    { key: 'status', header: 'Status', width: COL.status, render: (row) => <StatusBadge value={row.status} /> },
    {
      key: 'resolution_method',
      header: 'Method',
      render: (row) => row.resolution_method || <span className="text-gray-400">—</span>,
    },
    { key: 'assessed_at', header: 'Assessed', width: COL.date, render: (row) => formatDate(row.assessed_at) },
  ];
}

// The "All" state: a viewport-filling bento, never a table (instructor
// pattern — the table only renders once a status is chosen); mounted only
// while no filter is active, so the summary fetch and the list fetch
// never run for a view that isn't showing.
//
// 3-column 'fill-chart-last': a row of cards, then the amounts tile
// absorbs the rest of the viewport — headline peso total up top, thick
// bars centered in the stretched body (the same treatment Deposits'
// value tile uses).
const SUMMARY_SKELETON = [
  { kind: 'card' },
  { kind: 'card' },
  { kind: 'card' },
  { kind: 'chart', colSpan: 3 },
];

function PenaltiesSummary() {
  const { data, loading, error } = useSummary(getPenaltiesSummary);

  const statusRows = data?.by_status ?? [];
  const barData = statusRows.map((row) => ({ name: row.status, value: Number(row.amount_total) }));
  const assessedTotal = barData.reduce((sum, row) => sum + row.value, 0);

  const tiles = data
    ? [
        ...statusRows.map((row) => ({
          key: row.status,
          card: {
            label: row.status,
            count: row.count,
            secondary: CARD_SECONDARY[row.status]?.(row),
            // Zero-record statuses stay visible but muted (still clickable —
            // the empty filtered table is a real destination). The accent
            // dot carries each status's tone; Pending's amber marks the
            // page's open work.
            tone: row.count === 0 ? 'muted' : 'default',
            accent: toneOf(row.status),
            to: `/penalties?status=${encodeURIComponent(row.status)}`,
          },
        })),
        {
          key: 'amounts_by_status',
          colSpan: 3,
          content: (
            <TrendTile label="Penalty amounts by status" total={wholePeso.format(assessedTotal)} subLabel="assessed">
              <div className="flex h-full flex-col justify-center">
                <HorizontalMoneyBars
                  data={barData}
                  colors={STATUS_CHART_COLORS}
                  formatValue={(value) => wholePeso.format(value)}
                  emptyMessage="No penalties yet."
                  size="lg"
                />
              </div>
            </TrendTile>
          ),
        },
      ]
    : [];

  return (
    <ListSummary
      loading={loading}
      error={error}
      columns={3}
      layout="fill-chart-last"
      tiles={tiles}
      skeleton={SUMMARY_SKELETON}
    />
  );
}

// The filtered view: one full paginated table for the selected status.
// Owns the resolve modal too — rows (and therefore resolution) only exist
// here, and keeping reload() local means a resolve refreshes the very
// table it happened in without any cross-view plumbing.
function PenaltiesTable({ filter }) {
  const navigate = useNavigate();
  const columns = buildColumns(navigate);
  const [selectedId, setSelectedId] = useState(null);

  const fetchPenalties = useCallback(({ page, pageSize }) => listPenalties({ status: filter, page, pageSize }), [filter]);
  const {
    rows: penalties,
    total,
    page,
    pageSize,
    loading,
    error: loadError,
    setPage,
    setPageSize,
    reload,
  } = usePaginatedList(fetchPenalties, { status: filter }, { pageSize: 20, persist: true });

  function closeModal(resolved) {
    setSelectedId(null);
    if (resolved) reload();
  }

  return (
    <>
      {loadError && (
        <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
          {loadError}
        </div>
      )}
      <TableSection title={filter} loading={loading} fill>
        <div className="flex flex-1 flex-col gap-3">
          <Table
            className="lg:flex-1"
            columns={columns}
            rows={penalties}
            rowKey="penalty_id"
            onRowClick={(row) => setSelectedId(row.penalty_id)}
            emptyMessage={`No penalties match ${filter}.`}
          />
          <Pagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} onPageSizeChange={setPageSize} />
        </div>
      </TableSection>

      <PenaltyResolveModal
        penaltyId={selectedId}
        open={selectedId !== null}
        onClose={() => closeModal(false)}
        onResolved={() => closeModal(true)}
      />
    </>
  );
}

export default function Penalties() {
  const [searchParams, setSearchParams] = useSearchParams();
  // Filter state is DERIVED from the URL, not seeded into useState — pill
  // and card clicks push a history entry via setSearchParams, so browser
  // Back pops to the previous view (the summary), refresh keeps the
  // current one, and the dashboard's deep-links land pre-filtered. The old
  // read-once-on-mount idiom broke exactly the Back case.
  const filter = searchParams.get('status') || '';

  function setFilter(value) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set('status', value);
      else next.delete('status');
      return next;
    });
  }

  const showSummary = filter === '';

  return (
    <div className="flex flex-col gap-5 lg:min-h-full">
      <div>
        <h1 className="text-lg font-semibold text-gray-900">Penalties</h1>
        <p className="mt-0.5 text-sm text-gray-500">Late-return charges awaiting settlement or waiver.</p>
      </div>

      <FilterPills options={FILTERS} value={filter} onChange={setFilter} />

      {showSummary ? <PenaltiesSummary /> : <PenaltiesTable key={filter} filter={filter} />}
    </div>
  );
}
