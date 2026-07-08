import { useCallback, useState } from 'react';
import { changePassword } from '../api/auth.js';
import { ApiError } from '../api/client.js';
import Modal from './Modal.jsx';
import Field from './form/Field.jsx';
import PasswordInput from './form/PasswordInput.jsx';
import FormActions from './form/FormActions.jsx';
import { useToast } from '../context/ToastContext.jsx';

const EMPTY_FORM = { current: '', next: '', confirm: '' };

export default function ChangePasswordModal({ open, onClose }) {
  const { showToast } = useToast();
  const [form, setForm] = useState(EMPTY_FORM);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  function updateField(key, value) {
    setForm((prev) => ({ ...prev, [key]: value }));
    setFieldErrors((prev) => ({ ...prev, [key]: undefined }));
  }

  // Memoized: Modal's own focus-management effect depends on `onClose` by
  // reference — a fresh function here on every keystroke's re-render would
  // re-run that effect and steal focus back to the panel after each
  // character.
  const close = useCallback(() => {
    if (submitting) return;
    setForm(EMPTY_FORM);
    setFieldErrors({});
    setFormError('');
    onClose?.();
  }, [submitting, onClose]);

  function validate() {
    const errors = {};
    if (form.next.length < 8 || form.next.length > 72) {
      errors.next = 'Password must be 8-72 characters.';
    } else if (form.next !== form.confirm) {
      errors.confirm = 'Passwords do not match.';
    }
    return errors;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setFormError('');
    const errors = validate();
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setSubmitting(true);
    try {
      await changePassword(form.current, form.next);
      setForm(EMPTY_FORM);
      onClose?.();
      showToast('Password updated');
    } catch (err) {
      // The server returns 400 (never 401) for a wrong current password —
      // the shared client's global-logout-on-401 handler never fires here.
      setFormError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal open={open} onClose={close} title="Change password">
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        {formError && (
          <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
            {formError}
          </div>
        )}

        <Field label="Current password" required>
          <PasswordInput
            autoComplete="current-password"
            value={form.current}
            onChange={(e) => updateField('current', e.target.value)}
            disabled={submitting}
          />
        </Field>

        <Field label="New password" required error={fieldErrors.next}>
          <PasswordInput
            autoComplete="new-password"
            value={form.next}
            onChange={(e) => updateField('next', e.target.value)}
            disabled={submitting}
          />
        </Field>

        <Field label="Confirm new password" required error={fieldErrors.confirm}>
          <PasswordInput
            autoComplete="new-password"
            value={form.confirm}
            onChange={(e) => updateField('confirm', e.target.value)}
            disabled={submitting}
          />
        </Field>

        <FormActions onCancel={close} pending={submitting} submitLabel="Change password" />
      </form>
    </Modal>
  );
}
