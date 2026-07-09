import { useCallback, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { listCustomers, setCustomerActive } from '../api/customers.js';
import { ApiError } from '../api/client.js';
import { usePaginatedList } from '../hooks/usePaginatedList.js';
import Table from '../components/Table.jsx';
import Pagination from '../components/Pagination.jsx';
import Modal from '../components/Modal.jsx';
import CustomerFormModal from '../components/CustomerFormModal.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import Button from '../components/Button.jsx';
import { PlusIcon } from '../components/icons.jsx';
import Spinner from '../components/Spinner.jsx';
import TextInput from '../components/form/TextInput.jsx';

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
  const [searchInput, setSearchInput] = useState('');
  const [searchFilter, setSearchFilter] = useState('');

  const [modalMode, setModalMode] = useState(null); // null | 'create' | 'edit'
  const [editingCustomer, setEditingCustomer] = useState(null);

  const [confirmTarget, setConfirmTarget] = useState(null); // customer row pending activate/deactivate
  const [confirmPending, setConfirmPending] = useState(false);
  const [confirmError, setConfirmError] = useState('');

  const debounceRef = useRef(null);

  const fetchCustomers = useCallback(
    ({ page, pageSize }) => listCustomers(searchFilter, { page, pageSize }),
    [searchFilter]
  );
  const {
    rows: customers,
    total,
    page,
    pageSize,
    loading,
    error: loadError,
    setPage,
    reload,
  } = usePaginatedList(fetchCustomers, { search: searchFilter });

  // Debounced search (~300ms).
  function handleSearchChange(value) {
    setSearchInput(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setSearchFilter(value.trim());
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
    { key: 'phone', header: 'Phone', render: (row) => row.phone || <span className="text-gray-400">—</span> },
    { key: 'email', header: 'Email', render: (row) => row.email || <span className="text-gray-400">—</span> },
    { key: 'gov_id', header: 'Gov-ID', render: formatGovId },
    {
      key: 'status',
      header: 'Status',
      render: (row) => <StatusBadge value={row.is_active ? 'Active' : 'Inactive'} />,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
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

      <div className="max-w-sm">
        <TextInput
          type="search"
          placeholder="Search customers…"
          value={searchInput}
          onChange={(event) => handleSearchChange(event.target.value)}
          aria-label="Search customers"
        />
      </div>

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
        <>
          <Table
            columns={columns}
            rows={customers}
            rowKey="customer_id"
            onRowClick={(row) => navigate(`/customers/${row.customer_id}`)}
            emptyMessage={searchFilter ? 'No customers match your search.' : 'No customers registered yet.'}
          />
          <Pagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} />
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
