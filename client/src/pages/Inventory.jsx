import { useCallback, useEffect, useRef, useState } from 'react';
import {
  listInventory,
  createUnit,
  updateUnit,
  setUnitAvailability,
} from '../api/inventory.js';
import { listCategories } from '../api/categories.js';
import { ApiError } from '../api/client.js';
import Table from '../components/Table.jsx';
import Modal from '../components/Modal.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import Button from '../components/Button.jsx';
import Spinner from '../components/Spinner.jsx';
import Field from '../components/form/Field.jsx';
import TextInput from '../components/form/TextInput.jsx';
import TextArea from '../components/form/TextArea.jsx';
import Select from '../components/form/Select.jsx';
import FormActions from '../components/form/FormActions.jsx';
import { useToast } from '../context/ToastContext.jsx';

const EMPTY_FORM = {
  category_id: '',
  serial_number: '',
  model: '',
  brand: '',
  daily_rate: '',
  deposit_amount: '',
  condition_notes: '',
  acquired_date: '',
};

const peso = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' });

export default function Inventory() {
  const { showToast } = useToast();
  const [units, setUnits] = useState([]);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [searchInput, setSearchInput] = useState('');
  const [availabilityFilter, setAvailabilityFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');

  const [modalMode, setModalMode] = useState(null); // null | 'create' | 'edit'
  const [editingUnit, setEditingUnit] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [rateTouched, setRateTouched] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [statusTarget, setStatusTarget] = useState(null); // unit row pending a status change
  const [statusChoice, setStatusChoice] = useState('');
  const [statusError, setStatusError] = useState('');
  const [statusPending, setStatusPending] = useState(false);

  const debounceRef = useRef(null);

  const loadUnits = useCallback(async (filters) => {
    setLoading(true);
    setLoadError('');
    try {
      const rows = await listInventory(filters);
      setUnits(rows);
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'Could not load inventory. Please try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  const currentFilters = useCallback(
    (search) => ({
      availability: availabilityFilter || undefined,
      category: categoryFilter || undefined,
      search: (search ?? searchInput).trim() || undefined,
    }),
    [availabilityFilter, categoryFilter, searchInput]
  );

  // Initial load + category list for the filter bar and the form dropdown.
  useEffect(() => {
    listCategories()
      .then(setCategories)
      .catch(() => setCategories([]));
  }, []);

  useEffect(() => {
    loadUnits(currentFilters());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [availabilityFilter, categoryFilter]);

  function handleSearchChange(value) {
    setSearchInput(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      loadUnits(currentFilters(value));
    }, 300);
  }

  useEffect(() => () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
  }, []);

  function clearFilters() {
    setSearchInput('');
    setAvailabilityFilter('');
    setCategoryFilter('');
    loadUnits({});
  }

  function openCreateModal() {
    setEditingUnit(null);
    setForm(EMPTY_FORM);
    setRateTouched(false);
    setFieldErrors({});
    setFormError('');
    setModalMode('create');
  }

  function openEditModal(row) {
    setEditingUnit(row);
    setForm({
      category_id: String(row.category_id),
      serial_number: row.serial_number,
      model: row.model,
      brand: row.brand ?? '',
      daily_rate: String(row.daily_rate),
      deposit_amount: String(row.deposit_amount),
      condition_notes: row.condition_notes ?? '',
      acquired_date: row.acquired_date ?? '',
    });
    setRateTouched(true); // never auto-prefill on edit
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
    if (key === 'daily_rate') setRateTouched(true);
  }

  function handleCategoryChange(value) {
    setForm((prev) => {
      const next = { ...prev, category_id: value };
      // Prefill daily rate from the category's default, but only on create
      // and only if the rate field hasn't been hand-edited.
      if (modalMode === 'create' && !rateTouched) {
        const category = categories.find((c) => String(c.category_id) === value);
        if (category) {
          next.daily_rate = String(category.default_daily_rate);
        }
      }
      return next;
    });
    setFieldErrors((prev) => ({ ...prev, category_id: undefined }));
  }

  function validate() {
    const errors = {};
    if (!form.category_id) errors.category_id = 'Category is required.';
    if (!form.serial_number.trim()) errors.serial_number = 'Serial number is required.';
    if (!form.model.trim()) errors.model = 'Model is required.';

    const rate = Number(form.daily_rate);
    if (form.daily_rate.trim() === '' || Number.isNaN(rate) || rate < 0) {
      errors.daily_rate = 'Enter a non-negative amount.';
    }
    const deposit = Number(form.deposit_amount);
    if (form.deposit_amount.trim() === '' || Number.isNaN(deposit) || deposit < 0) {
      errors.deposit_amount = 'Enter a non-negative amount.';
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
      category_id: Number(form.category_id),
      serial_number: form.serial_number.trim(),
      model: form.model.trim(),
      brand: form.brand.trim(),
      daily_rate: Number(form.daily_rate),
      deposit_amount: Number(form.deposit_amount),
      condition_notes: form.condition_notes.trim(),
      acquired_date: form.acquired_date || '',
    };

    setSubmitting(true);
    try {
      if (modalMode === 'create') {
        await createUnit(payload);
        showToast('Unit added');
      } else {
        await updateUnit(editingUnit.inventory_id, payload);
        showToast('Changes saved');
      }
      setModalMode(null);
      await loadUnits(currentFilters());
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setFieldErrors((prev) => ({ ...prev, serial_number: err.message }));
      } else if (err instanceof ApiError && (err.status === 400 || err.status === 422)) {
        setFormError(err.message);
      } else {
        setFormError('Something went wrong. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  function openStatusModal(event, row) {
    event.stopPropagation();
    setStatusError('');
    setStatusChoice('');
    setStatusTarget(row);
  }

  async function handleConfirmStatus() {
    if (!statusTarget || !statusChoice) return;
    setStatusPending(true);
    setStatusError('');
    try {
      await setUnitAvailability(statusTarget.inventory_id, statusChoice);
      setStatusTarget(null);
      await loadUnits(currentFilters());
    } catch (err) {
      setStatusError(err instanceof ApiError ? err.message : 'Could not update status. Please try again.');
    } finally {
      setStatusPending(false);
    }
  }

  const statusActionDisabled = statusTarget
    ? statusTarget.availability === 'Rented Out' || statusTarget.availability === 'Retired'
    : false;

  const columns = [
    { key: 'serial_number', header: 'Serial', render: (row) => <span className="font-medium text-gray-900">{row.serial_number}</span> },
    { key: 'model', header: 'Model' },
    { key: 'brand', header: 'Brand', render: (row) => row.brand || <span className="text-gray-400">—</span> },
    { key: 'category_name', header: 'Category' },
    { key: 'daily_rate', header: 'Daily rate', render: (row) => peso.format(Number(row.daily_rate)) },
    { key: 'deposit_amount', header: 'Deposit', render: (row) => peso.format(Number(row.deposit_amount)) },
    {
      key: 'availability',
      header: 'Status',
      render: (row) => <StatusBadge value={row.availability} />,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (row) => (
        <Button
          variant="secondary"
          className="px-3 py-1.5 text-xs"
          onClick={(event) => openStatusModal(event, row)}
        >
          Change status
        </Button>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold text-gray-900">Inventory</h1>
          <p className="mt-0.5 text-sm text-gray-500">Every serialized unit and its current availability.</p>
        </div>
        <Button variant="primary" onClick={openCreateModal}>
          New Unit
        </Button>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="max-w-sm flex-1 min-w-[220px]">
          <Field label="Search">
            <TextInput
              type="search"
              placeholder="Serial, model, or brand…"
              value={searchInput}
              onChange={(event) => handleSearchChange(event.target.value)}
              aria-label="Search inventory"
            />
          </Field>
        </div>
        <div className="w-full sm:w-48">
          <Field label="Availability">
            <Select
              enumKey="availability"
              placeholder="All statuses"
              value={availabilityFilter}
              onChange={(e) => setAvailabilityFilter(e.target.value)}
            />
          </Field>
        </div>
        <div className="w-full sm:w-56">
          <Field label="Category">
            <Select
              options={categories.map((c) => ({ value: String(c.category_id), label: c.name }))}
              placeholder="All categories"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
            />
          </Field>
        </div>
        {(searchInput || availabilityFilter || categoryFilter) && (
          <Button variant="ghost" onClick={clearFilters}>
            Clear filters
          </Button>
        )}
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
          rows={units}
          rowKey="inventory_id"
          onRowClick={openEditModal}
          rowClassName={(row) => (row.availability === 'Retired' ? 'opacity-60' : '')}
          emptyMessage="No units match the current filters."
        />
      )}

      <Modal
        open={modalMode !== null}
        onClose={closeModal}
        title={modalMode === 'create' ? 'New Unit' : 'Edit Unit'}
      >
        <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
          {formError && (
            <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
              {formError}
            </div>
          )}

          <Field label="Category" required error={fieldErrors.category_id}>
            <Select
              options={categories.map((c) => ({ value: String(c.category_id), label: c.name }))}
              placeholder="Select category"
              value={form.category_id}
              onChange={(e) => handleCategoryChange(e.target.value)}
              disabled={submitting}
            />
          </Field>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Serial number" required error={fieldErrors.serial_number}>
              <TextInput
                value={form.serial_number}
                onChange={(e) => updateField('serial_number', e.target.value)}
                disabled={submitting}
              />
            </Field>
            <Field label="Model" required error={fieldErrors.model}>
              <TextInput
                value={form.model}
                onChange={(e) => updateField('model', e.target.value)}
                disabled={submitting}
              />
            </Field>
          </div>

          <Field label="Brand" error={fieldErrors.brand}>
            <TextInput
              value={form.brand}
              onChange={(e) => updateField('brand', e.target.value)}
              disabled={submitting}
            />
          </Field>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Daily rate" required error={fieldErrors.daily_rate}>
              <TextInput
                type="number"
                min="0"
                step="0.01"
                value={form.daily_rate}
                onChange={(e) => updateField('daily_rate', e.target.value)}
                disabled={submitting}
              />
            </Field>
            <Field label="Deposit" required error={fieldErrors.deposit_amount}>
              <TextInput
                type="number"
                min="0"
                step="0.01"
                value={form.deposit_amount}
                onChange={(e) => updateField('deposit_amount', e.target.value)}
                disabled={submitting}
              />
            </Field>
          </div>

          <Field label="Condition notes" error={fieldErrors.condition_notes}>
            <TextArea
              value={form.condition_notes}
              onChange={(e) => updateField('condition_notes', e.target.value)}
              disabled={submitting}
            />
          </Field>

          <Field label="Acquired date" error={fieldErrors.acquired_date}>
            <TextInput
              type="date"
              value={form.acquired_date}
              onChange={(e) => updateField('acquired_date', e.target.value)}
              disabled={submitting}
            />
          </Field>

          <FormActions onCancel={closeModal} pending={submitting} submitLabel="Save" />
        </form>
      </Modal>

      <Modal
        open={statusTarget !== null}
        onClose={() => !statusPending && setStatusTarget(null)}
        title="Change status"
        footer={
          statusActionDisabled ? (
            <Button variant="secondary" onClick={() => setStatusTarget(null)}>
              Close
            </Button>
          ) : (
            <>
              <Button variant="secondary" onClick={() => setStatusTarget(null)} disabled={statusPending}>
                Cancel
              </Button>
              <Button
                variant="primary"
                loading={statusPending}
                disabled={!statusChoice}
                onClick={handleConfirmStatus}
              >
                Confirm
              </Button>
            </>
          )
        }
      >
        <div className="flex flex-col gap-3">
          <p className="text-sm text-gray-600">
            <span className="font-medium text-gray-900">{statusTarget?.serial_number}</span> — {statusTarget?.model}
          </p>

          {statusActionDisabled ? (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-700 ring-1 ring-inset ring-amber-600/20">
              {statusTarget?.availability === 'Rented Out'
                ? 'This unit is currently rented out — its status changes through the return flow.'
                : 'This unit is retired and cannot be reactivated here.'}
            </p>
          ) : (
            <Field label="New status">
              <Select
                enumKey="manualAvailabilityTargets"
                placeholder="Select a status"
                value={statusChoice}
                onChange={(e) => setStatusChoice(e.target.value)}
                disabled={statusPending}
              />
            </Field>
          )}

          {statusError && (
            <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
              {statusError}
            </p>
          )}
        </div>
      </Modal>
    </div>
  );
}
