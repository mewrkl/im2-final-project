import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  listCustomers,
  createCustomer,
  updateCustomer,
  setCustomerActive,
} from '../api/customers.js';
import { ApiError } from '../api/client.js';
import Table from '../components/Table.jsx';
import Modal from '../components/Modal.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import Button from '../components/Button.jsx';
import Spinner from '../components/Spinner.jsx';
import Field from '../components/form/Field.jsx';
import TextInput from '../components/form/TextInput.jsx';
import Select from '../components/form/Select.jsx';
import FormActions from '../components/form/FormActions.jsx';
import { useToast } from '../context/ToastContext.jsx';

// Free-text VARCHAR column, not a DB ENUM — deliberately a client-side
// constant rather than sourced from useEnums() (ADR-0004 governs true enums
// only; common Philippine ID types, free entry stays possible server-side).
const GOV_ID_TYPES = [
  "Driver's License",
  'Passport',
  'UMID',
  'SSS ID',
  'PhilHealth ID',
  'National ID (PhilSys)',
  'Other',
];

const EMPTY_FORM = {
  first_name: '',
  last_name: '',
  phone: '',
  email: '',
  address: '',
  gov_id_type: '',
  gov_id_number: '',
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

export default function Customers() {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [customers, setCustomers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [searchInput, setSearchInput] = useState('');

  const [modalMode, setModalMode] = useState(null); // null | 'create' | 'edit'
  const [editingCustomer, setEditingCustomer] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [confirmTarget, setConfirmTarget] = useState(null); // customer row pending activate/deactivate
  const [confirmPending, setConfirmPending] = useState(false);

  const debounceRef = useRef(null);

  const loadCustomers = useCallback(async (search) => {
    setLoading(true);
    setLoadError('');
    try {
      const rows = await listCustomers(search);
      setCustomers(rows);
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'Could not load customers. Please try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  // Initial load.
  useEffect(() => {
    loadCustomers('');
  }, [loadCustomers]);

  // Debounced search (~300ms).
  function handleSearchChange(value) {
    setSearchInput(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      loadCustomers(value.trim());
    }, 300);
  }

  useEffect(() => () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
  }, []);

  function openCreateModal() {
    setEditingCustomer(null);
    setForm(EMPTY_FORM);
    setFieldErrors({});
    setFormError('');
    setModalMode('create');
  }

  function openEditModal(row) {
    setEditingCustomer(row);
    setForm({
      first_name: row.first_name,
      last_name: row.last_name,
      phone: row.phone ?? '',
      email: row.email ?? '',
      address: row.address ?? '',
      gov_id_type: '',
      gov_id_number: '',
    });
    setFieldErrors({});
    setFormError('');
    setModalMode('edit');
  }

  function closeModal() {
    if (submitting) return;
    setModalMode(null);
  }

  function updateField(key, value) {
    setForm((prev) => ({ ...prev, [key]: value }));
    setFieldErrors((prev) => ({ ...prev, [key]: undefined }));
  }

  function validate() {
    const errors = {};
    if (!form.first_name.trim()) errors.first_name = 'First name is required.';
    if (!form.last_name.trim()) errors.last_name = 'Last name is required.';
    if (form.email.trim() && !/^[^\s@]+@[^\s@]+$/.test(form.email.trim())) {
      errors.email = 'Enter a valid email address.';
    }
    const typeGiven = form.gov_id_type.trim() !== '';
    const numberGiven = form.gov_id_number.trim() !== '';
    if (typeGiven !== numberGiven) {
      const message = 'Provide both an ID type and number, or leave both blank.';
      errors.gov_id_type = message;
      errors.gov_id_number = message;
    }
    return errors;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setFormError('');
    const errors = validate();
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    const payload = {
      first_name: form.first_name.trim(),
      last_name: form.last_name.trim(),
      phone: form.phone.trim(),
      email: form.email.trim(),
      address: form.address.trim(),
      gov_id_type: form.gov_id_type.trim(),
      gov_id_number: form.gov_id_number.trim(),
    };

    setSubmitting(true);
    try {
      if (modalMode === 'create') {
        await createCustomer(payload);
        showToast('Customer added');
      } else {
        await updateCustomer(editingCustomer.customer_id, payload);
        showToast('Changes saved');
      }
      setModalMode(null);
      await loadCustomers(searchInput.trim());
    } catch (err) {
      if (err instanceof ApiError && (err.status === 400 || err.status === 409)) {
        setFormError(err.message);
      } else {
        setFormError('Something went wrong. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmToggle() {
    if (!confirmTarget) return;
    setConfirmPending(true);
    try {
      await setCustomerActive(confirmTarget.customer_id, !confirmTarget.is_active);
      setConfirmTarget(null);
      await loadCustomers(searchInput.trim());
    } catch {
      // Keep the confirm dialog open so the staffer can retry.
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
        <Button variant="primary" onClick={openCreateModal}>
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
        <Table
          columns={columns}
          rows={customers}
          rowKey="customer_id"
          onRowClick={(row) => navigate(`/customers/${row.customer_id}`)}
          emptyMessage={searchInput ? 'No customers match your search.' : 'No customers registered yet.'}
        />
      )}

      <Modal
        open={modalMode !== null}
        onClose={closeModal}
        title={modalMode === 'create' ? 'New Customer' : 'Edit Customer'}
      >
        <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
          {formError && (
            <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="First name" required error={fieldErrors.first_name}>
              <TextInput
                value={form.first_name}
                onChange={(e) => updateField('first_name', e.target.value)}
                disabled={submitting}
              />
            </Field>
            <Field label="Last name" required error={fieldErrors.last_name}>
              <TextInput
                value={form.last_name}
                onChange={(e) => updateField('last_name', e.target.value)}
                disabled={submitting}
              />
            </Field>
          </div>

          <Field label="Phone" error={fieldErrors.phone}>
            <TextInput
              value={form.phone}
              onChange={(e) => updateField('phone', e.target.value)}
              disabled={submitting}
            />
          </Field>

          <Field label="Email" error={fieldErrors.email}>
            <TextInput
              type="email"
              value={form.email}
              onChange={(e) => updateField('email', e.target.value)}
              disabled={submitting}
            />
          </Field>

          <Field label="Address" error={fieldErrors.address}>
            <TextInput
              value={form.address}
              onChange={(e) => updateField('address', e.target.value)}
              disabled={submitting}
            />
          </Field>

          <div className="border-t border-gray-100 pt-4">
            {modalMode === 'edit' && (
              <p className="mb-3 text-sm text-gray-500">
                Current ID on file:{' '}
                {editingCustomer?.gov_id_type && editingCustomer?.gov_id_last4 ? (
                  <span className="text-gray-700">
                    {editingCustomer.gov_id_type} ••••{editingCustomer.gov_id_last4}
                  </span>
                ) : (
                  <span className="text-gray-400">none on file</span>
                )}
              </p>
            )}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Gov-ID type" error={fieldErrors.gov_id_type}>
                <Select
                  options={GOV_ID_TYPES}
                  placeholder="Select type"
                  value={form.gov_id_type}
                  onChange={(e) => updateField('gov_id_type', e.target.value)}
                  disabled={submitting}
                />
              </Field>
              <Field label="Gov-ID number" error={fieldErrors.gov_id_number}>
                <TextInput
                  value={form.gov_id_number}
                  onChange={(e) => updateField('gov_id_number', e.target.value)}
                  placeholder={
                    modalMode === 'edit' && editingCustomer?.gov_id_last4
                      ? `Replace ••••${editingCustomer.gov_id_last4}`
                      : undefined
                  }
                  disabled={submitting}
                />
              </Field>
            </div>
            <p className="mt-2 text-xs text-gray-500">
              Stored as last 4 digits + a one-way code — the full number is never saved.
            </p>
          </div>

          <FormActions onCancel={closeModal} pending={submitting} submitLabel="Save" />
        </form>
      </Modal>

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
        <p className="text-sm text-gray-600">
          {confirmTarget?.is_active
            ? `${confirmTarget?.first_name} ${confirmTarget?.last_name} will be blocked from new rentals until reactivated.`
            : `${confirmTarget?.first_name} ${confirmTarget?.last_name} will be able to rent equipment again.`}
        </p>
      </Modal>
    </div>
  );
}
