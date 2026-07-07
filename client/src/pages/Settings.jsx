import { useCallback, useEffect, useState } from 'react';
import { getSettings, updateSettings } from '../api/settings.js';
import { ApiError } from '../api/client.js';
import { formatMoney, formatDate } from '../lib/format.js';
import Spinner from '../components/Spinner.jsx';
import Field from '../components/form/Field.jsx';
import TextInput from '../components/form/TextInput.jsx';
import FormActions from '../components/form/FormActions.jsx';

// Adds a short time to the shared date style ("Jul 7, 2026, 2:14 PM") instead
// of the browser's raw numeric toLocaleString ("7/7/2026, 2:13:58 PM") — kept
// local to this page since no other module needs a date+time timestamp yet.
function formatDateTime(value) {
  if (!value) return '—';
  const time = new Date(value).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
  return `${formatDate(value)}, ${time}`;
}

export default function Settings() {
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [rateInput, setRateInput] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [formError, setFormError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const row = await getSettings();
      setSettings(row);
      setRateInput(String(row.daily_penalty_rate));
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'Could not load settings. Please try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  async function handleSubmit(event) {
    event.preventDefault();
    setFieldError('');
    setFormError('');
    setSuccessMessage('');

    const rate = Number(rateInput);
    if (rateInput.trim() === '' || Number.isNaN(rate) || rate < 0) {
      setFieldError('Enter a non-negative amount.');
      return;
    }

    setSubmitting(true);
    try {
      const row = await updateSettings({ daily_penalty_rate: rate });
      setSettings(row);
      setRateInput(String(row.daily_penalty_rate));
      setSuccessMessage('Daily penalty rate updated.');
    } catch (err) {
      if (err instanceof ApiError && err.status === 400) {
        setFieldError(err.message);
      } else {
        setFormError('Something went wrong. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-lg font-semibold text-gray-900">Settings</h1>
        <p className="mt-0.5 text-sm text-gray-500">Shop-wide configuration for the rental system.</p>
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
        settings && (
          <div className="max-w-md rounded-lg border border-gray-200 bg-white p-6 shadow-card">
            <h2 className="text-sm font-semibold text-gray-900">Daily penalty rate</h2>
            <p className="mt-1 text-sm text-gray-500">
              Charged per day overdue on a late return (₱ per day).
            </p>

            <form onSubmit={handleSubmit} noValidate className="mt-4 flex flex-col gap-4">
              {formError && (
                <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
                  {formError}
                </div>
              )}

              <Field label="Daily penalty rate" required error={fieldError}>
                <TextInput
                  type="number"
                  min="0"
                  step="0.01"
                  value={rateInput}
                  onChange={(e) => {
                    setRateInput(e.target.value);
                    setFieldError('');
                    setSuccessMessage('');
                  }}
                  disabled={submitting}
                />
              </Field>
              <p className="-mt-2 text-xs text-gray-500">
                Applies to returns processed after saving — penalties already on record keep the rate they were
                charged at.
              </p>

              {successMessage && (
                <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700 ring-1 ring-inset ring-green-600/20">
                  {successMessage} Current rate: {formatMoney(settings.daily_penalty_rate)} — last updated{' '}
                  {formatDateTime(settings.updated_at)}.
                </p>
              )}

              <FormActions submitLabel="Save" pending={submitting} />
            </form>

            {!successMessage && (
              <p className="mt-4 text-xs text-gray-400">
                Last updated {formatDateTime(settings.updated_at)}
              </p>
            )}
          </div>
        )
      )}
    </div>
  );
}
