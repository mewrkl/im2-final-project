import { useCallback, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { listPenalties } from '../api/penalties.js';
import { usePaginatedList } from '../hooks/usePaginatedList.js';
import { useSectionList } from '../hooks/useSectionList.js';
import { formatDate } from '../lib/format.js';
import Table from '../components/Table.jsx';
import TableSection from '../components/TableSection.jsx';
import Pagination from '../components/Pagination.jsx';
import FilterPills from '../components/FilterPills.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import PenaltyResolveModal from '../components/PenaltyResolveModal.jsx';
import MoneyCell from '../components/MoneyCell.jsx';
import { COL } from '../lib/tableWidths.js';

// Pending is the operational work queue (full section); Resolved/Waived are
// terminal end-states with unbounded history, so they get a capped preview
// with "View all ->" drilling into a single paginated table.
const FILTERS = [
  { value: '', label: 'All' },
  { value: 'Pending', label: 'Pending' },
  { value: 'Resolved', label: 'Resolved' },
  { value: 'Waived', label: 'Waived' },
];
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

export default function Penalties() {
  const navigate = useNavigate();
  const columns = buildColumns(navigate);
  const [searchParams, setSearchParams] = useSearchParams();
  // Deep-link contract shared with Rentals/Deposits: ?status= pre-selects
  // the filter pill on load.
  const [filter, setFilterState] = useState(searchParams.get('status') || '');
  const [selectedId, setSelectedId] = useState(null);

  // Mirrors Reports.jsx's round-trip idiom: filter changes write ?status=
  // back to the URL (default '' removes the param).
  function setFilter(value) {
    setFilterState(value);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set('status', value);
      else next.delete('status');
      return next;
    });
  }
  // Bumped every time a penalty is resolved/waived, so the grouped "All"
  // sections (each fetched once via an empty dep array) refetch — mirrors
  // what `reload()` already does for the single-status paginated view.
  const [refreshKey, setRefreshKey] = useState(0);

  const goToPenalty = (row) => setSelectedId(row.penalty_id);

  // ---- "All" grouped sections ----------------------------------------------
  const pendingSection = useSectionList(() => listPenalties({ status: 'Pending', page: 1, pageSize: 100 }), [refreshKey], { pageSize: 100 });
  const resolvedPreview = useSectionList(() => listPenalties({ status: 'Resolved', page: 1, pageSize: 5 }), [refreshKey], { pageSize: 5 });
  const waivedPreview = useSectionList(() => listPenalties({ status: 'Waived', page: 1, pageSize: 5 }), [refreshKey], { pageSize: 5 });
  const terminalSections = [
    { status: 'Resolved', section: resolvedPreview },
    { status: 'Waived', section: waivedPreview },
  ];

  // ---- single-status full paginated view -----------------------------------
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
    if (resolved) {
      reload();
      setRefreshKey((k) => k + 1);
    }
  }

  const showAll = filter === '';

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-lg font-semibold text-gray-900">Penalties</h1>
        <p className="mt-0.5 text-sm text-gray-500">Late-return charges awaiting settlement or waiver.</p>
      </div>

      <FilterPills options={FILTERS} value={filter} onChange={setFilter} />

      {showAll ? (
        <div className="flex flex-col gap-6">
          <TableSection
            title="Pending"
            count={pendingSection.total}
            onViewAll={pendingSection.total > pendingSection.rows.length ? () => setFilter('Pending') : undefined}
            loading={pendingSection.loading}
            error={pendingSection.error}
            columns={columns}
            rows={pendingSection.rows}
            rowKey="penalty_id"
            onRowClick={goToPenalty}
            emptyMessage="No penalties are currently Pending."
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
              rowKey="penalty_id"
              onRowClick={goToPenalty}
              emptyMessage={`No penalties are ${status} yet.`}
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
          <TableSection title={filter} loading={loading}>
            <div className="flex flex-col gap-3">
              <Table
                columns={columns}
                rows={penalties}
                rowKey="penalty_id"
                onRowClick={goToPenalty}
                emptyMessage={`No penalties match ${filter}.`}
              />
              <Pagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} onPageSizeChange={setPageSize} />
            </div>
          </TableSection>
        </>
      )}

      <PenaltyResolveModal
        penaltyId={selectedId}
        open={selectedId !== null}
        onClose={() => closeModal(false)}
        onResolved={() => closeModal(true)}
      />
    </div>
  );
}
