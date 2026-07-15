import { useEffect, useState } from 'react';
import { createCustomer, updateCustomer } from '../api/customers.js';
import { ApiError } from '../api/client.js';
import Modal from './Modal.jsx';
import Field from './form/Field.jsx';
import TextInput from './form/TextInput.jsx';
import Select from './form/Select.jsx';
import FormActions from './form/FormActions.jsx';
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

// Reusable customer create/edit form, shared by the Customers page and the
// New Rental wizard's inline "Add customer" step. `mode` is 'create' | 'edit';
// `initialValues` (edit mode) is the customer row being edited. On success,
// `onSaved(savedCustomer)` receives the full row the API returned — callers
// decide whether to refetch a list, auto-select the new row, or both.
export default function CustomerFormModal({ open, onClose, mode, initialValues = null, onSaved }) {
  const { showToast } = useToast();
  const [form, setForm] = useState(EMPTY_FORM);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Reset form state whenever the modal is (re)opened for a given mode/target.
  useEffect(() => {
    if (!open) return;
    if (mode === 'edit' && initialValues) {
      setForm({
        first_name: initialValues.first_name,
        last_name: initialValues.last_name,
        phone: initialValues.phone ?? '',
        email: initialValues.email ?? '',
        address: initialValues.address ?? '',
        gov_id_type: '',
        gov_id_number: '',
      });
    } else {
      setForm(EMPTY_FORM);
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
  }

  function validate() {
    const errors = {};
    if (!form.first_name.trim()) errors.first_name = 'First name is required.';
    if (!form.last_name.trim()) errors.last_name = 'Last name is required.';

    const phoneTrimmed = form.phone.trim();
    if (phoneTrimmed) {
      if (!/^[\d\s+()-]+$/.test(phoneTrimmed)) {
        errors.phone = 'Phone can only contain digits, spaces, +, -, and parentheses.';
      } else {
        const digits = phoneTrimmed.replace(/\D/g, '');
        if (digits.length < 7 || digits.length > 15) {
          errors.phone = 'Phone must have 7-15 digits.';
        }
      }
    }

    if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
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
      let saved;
      if (mode === 'create') {
        saved = await createCustomer(payload);
        showToast('Customer added');
      } else {
        saved = await updateCustomer(initialValues.customer_id, payload);
        showToast('Changes saved');
      }
      onSaved?.(saved);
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

  return (
    <Modal open={open} onClose={closeModal} title={mode === 'create' ? 'New Customer' : 'Edit Customer'}>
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
              maxLength={100}
            />
          </Field>
          <Field label="Last name" required error={fieldErrors.last_name}>
            <TextInput
              value={form.last_name}
              onChange={(e) => updateField('last_name', e.target.value)}
              disabled={submitting}
              maxLength={100}
            />
          </Field>
        </div>

        <Field label="Phone" error={fieldErrors.phone}>
          <TextInput
            value={form.phone}
            onChange={(e) => updateField('phone', e.target.value)}
            disabled={submitting}
            maxLength={30}
            inputMode="tel"
          />
        </Field>

        <Field label="Email" error={fieldErrors.email}>
          <TextInput
            type="email"
            value={form.email}
            onChange={(e) => updateField('email', e.target.value)}
            disabled={submitting}
            maxLength={150}
          />
        </Field>

        <Field label="Address" error={fieldErrors.address}>
          <TextInput
            value={form.address}
            onChange={(e) => updateField('address', e.target.value)}
            disabled={submitting}
            maxLength={255}
          />
        </Field>

        <div className="border-t border-gray-100 pt-4">
          {mode === 'edit' && (
            <p className="mb-3 text-sm text-gray-500">
              Current ID on file:{' '}
              {initialValues?.gov_id_type && initialValues?.gov_id_last4 ? (
                <span className="text-gray-700">
                  {initialValues.gov_id_type} ••••{initialValues.gov_id_last4}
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
                  mode === 'edit' && initialValues?.gov_id_last4
                    ? `Replace ••••${initialValues.gov_id_last4}`
                    : undefined
                }
                disabled={submitting}
                maxLength={40}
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
  );
}
