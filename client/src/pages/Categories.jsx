import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { listCategories, createCategory, updateCategory, deleteCategory } from '../api/categories.js';
import { ApiError } from '../api/client.js';
import { formatDate } from '../lib/format.js';
import Table from '../components/Table.jsx';
import Modal from '../components/Modal.jsx';
import Button from '../components/Button.jsx';
import { PlusIcon } from '../components/icons.jsx';
import Spinner from '../components/Spinner.jsx';
import Field from '../components/form/Field.jsx';
import TextInput from '../components/form/TextInput.jsx';
import PercentInput from '../components/form/PercentInput.jsx';
import FormActions from '../components/form/FormActions.jsx';
import { useToast } from '../context/ToastContext.jsx';
import MoneyCell from '../components/MoneyCell.jsx';
import { COL } from '../lib/tableWidths.js';

const EMPTY_FORM = { name: '', description: '', default_daily_rate: '', deposit_percentage: '' };

// No pagination here (deliberate): categories are a small, bounded
// lookup table an admin curates by hand (5 seeded, a shop realistically
// never needs more than a couple dozen) — unlike the 10-500-row operational
// tables elsewhere, growth isn't driven by transaction volume. `db/categories.js`
// has no `limit`/`offset` support at all; add it only if this stops being true.
export default function Categories() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'Administrator';
  const { showToast } = useToast();

  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [modalMode, setModalMode] = useState(null); // null | 'create' | 'edit'
  const [editingCategory, setEditingCategory] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteError, setDeleteError] = useState('');
  const [deletePending, setDeletePending] = useState(false);

  const loadCategories = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const rows = await listCategories();
      setCategories(rows);
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'Could not load categories. Please try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCategories();
  }, [loadCategories]);

  function openCreateModal() {
    setEditingCategory(null);
    setForm(EMPTY_FORM);
    setFieldErrors({});
    setFormError('');
    setModalMode('create');
  }

  function openEditModal(row) {
    setEditingCategory(row);
    setForm({
      name: row.name,
      description: row.description ?? '',
      default_daily_rate: String(row.default_daily_rate ?? ''),
      // null (inherit) shows as blank, distinct from a real 0% rate.
      deposit_percentage: row.deposit_percentage == null ? '' : String(row.deposit_percentage),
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
    if (!form.name.trim()) errors.name = 'Name is required.';
    if (form.default_daily_rate.trim() !== '') {
      const n = Number(form.default_daily_rate);
      if (Number.isNaN(n) || n < 0) {
        errors.default_daily_rate = 'Enter a non-negative amount.';
      }
    }
    if (form.deposit_percentage.trim() !== '') {
      const n = Number(form.deposit_percentage);
      if (Number.isNaN(n) || n < 0 || n > 100) {
        errors.deposit_percentage = 'Enter a percentage between 0 and 100.';
      }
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
      name: form.name.trim(),
      description: form.description.trim(),
      default_daily_rate: form.default_daily_rate.trim() === '' ? 0 : Number(form.default_daily_rate),
      // Blank sends null → the category inherits the house rate.
      deposit_percentage: form.deposit_percentage.trim() === '' ? null : Number(form.deposit_percentage),
    };

    setSubmitting(true);
    try {
      if (modalMode === 'create') {
        await createCategory(payload);
        showToast('Category added');
      } else {
        await updateCategory(editingCategory.category_id, payload);
        showToast('Changes saved');
      }
      setModalMode(null);
      await loadCategories();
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

  function openDeleteConfirm(event, row) {
    event.stopPropagation();
    setDeleteError('');
    setDeleteTarget(row);
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setDeletePending(true);
    setDeleteError('');
    try {
      await deleteCategory(deleteTarget.category_id);
      setDeleteTarget(null);
      await loadCategories();
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : 'Could not delete this category. Please try again.');
    } finally {
      setDeletePending(false);
    }
  }

  const columns = [
    {
      key: 'name',
      header: 'Name',
      render: (row) => <span className="font-medium text-gray-900">{row.name}</span>,
    },
    {
      key: 'description',
      header: 'Description',
      render: (row) => row.description || <span className="text-gray-400">—</span>,
    },
    {
      // 'Daily rate' (not 'Default daily rate') so the header fits COL.money
      // on one line — the category context already makes it unambiguous.
      key: 'default_daily_rate',
      header: 'Daily rate',
      align: 'right',
      width: COL.money,
      render: (row) => <MoneyCell value={row.default_daily_rate} />,
    },
    {
      key: 'deposit_percentage',
      header: 'Deposit rate',
      align: 'right',
      width: COL.count,
      render: (row) =>
        row.deposit_percentage == null ? (
          <span className="text-gray-400">Inherit</span>
        ) : (
          <span className="tabular-nums">{Number(row.deposit_percentage)}%</span>
        ),
    },
    {
      key: 'unit_count',
      header: 'Units',
      align: 'center',
      width: COL.count,
      render: (row) => <span className="tabular-nums">{row.unit_count}</span>,
    },
    {
      key: 'created_at',
      header: 'Created',
      width: COL.date,
      render: (row) => (row.created_at ? formatDate(row.created_at) : <span className="text-gray-400">—</span>),
    },
    ...(isAdmin
      ? [
          {
            key: 'actions',
            header: '',
            align: 'right',
            width: COL.actions,
            truncate: false,
            render: (row) => (
              <Button
                variant="secondary"
                className="px-3 py-1.5 text-xs !border-red-200 !text-red-600 hover:!border-red-300 hover:!bg-red-50"
                onClick={(event) => openDeleteConfirm(event, row)}
              >
                Delete
              </Button>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold text-gray-900">Categories</h1>
          <p className="mt-0.5 text-sm text-gray-500">
            Equipment types and their default daily rate for new units.
          </p>
        </div>
        <Button variant="primary" icon={<PlusIcon />} onClick={openCreateModal}>
          New Category
        </Button>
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
          rows={categories}
          rowKey="category_id"
          onRowClick={openEditModal}
          emptyMessage="No categories yet."
        />
      )}

      <Modal
        open={modalMode !== null}
        onClose={closeModal}
        title={modalMode === 'create' ? 'New Category' : 'Edit Category'}
      >
        <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
          {formError && (
            <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
              {formError}
            </div>
          )}

          <Field label="Name" required error={fieldErrors.name}>
            <TextInput
              value={form.name}
              onChange={(e) => updateField('name', e.target.value)}
              disabled={submitting}
            />
          </Field>

          <Field label="Description" error={fieldErrors.description}>
            <TextInput
              value={form.description}
              onChange={(e) => updateField('description', e.target.value)}
              disabled={submitting}
            />
          </Field>

          <Field label="Default daily rate" error={fieldErrors.default_daily_rate}>
            <TextInput
              type="number"
              min="0"
              step="0.01"
              value={form.default_daily_rate}
              onChange={(e) => updateField('default_daily_rate', e.target.value)}
              disabled={submitting}
            />
          </Field>
          <p className="-mt-2 text-xs text-gray-500">
            Prefills new units in this category — existing units keep their own rate.
          </p>

          <Field label="Deposit rate" error={fieldErrors.deposit_percentage}>
            <PercentInput
              value={form.deposit_percentage}
              onChange={(e) => updateField('deposit_percentage', e.target.value)}
              disabled={submitting}
              placeholder="Inherit house rate"
            />
          </Field>
          <p className="-mt-2 text-xs text-gray-500">
            Deposit as a percentage of a unit's replacement cost. Leave blank to inherit the shop's house rate.
          </p>

          <FormActions onCancel={closeModal} pending={submitting} submitLabel="Save" />
        </form>
      </Modal>

      <Modal
        open={deleteTarget !== null}
        onClose={() => !deletePending && setDeleteTarget(null)}
        title="Delete category?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleteTarget(null)} disabled={deletePending}>
              Cancel
            </Button>
            <Button variant="danger" loading={deletePending} onClick={handleConfirmDelete}>
              Delete
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-2">
          <p className="text-sm text-gray-600">
            This permanently removes <span className="font-medium text-gray-900">{deleteTarget?.name}</span>.
          </p>
          {deleteTarget?.unit_count > 0 && (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-700 ring-1 ring-inset ring-amber-600/20">
              This category has {deleteTarget.unit_count} equipment unit(s) — deletion will be blocked until they
              are moved or retired.
            </p>
          )}
          {deleteError && (
            <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
              {deleteError}
            </p>
          )}
        </div>
      </Modal>
    </div>
  );
}
