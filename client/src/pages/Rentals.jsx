import { useCallback, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { listRentals, listOverdueRentals } from '../api/rentals.js';
import { usePaginatedList } from '../hooks/usePaginatedList.js';
import { useSectionList } from '../hooks/useSectionList.js';
import { formatMoney, formatDate } from '../lib/format.js';
import Table from '../components/Table.jsx';
import TableSection from '../components/TableSection.jsx';
import Pagination from '../components/Pagination.jsx';
import FilterPills from '../components/FilterPills.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import Button from '../components/Button.jsx';
import { PlusIcon } from '../components/icons.jsx';

// Filter pills shown up top. Reserved + Cancelled are deliberately NOT
// prominent pills (owner's call, per the Workstream D plan) — they live
// behind the collapsed "Other" section in the All view and are reachable
// there via their own "View all ->", which sets `filter` to one of them
// even though no pill targets it directly.
const FILTERS = [
  { value: '', label: 'All' },
  { value: 'Active', label: 'Active' },
  { value: 'Overdue', label: 'Overdue' },
  { value: 'Returned', label: 'Returned' },
];
const OTHER_STATUSES = ['Reserved', 'Cancelled'];

const BASE_COLUMNS = [
  { key: 'rental_id', header: 'ID', render: (row) => <span className="font-medium text-gray-900">#{row.rental_id}</span> },
  { key: 'customer_name', header: 'Customer' },
  { key: 'rental_date', header: 'Rental date', render: (row) => formatDate(row.rental_date) },
  { key: 'expected_return_date', header: 'Expected return', render: (row) => formatDate(row.expected_return_date) },
  {
    key: 'actual_return_date',
    header: 'Actual return',
    render: (row) => (row.actual_return_date ? formatDate(row.actual_return_date) : <span className="text-gray-400">— out</span>),
  },
  { key: 'status', header: 'Status', render: (row) => <StatusBadge value={row.status} /> },
  { key: 'item_count', header: 'Items', align: 'center' },
  { key: 'total_amount', header: 'Total', align: 'right', render: (row) => formatMoney(row.total_amount) },
];

const OVERDUE_COLUMNS = [
  ...BASE_COLUMNS.slice(0, 5),
  {
    key: 'days_overdue',
    header: 'Days overdue',
    align: 'center',
    render: (row) => <span className="font-semibold text-red-700">{row.days_overdue}</span>,
  },
  ...BASE_COLUMNS.slice(5),
];

export default function Rentals() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  // Deep-link contract from the Dashboard stat tiles: ?status=Active or
  // ?status=Overdue pre-selects that filter on load. Read once on mount.
  const initialStatus = searchParams.get('status') || '';
  const [filter, setFilterState] = useState(initialStatus);
  const [otherOpen, setOtherOpen] = useState(false);

  // Mirrors Reports.jsx's round-trip idiom: filter changes (pill clicks,
  // "View all ->" links) write ?status= back to the URL so refresh/back/
  // copy-URL preserve the selection; the default ('' == All) removes the
  // param instead of writing an empty value.
  function setFilter(value) {
    setFilterState(value);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set('status', value);
      else next.delete('status');
      return next;
    });
  }

  const goToRental = (row) => navigate(`/rentals/${row.rental_id}`);

  // ---- "All" grouped sections -------------------------------------------
  const activeSection = useSectionList(() => listRentals({ status: 'Active', page: 1, pageSize: 100 }), [], { pageSize: 100 });
  const overdueSection = useSectionList(() => listOverdueRentals().then((rows) => ({ rows, total: rows.length })), [], {});
  const returnedPreview = useSectionList(() => listRentals({ status: 'Returned', page: 1, pageSize: 5 }), [], { pageSize: 5 });

  // "Other" (Reserved + Cancelled) — collapsed by default, fetched lazily
  // only once the presenter actually opens it.
  const reservedPreview = useSectionList(
    () => (otherOpen ? listRentals({ status: 'Reserved', page: 1, pageSize: 5 }) : Promise.resolve({ rows: [], total: 0 })),
    [otherOpen],
    { pageSize: 5 }
  );
  const cancelledPreview = useSectionList(
    () => (otherOpen ? listRentals({ status: 'Cancelled', page: 1, pageSize: 5 }) : Promise.resolve({ rows: [], total: 0 })),
    [otherOpen],
    { pageSize: 5 }
  );

  // ---- single-status full view -------------------------------------------
  // Overdue keeps the dedicated, unpaginated operational-queue endpoint
  // (small by nature, and the only source of `days_overdue`) instead of
  // `usePaginatedList` — same choice the pre-Workstream-D "Overdue" tab
  // made.
  const singleFetch = useCallback(({ page, pageSize }) => listRentals({ status: filter, page, pageSize }), [filter]);
  const singleList = usePaginatedList(singleFetch, { status: filter }, { pageSize: 20 });

  const isOverdueOnly = filter === 'Overdue';
  const showAll = filter === '';

  const singleColumns = isOverdueOnly ? OVERDUE_COLUMNS : BASE_COLUMNS;
  const singleRows = isOverdueOnly ? overdueSection.rows : singleList.rows;
  const singleLoading = isOverdueOnly ? overdueSection.loading : singleList.loading;
  const singleError = isOverdueOnly ? overdueSection.error : singleList.error;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold text-gray-900">Rentals</h1>
          <p className="mt-0.5 text-sm text-gray-500">Every rental transaction, from checkout to return.</p>
        </div>
        <Button variant="primary" icon={<PlusIcon />} onClick={() => navigate('/rentals/new')}>
          New Rental
        </Button>
      </div>

      <FilterPills options={FILTERS} value={filter} onChange={setFilter} />

      {showAll ? (
        <div className="flex flex-col gap-6">
          <TableSection
            title="Active"
            count={activeSection.total}
            loading={activeSection.loading}
            error={activeSection.error}
            columns={BASE_COLUMNS}
            rows={activeSection.rows}
            rowKey="rental_id"
            onRowClick={goToRental}
            emptyMessage="No active rentals right now."
          />

          <TableSection
            title="Overdue"
            count={overdueSection.total}
            loading={overdueSection.loading}
            error={overdueSection.error}
            columns={OVERDUE_COLUMNS}
            rows={overdueSection.rows}
            rowKey="rental_id"
            onRowClick={goToRental}
            emptyMessage="No overdue rentals right now."
          />

          <TableSection
            title="Returned"
            count={returnedPreview.total}
            loading={returnedPreview.loading}
            error={returnedPreview.error}
            onViewAll={returnedPreview.total > 0 ? () => setFilter('Returned') : undefined}
            columns={BASE_COLUMNS}
            rows={returnedPreview.rows}
            rowKey="rental_id"
            onRowClick={goToRental}
            emptyMessage="No returned rentals yet."
          />

          <section className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => setOtherOpen((v) => !v)}
              className="flex w-fit items-center gap-1.5 text-sm font-medium text-gray-500 hover:text-gray-700"
            >
              <span>{otherOpen ? '▾' : '▸'}</span>
              Other (Reserved, Cancelled)
            </button>
            {otherOpen && (
              <div className="flex flex-col gap-6 pl-4">
                <TableSection
                  title="Reserved"
                  count={reservedPreview.total}
                  loading={reservedPreview.loading}
                  error={reservedPreview.error}
                  onViewAll={reservedPreview.total > 0 ? () => setFilter('Reserved') : undefined}
                  columns={BASE_COLUMNS}
                  rows={reservedPreview.rows}
                  rowKey="rental_id"
                  onRowClick={goToRental}
                  emptyMessage="No reserved rentals."
                />
                <TableSection
                  title="Cancelled"
                  count={cancelledPreview.total}
                  loading={cancelledPreview.loading}
                  error={cancelledPreview.error}
                  onViewAll={cancelledPreview.total > 0 ? () => setFilter('Cancelled') : undefined}
                  columns={BASE_COLUMNS}
                  rows={cancelledPreview.rows}
                  rowKey="rental_id"
                  onRowClick={goToRental}
                  emptyMessage="No cancelled rentals."
                />
              </div>
            )}
          </section>
        </div>
      ) : (
        <>
          {singleError && (
            <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
              {singleError}
            </div>
          )}
          <TableSection title={filter} loading={singleLoading}>
            <div className="flex flex-col gap-3">
              <Table
                columns={singleColumns}
                rows={singleRows}
                rowKey="rental_id"
                onRowClick={goToRental}
                emptyMessage={`No ${filter.toLowerCase()} rentals.`}
              />
              {!isOverdueOnly && (
                <Pagination page={singleList.page} pageSize={singleList.pageSize} total={singleList.total} onPageChange={singleList.setPage} />
              )}
            </div>
          </TableSection>
        </>
      )}
    </div>
  );
}
