import { useEffect, useState } from 'react';
import { createUnit, updateUnit } from '../api/inventory.js';
import { listCategories } from '../api/categories.js';
import { getSettings } from '../api/settings.js';
import { ApiError } from '../api/client.js';
import { todayIso } from '../lib/format.js';
import Modal from './Modal.jsx';
import Field from './form/Field.jsx';
import TextInput from './form/TextInput.jsx';
import TextArea from './form/TextArea.jsx';
import Select from './form/Select.jsx';
import FormActions from './form/FormActions.jsx';
import { useToast } from '../context/ToastContext.jsx';

const EMPTY_FORM = {
  category_id: '',
  serial_number: '',
  model: '',
  brand: '',
  daily_rate: '',
  replacement_cost: '',
  condition_notes: '',
  acquired_date: '',
};

// Reusable inventory-unit create/edit form, shared by the Inventory page and
// the New Rental wizard's inline "Add unit" step. `mode` is 'create' | 'edit';
// `initialValues` (edit mode) is the unit row being edited. On success,
// `onSaved(savedUnit)` receives the full row the API returned.
export default function InventoryFormModal({ open, onClose, mode, initialValues = null, onSaved }) {
  const { showToast } = useToast();
  const [categories, setCategories] = useState([]);
  const [houseRate, setHouseRate] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [rateTouched, setRateTouched] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    listCategories()
      .then(setCategories)
      .catch(() => setCategories([]));
    // House deposit rate, for the derived-deposit preview when a unit's
    // category inherits it (ADR-0013). Best-effort: if it fails the preview
    // just hides for inheriting categories.
    getSettings()
      .then((s) => setHouseRate(Number(s.deposit_percentage)))
      .catch(() => setHouseRate(null));
  }, []);

  // Reset form state whenever the modal is (re)opened for a given mode/target.
  useEffect(() => {
    if (!open) return;
    if (mode === 'edit' && initialValues) {
      setForm({
        category_id: String(initialValues.category_id),
        serial_number: initialValues.serial_number,
        model: initialValues.model,
        brand: initialValues.brand ?? '',
        daily_rate: String(initialValues.daily_rate),
        replacement_cost: String(initialValues.replacement_cost ?? '0.00'),
        condition_notes: initialValues.condition_notes ?? '',
        acquired_date: initialValues.acquired_date ?? '',
      });
      setRateTouched(true); // never auto-prefill on edit
    } else {
      setForm(EMPTY_FORM);
      setRateTouched(false);
    }
    setFieldErrors({});
    setFormError('');
  }, [open, mode, initialValues]);

  function closeModal() {
    if (submitting) return;
    onClose?.();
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
      if (mode === 'create' && !rateTouched) {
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

    // Required and strictly positive (ADR-0035): it anchors the derived deposit
    // and the loss/damage charges, so a unit with no replacement cost would
    // rent with no deposit and no liability coverage.
    const replacement = Number(form.replacement_cost);
    if (form.replacement_cost.trim() === '' || Number.isNaN(replacement) || replacement <= 0) {
      errors.replacement_cost = 'Enter an amount greater than 0.';
    }

    // A unit can't be acquired in the future — mirrors the server-side
    // check (inventory.service.js), which is the authoritative guard.
    if (form.acquired_date && form.acquired_date > todayIso()) {
      errors.acquired_date = 'Acquired date cannot be in the future.';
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
      replacement_cost: Number(form.replacement_cost),
      condition_notes: form.condition_notes.trim(),
      acquired_date: form.acquired_date || '',
    };

    setSubmitting(true);
    try {
      let saved;
      if (mode === 'create') {
        saved = await createUnit(payload);
        showToast('Unit added');
      } else {
        saved = await updateUnit(initialValues.inventory_id, payload);
        showToast('Changes saved');
      }
      onSaved?.(saved);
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

  // Live derived-deposit preview (ADR-0013): replacement_cost × the resolved
  // rate (the selected category's own rate, else the house rate), ROUNDed the
  // same way the server does — Math.round(cost × pct)/100 == ROUND(cost × pct/100, 2).
  const selectedCategory = categories.find((c) => String(c.category_id) === form.category_id);
  const pctInherited = !(selectedCategory && selectedCategory.deposit_percentage != null);
  const resolvedPct = pctInherited ? houseRate : Number(selectedCategory.deposit_percentage);
  const replacementNum = Number(form.replacement_cost);
  const derivedDeposit =
    form.replacement_cost.trim() !== '' && !Number.isNaN(replacementNum) && replacementNum >= 0 && resolvedPct != null
      ? Math.round(replacementNum * resolvedPct) / 100
      : null;

  return (
    <Modal open={open} onClose={closeModal} title={mode === 'create' ? 'New Unit' : 'Edit Unit'}>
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
          <Field label="Replacement cost" required error={fieldErrors.replacement_cost}>
            <TextInput
              type="number"
              min="0.01"
              step="0.01"
              placeholder="0.00"
              value={form.replacement_cost}
              onChange={(e) => updateField('replacement_cost', e.target.value)}
              disabled={submitting}
            />
          </Field>
        </div>

        <p className="-mt-2 text-xs text-gray-500">
          What replacing this unit costs if it's lost. The customer's refundable deposit is derived from it —{' '}
          {derivedDeposit != null ? (
            <>
              this unit's deposit ≈{' '}
              <span className="font-medium text-gray-700">
                ₱{derivedDeposit.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>{' '}
              ({resolvedPct}%{pctInherited ? ' house rate' : ''}).
            </>
          ) : (
            <>set the replacement cost and pick a category to see the derived deposit.</>
          )}
        </p>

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
            max={todayIso()}
            value={form.acquired_date}
            onChange={(e) => updateField('acquired_date', e.target.value)}
            disabled={submitting}
          />
        </Field>

        <FormActions onCancel={closeModal} pending={submitting} submitLabel="Save" />
      </form>
    </Modal>
  );
}
