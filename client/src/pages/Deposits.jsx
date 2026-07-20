import { useCallback, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { listDeposits } from '../api/deposits.js';
import { usePaginatedList } from '../hooks/usePaginatedList.js';
import { useSectionList } from '../hooks/useSectionList.js';
import { formatMoney, formatDate } from '../lib/format.js';
import { settlementStatusLabel } from '../lib/settlement.js';
import { toneOf } from '../lib/statusTones.js';
import Table from '../components/Table.jsx';
import TableSection from '../components/TableSection.jsx';
import Pagination from '../components/Pagination.jsx';
import FilterPills from '../components/FilterPills.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import DepositResolveModal from '../components/DepositResolveModal.jsx';
import MoneyCell from '../components/MoneyCell.jsx';
import { COL } from '../lib/tableWidths.js';

const FILTERS = [
  { value: '', label: 'All' },
  { value: 'Held', label: 'Held' },
  { value: 'Full Refund', label: 'Full Refund' },
  { value: 'Partial Refund', label: 'Partial Refund' },
  { value: 'Forfeited', label: 'Forfeited' },
];

// The terminal states, previewed under the Held queue in the All view.
const TERMINAL_STATUSES = ['Full Refund', 'Partial Refund', 'Forfeited'];

// The closed bars carry these one-liners so the collapsed landing reads as
// an index of the page rather than four bare words. Static by design: they
// say what the status MEANS for the money, which the count beside them
// can't, and they need no extra request to stay true.
const SECTION_SUMMARY = {
  Held: 'Money the shop is holding — not yet refunded, forfeited, or split',
  'Full Refund': 'Paid back to the customer in full',
  'Partial Refund': 'Split — part returned, part kept against charges',
  Forfeited: 'Kept by the shop in full',
};

// A second, independent facet on Deposits.uncovered_status — what a
// customer still owes AFTER a deposit was resolved. Composes with `status`
// in the URL exactly like it composes on the server (deposits.service.js's
// `list`): an explicit `?uncovered=` suppresses the server's 'Held' default.
// The grouped All view is a status-by-status stack, so an active balance
// filter always drops to the single paginated table below.
//
// 'Outstanding' is deliberately ABSENT: chasing an unpaid balance is
// settlement work, and settlement work is single-homed on the Rentals page
// (?settlement=balance_owed). Paid and Written Off stay because Rentals
// CANNOT express them — its `completed` predicate is "no Outstanding
// balance", which collapses a paid balance and a written-off one into one
// indistinguishable slice. This page is the only place that separates them,
// which is exactly what makes it the ledger.
//
// `?uncovered=Outstanding` still filters if someone deep-links it (the
// param is read below and the server still honours it); it simply has no
// pill, so FilterPills highlights nothing — a valid, readable state.
const UNCOVERED_FILTERS = [
  { value: '', label: 'All' },
  { value: 'Paid', label: 'Paid' },
  { value: 'Written Off', label: 'Written Off' },
];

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
    // A closed rental wears its derived settlement word (Unsettled / Balance
    // owed / Completed) rather than the bare 'Returned' — one vocabulary with
    // the Rentals page (lib/settlement.js). Active/Overdue keep their status.
    {
      key: 'rental_status',
      header: 'Rental status',
      width: COL.status,
      render: (row) => <StatusBadge value={settlementStatusLabel(row.rental_status, row.settlement_state)} />,
    },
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

export default function Deposits() {
  const navigate = useNavigate();
  const columns = buildColumns(navigate);
  const [searchParams, setSearchParams] = useSearchParams();
  // Filter state is DERIVED from the URL, not seeded into useState — pill
  // clicks and "View all →" links push a history entry via setSearchParams,
  // so browser Back pops to the previous view, refresh keeps the current
  // one, and the dashboard's deep-links land pre-filtered. The old
  // read-once-on-mount idiom broke exactly the Back case.
  const filter = searchParams.get('status') || '';
  const uncoveredFilter = searchParams.get('uncovered') || '';
  const [selectedId, setSelectedId] = useState(null);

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

  // Bumped every time a deposit is resolved, so the grouped "All" sections
  // (which each fetch once via their own deps) refetch and reflect the
  // deposit that just moved out of Held — mirrors what `reload()` already
  // does for the single-status paginated view below.
  const [refreshKey, setRefreshKey] = useState(0);

  const goToDeposit = (row) => setSelectedId(row.deposit_id);

  // The grouped "All" sections are a status-by-status view (Held queue +
  // terminal previews) — an active balance filter doesn't fit that shape, so
  // it always drops to the single paginated table below, even while status
  // is still 'All'. Computed here, above the fetch hooks, because it also
  // GATES them: only the view actually on screen gets to spend requests.
  const showAll = filter === '' && uncoveredFilter === '';

  // ---- "All" grouped sections ----------------------------------------------
  // Every section is a 5-row preview that drills into its own filter via
  // "View all →", Held included — so the queue reads the same as the three
  // terminal states instead of dumping its whole list inline. No summary
  // cards, no charts — those belong to the Dashboard.
  const heldSection = useSectionList(
    () => listDeposits({ status: 'Held', page: 1, pageSize: 5 }),
    [refreshKey],
    { pageSize: 5, enabled: showAll }
  );
  const fullRefundPreview = useSectionList(
    () => listDeposits({ status: 'Full Refund', page: 1, pageSize: 5 }),
    [refreshKey],
    { pageSize: 5, enabled: showAll }
  );
  const partialRefundPreview = useSectionList(
    () => listDeposits({ status: 'Partial Refund', page: 1, pageSize: 5 }),
    [refreshKey],
    { pageSize: 5, enabled: showAll }
  );
  const forfeitedPreview = useSectionList(
    () => listDeposits({ status: 'Forfeited', page: 1, pageSize: 5 }),
    [refreshKey],
    { pageSize: 5, enabled: showAll }
  );
  const terminalSections = [
    { status: 'Full Refund', section: fullRefundPreview },
    { status: 'Partial Refund', section: partialRefundPreview },
    { status: 'Forfeited', section: forfeitedPreview },
  ];

  // ---- single-status full paginated view -----------------------------------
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
  } = usePaginatedList(
    fetchDeposits,
    { status: filter, uncovered: uncoveredFilter },
    { pageSize: 10, persist: true, enabled: !showAll }
  );

  function closeModal(resolved) {
    setSelectedId(null);
    if (resolved) {
      reload();
      setRefreshKey((k) => k + 1);
    }
  }

  const listTitle = filter || (uncoveredFilter ? `Balance: ${uncoveredFilter}` : 'All');
  const listEmptyMessage =
    filter && uncoveredFilter
      ? `No deposits match ${filter} with a ${uncoveredFilter} balance.`
      : filter
        ? `No deposits match ${filter}.`
        : `No deposits have a ${uncoveredFilter} balance.`;

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-lg font-semibold text-gray-900">Deposits</h1>
        <p className="mt-0.5 text-sm text-gray-500">The money record for every rental — what was collected, refunded, kept, and still owed.</p>
      </div>

      <div className="flex flex-col gap-2">
        <FilterPills options={FILTERS} value={filter} onChange={setFilter} />
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500">Balance owed</p>
          <FilterPills options={UNCOVERED_FILTERS} value={uncoveredFilter} onChange={setUncoveredFilter} />
        </div>
      </div>

      {showAll ? (
        // Collapsed on landing, one bar per section: four stacked tables was
        // a wall of rows that buried the one queue the operator came for.
        // gap-3, not gap-6 — closed bars are a list and want to read as one.
        <div className="flex flex-col gap-3">
          <TableSection
            collapsible
            title="Held"
            titleWidthClass="w-32"
            labelWidthClass="w-48"
            tone={toneOf('Held')}
            summary={SECTION_SUMMARY.Held}
            count={heldSection.loading ? undefined : heldSection.total}
            onViewAll={heldSection.total > 0 ? () => setFilter('Held') : undefined}
            loading={heldSection.loading}
            error={heldSection.error}
            columns={columns}
            rows={heldSection.rows}
            rowKey="deposit_id"
            onRowClick={goToDeposit}
            emptyMessage="No deposits are currently Held."
          />

          {terminalSections.map(({ status, section }) => (
            <TableSection
              key={status}
              collapsible
              title={status}
              titleWidthClass="w-32"
              labelWidthClass="w-48"
              tone={toneOf(status)}
              summary={SECTION_SUMMARY[status]}
              count={section.loading ? undefined : section.total}
              loading={section.loading}
              error={section.error}
              onViewAll={section.total > 0 ? () => setFilter(status) : undefined}
              columns={columns}
              rows={section.rows}
              rowKey="deposit_id"
              onRowClick={goToDeposit}
              emptyMessage={`No deposits are ${status} yet.`}
            />
          ))}
        </div>
      ) : (
        <>
          {loadError && (
            <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
              {loadError}
            </div>
          )}
          <TableSection title={listTitle} loading={loading}>
            <div className="flex flex-col gap-3">
              <Table
                columns={columns}
                rows={deposits}
                rowKey="deposit_id"
                onRowClick={goToDeposit}
                emptyMessage={listEmptyMessage}
              />
              <Pagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} onPageSizeChange={setPageSize} />
            </div>
          </TableSection>
        </>
      )}

      <DepositResolveModal
        depositId={selectedId}
        open={selectedId !== null}
        onClose={() => closeModal(false)}
        onResolved={() => closeModal(true)}
      />
    </div>
  );
}
