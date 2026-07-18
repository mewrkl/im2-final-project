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
import Spinner from '../components/Spinner.jsx';
import TextInput from '../components/form/TextInput.jsx';
import { COL } from '../lib/tableWidths.js';

// Active/inactive filter pill — mirrors Staff's ACTIVE_FILTERS idiom.
const ACTIVE_FILTERS = [
  { value: '', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' },
];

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

export default function Customers() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  // Search, round-tripped through ?search= (mirrors Inventory's idiom —
  // read once on mount so a deep link or a reload preserves it).
  const [searchInput, setSearchInput] = useState(searchParams.get('search') || '');
  const [searchFilter, setSearchFilter] = useState((searchParams.get('search') || '').trim());

  // Active/inactive filter pill, round-tripped through ?active= (mirrors
  // Staff's idiom).
  const initialActiveFilter = ['active', 'inactive'].includes(searchParams.get('active'))
    ? searchParams.get('active')
    : '';
  const [activeFilter, setActiveFilterState] = useState(initialActiveFilter);
  const isActiveParam = activeFilter === '' ? undefined : activeFilter === 'active';

  function setActiveFilter(value) {
    setActiveFilterState(value);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set('active', value);
      else next.delete('active');
      return next;
    });
  }

  const [modalMode, setModalMode] = useState(null); // null | 'create' | 'edit'
  const [editingCustomer, setEditingCustomer] = useState(null);

  const [confirmTarget, setConfirmTarget] = useState(null); // customer row pending activate/deactivate
  const [confirmPending, setConfirmPending] = useState(false);
  const [confirmError, setConfirmError] = useState('');

  const debounceRef = useRef(null);

  // "All" grouped view — same preview->drill model as Inventory: a 5-row
  // preview per section, each with its own "View all ->" that flips the
  // Active/Inactive filter pill to the full paginated table below.
  const activeSection = useSectionList(
    () => listCustomers(searchFilter, { isActive: true, page: 1, pageSize: 5 }),
    [searchFilter],
    { pageSize: 5 }
  );
  const inactiveSection = useSectionList(
    () => listCustomers(searchFilter, { isActive: false, page: 1, pageSize: 5 }),
    [searchFilter],
    { pageSize: 5 }
  );

  const fetchCustomers = useCallback(
    ({ page, pageSize }) => listCustomers(searchFilter, { isActive: isActiveParam, page, pageSize }),
    [searchFilter, isActiveParam]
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
    reload,
  } = usePaginatedList(fetchCustomers, { search: searchFilter, isActive: isActiveParam }, { persist: true });

  // Debounced search (~300ms), round-tripped to ?search=.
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

  async function handleCustomerSaved() {
    setModalMode(null);
    await reload();
  }

  async function handleConfirmToggle() {
    if (!confirmTarget) return;
    setConfirmPending(true);
    setConfirmError('');
    try {
      await setCustomerActive(confirmTarget.customer_id, !confirmTarget.is_active);
      setConfirmTarget(null);
      await reload();
    } catch (err) {
      // Keep the confirm dialog open so the staffer can retry, but show why
      // it failed instead of just stopping the spinner silently.
      setConfirmError(err instanceof ApiError ? err.message : 'Could not update this customer. Please try again.');
    } finally {
      setConfirmPending(false);
    }
  }

  const columns = [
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
              setConfirmError('');
              setConfirmTarget(row);
            }}
          >
            {row.is_active ? 'Deactivate' : 'Reactivate'}
          </Button>
        </div>
      ),
    },
  ];

  const showAll = activeFilter === '';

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
        <FilterPills options={ACTIVE_FILTERS} value={activeFilter} onChange={setActiveFilter} />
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

      {!showAll && loadError && (
        <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
          {loadError}
        </div>
      )}

      {showAll ? (
        <div className="flex flex-col gap-6">
          <TableSection
            title="Active"
            count={activeSection.total}
            onViewAll={activeSection.total > activeSection.rows.length ? () => setActiveFilter('active') : undefined}
            loading={activeSection.loading}
            error={activeSection.error}
            columns={columns}
            rows={activeSection.rows}
            rowKey="customer_id"
            onRowClick={(row) => navigate(`/customers/${row.customer_id}`)}
            emptyMessage="No active customers match this filter."
          />
          <TableSection
            title="Inactive"
            count={inactiveSection.total}
            onViewAll={inactiveSection.total > inactiveSection.rows.length ? () => setActiveFilter('inactive') : undefined}
            loading={inactiveSection.loading}
            error={inactiveSection.error}
            columns={columns}
            rows={inactiveSection.rows}
            rowKey="customer_id"
            onRowClick={(row) => navigate(`/customers/${row.customer_id}`)}
            emptyMessage="No inactive customers match this filter."
          />
        </div>
      ) : loading ? (
        <div className="flex justify-center py-16">
          <Spinner size="lg" />
        </div>
      ) : (
        <>
          <Table
            columns={columns}
            rows={customers}
            rowKey="customer_id"
            onRowClick={(row) => navigate(`/customers/${row.customer_id}`)}
            emptyMessage={searchFilter ? 'No customers match your search.' : 'No customers registered yet.'}
          />
          <Pagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} onPageSizeChange={setPageSize} />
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
