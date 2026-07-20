import { useCallback, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { listCustomers, setCustomerActive } from '../api/customers.js';
import { ApiError } from '../api/client.js';
import { usePaginatedList } from '../hooks/usePaginatedList.js';
import { useSectionList } from '../hooks/useSectionList.js';
import Table from '../components/Table.jsx';
import TableSection from '../components/TableSection.jsx';
import Pagination from '../components/Pagination.jsx';
import FilterPills from '../components/FilterPills.jsx';
import Modal from '../components/Modal.jsx';
import CustomerFormModal from '../components/CustomerFormModal.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import Button from '../components/Button.jsx';
import { PlusIcon } from '../components/icons.jsx';
import TextInput from '../components/form/TextInput.jsx';
import { COL } from '../lib/tableWidths.js';
import { toneOf } from '../lib/statusTones.js';

// Active/inactive filter pill — mirrors Staff's ACTIVE_FILTERS idiom.
const ACTIVE_FILTERS = [
  { value: '', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' },
];

// The closed bars carry these one-liners so the collapsed landing reads as
// an index of the page rather than two bare words. Static by design: they
// say what the section MEANS, which the count beside them can't, and they
// need no extra request to stay true.
const SECTION_SUMMARY = {
  Active: 'Eligible to rent — can be booked into a new rental today',
  Inactive: 'Deactivated — blocked from new rentals until reactivated',
};

function formatGovId(row) {
  if (!row.gov_id_type || !row.gov_id_last4) {
    return <span className="text-gray-400">—</span>;
  }
  return (
    <span>
      {row.gov_id_type} <span className="tracking-wider text-gray-500">••••{row.gov_id_last4}</span>
    </span>
  );
}

function buildColumns({ openEditModal, requestToggle }) {
  return [
    {
      key: 'name',
      header: 'Name',
      render: (row) => (
        <span className="font-medium text-gray-900">
          {row.last_name}, {row.first_name}
        </span>
      ),
    },
    { key: 'phone', header: 'Phone', width: COL.phone, render: (row) => row.phone || <span className="text-gray-400">—</span> },
    { key: 'email', header: 'Email', render: (row) => row.email || <span className="text-gray-400">—</span> },
    { key: 'gov_id', header: 'Gov-ID', width: COL.serial, render: formatGovId },
    {
      key: 'status',
      header: 'Status',
      width: COL.status,
      render: (row) => <StatusBadge value={row.is_active ? 'Active' : 'Inactive'} />,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      width: COL.actions,
      truncate: false,
      render: (row) => (
        <div className="flex justify-end gap-2">
          <Button
            variant="secondary"
            className="px-3 py-1.5 text-xs"
            onClick={(event) => {
              event.stopPropagation();
              openEditModal(row);
            }}
          >
            Edit
          </Button>
          <Button
            variant={row.is_active ? 'secondary' : 'primary'}
            className="px-3 py-1.5 text-xs"
            onClick={(event) => {
              event.stopPropagation();
              requestToggle(row);
            }}
          >
            {row.is_active ? 'Deactivate' : 'Reactivate'}
          </Button>
        </div>
      ),
    },
  ];
}

export default function Customers() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  // Active/inactive filter is URL-derived (pill clicks and "View all →"
  // links push a history entry, so browser Back pops to the previous view).
  const active = ['active', 'inactive'].includes(searchParams.get('active')) ? searchParams.get('active') : '';
  // Search is also URL-derived for the deep-link/refresh cases, but the
  // input itself keeps local state for responsive typing; the debounced
  // write below uses `replace: true` so every keystroke doesn't spam the
  // history stack the way a pill click's `push` is meant to.
  const search = searchParams.get('search') || '';
  const [searchInput, setSearchInput] = useState(search);
  const debounceRef = useRef(null);
  const isActiveParam = active === '' ? undefined : active === 'active';

  // Bumped after a create/edit/activate-toggle so both the grouped sections
  // and whichever table is mounted refetch — the modals live here, not
  // inside a table component, precisely because a save can happen from the
  // grouped view (Add customer) where no single table owns the rows.
  const [refreshKey, setRefreshKey] = useState(0);

  const [modalMode, setModalMode] = useState(null); // null | 'create' | 'edit'
  const [editingCustomer, setEditingCustomer] = useState(null);

  const [confirmTarget, setConfirmTarget] = useState(null); // customer row pending activate/deactivate
  const [confirmPending, setConfirmPending] = useState(false);
  const [confirmError, setConfirmError] = useState('');

  function setActiveFilter(value) {
    // Preserves the current search text across a pill switch — pill clicks
    // narrow the active/inactive facet, not the search facet.
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set('active', value);
      else next.delete('active');
      return next;
    });
  }

  function handleSearchChange(value) {
    setSearchInput(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      const trimmed = value.trim();
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (trimmed) next.set('search', trimmed);
          else next.delete('search');
          return next;
        },
        { replace: true }
      );
    }, 300);
  }

  function openCreateModal() {
    setEditingCustomer(null);
    setModalMode('create');
  }

  function openEditModal(row) {
    setEditingCustomer(row);
    setModalMode('edit');
  }

  function closeModal() {
    setModalMode(null);
  }

  function handleCustomerSaved() {
    setModalMode(null);
    setRefreshKey((k) => k + 1);
  }

  async function handleConfirmToggle() {
    if (!confirmTarget) return;
    setConfirmPending(true);
    setConfirmError('');
    try {
      await setCustomerActive(confirmTarget.customer_id, !confirmTarget.is_active);
      setConfirmTarget(null);
      setRefreshKey((k) => k + 1);
    } catch (err) {
      // Keep the confirm dialog open so the staffer can retry, but show why
      // it failed instead of just stopping the spinner silently.
      setConfirmError(err instanceof ApiError ? err.message : 'Could not update this customer. Please try again.');
    } finally {
      setConfirmPending(false);
    }
  }

  function requestToggle(row) {
    setConfirmError('');
    setConfirmTarget(row);
  }

  const columns = buildColumns({ openEditModal, requestToggle });
  const goToCustomer = (row) => navigate(`/customers/${row.customer_id}`);

  // Computed above the fetch hooks because it also GATES them: only the view
  // actually on screen gets to spend requests. A search narrows the grouped
  // sections rather than collapsing the page, so only `?active=` flips this.
  const showAll = active === '';

  // ---- "All" grouped sections ----------------------------------------------
  // Same preview→drill model as the other list pages: a 5-row preview per
  // section, each with its own "View all →" that flips the Active/Inactive
  // pill to the full paginated table below. A search narrows BOTH sections
  // rather than collapsing the page to one flat table.
  const activeSection = useSectionList(
    () => listCustomers(search, { isActive: true, page: 1, pageSize: 5 }),
    [search, refreshKey],
    { pageSize: 5, enabled: showAll }
  );
  const inactiveSection = useSectionList(
    () => listCustomers(search, { isActive: false, page: 1, pageSize: 5 }),
    [search, refreshKey],
    { pageSize: 5, enabled: showAll }
  );

  // ---- single-facet full paginated view -------------------------------------
  const fetchCustomers = useCallback(
    ({ page, pageSize }) => listCustomers(search, { isActive: isActiveParam, page, pageSize }),
    [search, isActiveParam]
  );
  const {
    rows: customers,
    total,
    page,
    pageSize,
    loading,
    error: loadError,
    setPage,
    setPageSize,
  } = usePaginatedList(
    fetchCustomers,
    { search, isActive: isActiveParam, refreshKey },
    { persist: true, enabled: !showAll }
  );

  const listTitle = active === 'active' ? 'Active' : 'Inactive';

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold text-gray-900">Customers</h1>
          <p className="mt-0.5 text-sm text-gray-500">
            Search by name, phone, or gov-ID reference (last 4 digits or full number).
          </p>
        </div>
        <Button variant="primary" icon={<PlusIcon />} onClick={openCreateModal}>
          New Customer
        </Button>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <FilterPills options={ACTIVE_FILTERS} value={active} onChange={setActiveFilter} />
        <div className="max-w-sm sm:w-72">
          <TextInput
            type="search"
            placeholder="Search customers…"
            value={searchInput}
            onChange={(event) => handleSearchChange(event.target.value)}
            aria-label="Search customers"
          />
        </div>
      </div>

      {showAll ? (
        // Collapsed on landing, one bar per section — gap-3, not gap-6:
        // closed bars are a list and want to read as one.
        <div className="flex flex-col gap-3">
          <TableSection
            collapsible
            title="Active"
            titleWidthClass="w-20"
            labelWidthClass="w-36"
            tone={toneOf('Active')}
            summary={SECTION_SUMMARY.Active}
            count={activeSection.loading ? undefined : activeSection.total}
            onViewAll={activeSection.total > activeSection.rows.length ? () => setActiveFilter('active') : undefined}
            loading={activeSection.loading}
            error={activeSection.error}
            columns={columns}
            rows={activeSection.rows}
            rowKey="customer_id"
            onRowClick={goToCustomer}
            emptyMessage="No active customers match this filter."
          />
          <TableSection
            collapsible
            title="Inactive"
            titleWidthClass="w-20"
            labelWidthClass="w-36"
            tone={toneOf('Inactive')}
            summary={SECTION_SUMMARY.Inactive}
            count={inactiveSection.loading ? undefined : inactiveSection.total}
            onViewAll={inactiveSection.total > inactiveSection.rows.length ? () => setActiveFilter('inactive') : undefined}
            loading={inactiveSection.loading}
            error={inactiveSection.error}
            columns={columns}
            rows={inactiveSection.rows}
            rowKey="customer_id"
            onRowClick={goToCustomer}
            emptyMessage="No inactive customers match this filter."
          />
        </div>
      ) : (
        <>
          {loadError && (
            <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
              {loadError}
            </div>
          )}
          <TableSection title={listTitle} count={loading ? undefined : total} loading={loading}>
            <div className="flex flex-col gap-3">
              <Table
                columns={columns}
                rows={customers}
                rowKey="customer_id"
                onRowClick={goToCustomer}
                emptyMessage={search ? 'No customers match your search.' : 'No customers registered yet.'}
              />
              <Pagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} onPageSizeChange={setPageSize} />
            </div>
          </TableSection>
        </>
      )}

      <CustomerFormModal
        open={modalMode !== null}
        onClose={closeModal}
        mode={modalMode ?? 'create'}
        initialValues={editingCustomer}
        onSaved={handleCustomerSaved}
      />

      <Modal
        open={confirmTarget !== null}
        onClose={() => !confirmPending && setConfirmTarget(null)}
        title={confirmTarget?.is_active ? 'Deactivate customer?' : 'Reactivate customer?'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmTarget(null)} disabled={confirmPending}>
              Cancel
            </Button>
            <Button
              variant={confirmTarget?.is_active ? 'danger' : 'primary'}
              loading={confirmPending}
              onClick={handleConfirmToggle}
            >
              {confirmTarget?.is_active ? 'Deactivate' : 'Reactivate'}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-2">
          <p className="text-sm text-gray-600">
            {confirmTarget?.is_active
              ? `${confirmTarget?.first_name} ${confirmTarget?.last_name} will be blocked from new rentals until reactivated.`
              : `${confirmTarget?.first_name} ${confirmTarget?.last_name} will be able to rent equipment again.`}
          </p>
          {confirmError && (
            <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
              {confirmError}
            </p>
          )}
        </div>
      </Modal>
    </div>
  );
}
