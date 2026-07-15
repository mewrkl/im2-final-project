import { useCallback, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { listDeposits } from '../api/deposits.js';
import { usePaginatedList } from '../hooks/usePaginatedList.js';
import { useSectionList } from '../hooks/useSectionList.js';
import { formatMoney, formatDate } from '../lib/format.js';
import Table from '../components/Table.jsx';
import TableSection from '../components/TableSection.jsx';
import Pagination from '../components/Pagination.jsx';
import FilterPills from '../components/FilterPills.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import DepositResolveModal from '../components/DepositResolveModal.jsx';
import MoneyCell from '../components/MoneyCell.jsx';
import { COL } from '../lib/tableWidths.js';

// Held is the operational work queue (full section); the other three are
// terminal end-states with unbounded history, so they get a capped preview
// with "View all ->" drilling into a single paginated table.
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
// `list`): an explicit `?uncovered=` suppresses the server's 'Held' default,
// so leaving the status pill on "All" while filtering by balance is the
// correct, honest combination — a Held deposit's balance is always NULL by
// construction, so "Held" + any balance is structurally empty.
const UNCOVERED_FILTERS = [
  { value: '', label: 'All' },
  { value: 'Outstanding', label: 'Outstanding' },
  { value: 'Paid', label: 'Paid' },
  { value: 'Written Off', label: 'Written Off' },
];
const COLUMNS_BASE = (navigate) => [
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

export default function Deposits() {
  const navigate = useNavigate();
  const columns = COLUMNS_BASE(navigate);
  const [searchParams, setSearchParams] = useSearchParams();
  // Deep-link (e.g. the dashboard "Held deposits" tile → /deposits?status=Held)
  // pre-selects the matching filter pill, mirroring Rentals/Inventory.
  const [filter, setFilterState] = useState(searchParams.get('status') || '');
  const [uncoveredFilter, setUncoveredFilterState] = useState(searchParams.get('uncovered') || '');
  const [selectedId, setSelectedId] = useState(null);

  // Mirrors Reports.jsx's round-trip idiom: filter changes write ?status=
  // back to the URL (default '' removes the param) so refresh/back/copy-URL
  // preserve the selected filter.
  function setFilter(value) {
    setFilterState(value);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set('status', value);
      else next.delete('status');
      return next;
    });
  }

  // Same round-trip, on the independent ?uncovered= facet (dashboard's
  // "Outstanding balances" tile deep-links here as
  // /deposits?uncovered=Outstanding).
  function setUncoveredFilter(value) {
    setUncoveredFilterState(value);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set('uncovered', value);
      else next.delete('uncovered');
      return next;
    });
  }
  // Bumped every time a deposit is resolved, so the grouped "All" sections
  // (which each fetch once via an empty dep array) refetch and reflect the
  // deposit that just moved out of Held — mirrors what `reload()` already
  // does for the single-status paginated view below.
  const [refreshKey, setRefreshKey] = useState(0);

  const goToDeposit = (row) => setSelectedId(row.deposit_id);

  // ---- "All" grouped sections ----------------------------------------------
  const heldSection = useSectionList(() => listDeposits({ status: 'Held', page: 1, pageSize: 100 }), [refreshKey], { pageSize: 100 });
  const fullRefundPreview = useSectionList(() => listDeposits({ status: 'Full Refund', page: 1, pageSize: 5 }), [refreshKey], { pageSize: 5 });
  const partialRefundPreview = useSectionList(() => listDeposits({ status: 'Partial Refund', page: 1, pageSize: 5 }), [refreshKey], { pageSize: 5 });
  const forfeitedPreview = useSectionList(() => listDeposits({ status: 'Forfeited', page: 1, pageSize: 5 }), [refreshKey], { pageSize: 5 });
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
  } = usePaginatedList(fetchDeposits, { status: filter, uncovered: uncoveredFilter }, { pageSize: 20, persist: true });

  function closeModal(resolved) {
    setSelectedId(null);
    if (resolved) {
      reload();
      setRefreshKey((k) => k + 1);
    }
  }

  // The grouped "All" sections are a status-status view (Held queue +
  // terminal previews) — an active balance filter doesn't fit that shape, so
  // it always drops to the single paginated table below, even while status
  // is still 'All'.
  const showAll = filter === '' && uncoveredFilter === '';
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
        <p className="mt-0.5 text-sm text-gray-500">Held liabilities awaiting refund, forfeiture, or partial resolution.</p>
      </div>

      <div className="flex flex-col gap-2">
        <FilterPills options={FILTERS} value={filter} onChange={setFilter} />
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500">Balance owed</p>
          <FilterPills options={UNCOVERED_FILTERS} value={uncoveredFilter} onChange={setUncoveredFilter} />
        </div>
      </div>

      {showAll ? (
        <div className="flex flex-col gap-6">
          <TableSection
            title="Held"
            count={heldSection.total}
            onViewAll={heldSection.total > heldSection.rows.length ? () => setFilter('Held') : undefined}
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
              title={status}
              count={section.total}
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
