import { useCallback, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { listRentals, listOverdueRentals } from '../api/rentals.js';
import { usePaginatedList } from '../hooks/usePaginatedList.js';
import { useSectionList } from '../hooks/useSectionList.js';
import { formatDate } from '../lib/format.js';
import Table from '../components/Table.jsx';
import TableSection from '../components/TableSection.jsx';
import Pagination from '../components/Pagination.jsx';
import FilterPills from '../components/FilterPills.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import Button from '../components/Button.jsx';
import MoneyCell from '../components/MoneyCell.jsx';
import { PlusIcon } from '../components/icons.jsx';
import Field from '../components/form/Field.jsx';
import TextInput from '../components/form/TextInput.jsx';
import { COL } from '../lib/tableWidths.js';

// Filter pills shown up top. Reserved + Cancelled are deliberately NOT
// prominent pills (owner's call) — they live behind the collapsed "Other"
// section in the All view and are reachable there via their own "View
// all ->", which sets `filter` to one of them even though no pill targets
// it directly.
const FILTERS = [
  { value: '', label: 'All' },
  { value: 'Active', label: 'Active' },
  { value: 'Overdue', label: 'Overdue' },
  { value: 'Returned', label: 'Returned' },
];
const OTHER_STATUSES = ['Reserved', 'Cancelled'];

const BASE_COLUMNS = [
  { key: 'rental_id', header: 'ID', width: COL.id, render: (row) => <span className="font-medium text-gray-900">#{row.rental_id}</span> },
  { key: 'customer_name', header: 'Customer' },
  { key: 'rental_date', header: 'Rental date', width: COL.date, render: (row) => formatDate(row.rental_date) },
  { key: 'expected_return_date', header: 'Expected return', width: COL.date, render: (row) => formatDate(row.expected_return_date) },
  {
    key: 'actual_return_date',
    header: 'Actual return',
    width: COL.date,
    render: (row) => (row.actual_return_date ? formatDate(row.actual_return_date) : <span className="text-gray-400">— out</span>),
  },
  {
    key: 'status',
    header: 'Status',
    width: COL.status,
    truncate: false, // badge + day-count composite — a truncating wrapper could clip it
    // Only the overdue endpoint (listOverdueRentals) supplies days_overdue;
    // rows from the generic list render just the badge.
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

export default function Rentals() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  // Deep-link contract from the Dashboard stat tiles: ?status=Active or
  // ?status=Overdue pre-selects that filter on load. Read once on mount.
  const initialStatus = searchParams.get('status') || '';
  const [filter, setFilterState] = useState(initialStatus);
  const [otherOpen, setOtherOpen] = useState(false);

  // Search (customer name or rental #), round-tripped through ?search= the
  // same way ?status= already is — mirrors Customers/Inventory's debounced
  // search-box idiom.
  const [searchInput, setSearchInput] = useState(searchParams.get('search') || '');
  const [searchFilter, setSearchFilter] = useState((searchParams.get('search') || '').trim());
  const debounceRef = useRef(null);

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

  function handleSearchChange(value) {
    setSearchInput(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      const trimmed = value.trim();
      setSearchFilter(trimmed);
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        if (trimmed) next.set('search', trimmed);
        else next.delete('search');
        return next;
      });
    }, 300);
  }

  const goToRental = (row) => navigate(`/rentals/${row.rental_id}`);

  // ---- "All" grouped sections -------------------------------------------
  // Truncation guard: each operational section is capped at 100 rows, and
  // surfaces "View all ->" the moment its own total exceeds what's actually
  // rendered — the same preview->drill affordance the terminal sections
  // below already use, so a full section never silently reads as "that's
  // everything".
  const activeSection = useSectionList(() => listRentals({ status: 'Active', search: searchFilter || undefined, page: 1, pageSize: 100 }), [searchFilter], { pageSize: 100 });
  const overdueSection = useSectionList(() => listOverdueRentals({ search: searchFilter || undefined, page: 1, pageSize: 100 }), [searchFilter], { pageSize: 100 });
  const returnedPreview = useSectionList(() => listRentals({ status: 'Returned', search: searchFilter || undefined, page: 1, pageSize: 5 }), [searchFilter], { pageSize: 5 });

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
  // Overdue keeps the dedicated operational-queue endpoint (the only source
  // of `days_overdue`) instead of the generic `listRentals` — but goes
  // through the same `usePaginatedList`/`Pagination` machinery as every
  // other status, rather than fetching every overdue rental unbounded.
  const isOverdueOnly = filter === 'Overdue';
  const singleFetch = useCallback(
    ({ page, pageSize }) =>
      isOverdueOnly
        ? listOverdueRentals({ search: searchFilter || undefined, page, pageSize })
        : listRentals({ status: filter, search: searchFilter || undefined, page, pageSize }),
    [filter, isOverdueOnly, searchFilter]
  );
  const singleList = usePaginatedList(
    singleFetch,
    { status: filter, search: searchFilter },
    { pageSize: 20, persist: true }
  );

  const showAll = filter === '';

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

      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <FilterPills options={FILTERS} value={filter} onChange={setFilter} />
        <div className="max-w-sm sm:w-64">
          <Field label="Search">
            <TextInput
              type="search"
              placeholder="Customer or rental #…"
              value={searchInput}
              onChange={(event) => handleSearchChange(event.target.value)}
              aria-label="Search rentals"
            />
          </Field>
        </div>
      </div>

      {showAll ? (
        <div className="flex flex-col gap-6">
          <TableSection
            title="Active"
            count={activeSection.total}
            onViewAll={activeSection.total > activeSection.rows.length ? () => setFilter('Active') : undefined}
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
            onViewAll={overdueSection.total > overdueSection.rows.length ? () => setFilter('Overdue') : undefined}
            loading={overdueSection.loading}
            error={overdueSection.error}
            columns={BASE_COLUMNS}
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
          {singleList.error && (
            <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
              {singleList.error}
            </div>
          )}
          <TableSection title={filter} loading={singleList.loading}>
            <div className="flex flex-col gap-3">
              <Table
                columns={BASE_COLUMNS}
                rows={singleList.rows}
                rowKey="rental_id"
                onRowClick={goToRental}
                emptyMessage={`No ${filter.toLowerCase()} rentals.`}
              />
              <Pagination
                page={singleList.page}
                pageSize={singleList.pageSize}
                total={singleList.total}
                onPageChange={singleList.setPage}
                onPageSizeChange={singleList.setPageSize}
              />
            </div>
          </TableSection>
        </>
      )}
    </div>
  );
}
