import { useCallback, useEffect, useState } from 'react';
import { getSettings, updateSettings } from '../api/settings.js';
import { ApiError } from '../api/client.js';
import { formatDate } from '../lib/format.js';
import Spinner from '../components/Spinner.jsx';
import Field from '../components/form/Field.jsx';
import MoneyInput from '../components/form/MoneyInput.jsx';
import PercentInput from '../components/form/PercentInput.jsx';
import TextInput from '../components/form/TextInput.jsx';
import FormActions from '../components/form/FormActions.jsx';
import { useToast } from '../context/ToastContext.jsx';

// Adds a short time to the shared date style ("Jul 7, 2026, 2:14 PM") instead
// of the browser's raw numeric toLocaleString ("7/7/2026, 2:13:58 PM") — kept
// local to this page since no other module needs a date+time timestamp yet.
function formatDateTime(value) {
  if (!value) return '—';
  const time = new Date(value).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
  return `${formatDate(value)}, ${time}`;
}

export default function Settings() {
  const { showToast } = useToast();
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [rateInput, setRateInput] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [depositRateInput, setDepositRateInput] = useState('');
  const [depositRateError, setDepositRateError] = useState('');
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [shopNameInput, setShopNameInput] = useState('');
  const [shopAddressInput, setShopAddressInput] = useState('');
  const [shopPhoneInput, setShopPhoneInput] = useState('');
  const [shopNameError, setShopNameError] = useState('');

  // Save stays disabled until an edit dirties the form, and re-disables after a
  // successful save (and on (re)load). A simple flag, not a value-diff: typing a
  // field back to its original still reads as dirty, which is the conventional
  // behaviour and keeps this honest about "you touched something".
  const [dirty, setDirty] = useState(false);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const row = await getSettings();
      setSettings(row);
      setRateInput(String(row.daily_penalty_rate));
      setDepositRateInput(String(row.deposit_percentage));
      setShopNameInput(row.shop_name ?? '');
      setShopAddressInput(row.shop_address ?? '');
      setShopPhoneInput(row.shop_phone ?? '');
      setDirty(false);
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
    setDepositRateError('');
    setShopNameError('');
    setFormError('');

    const rate = Number(rateInput);
    if (rateInput.trim() === '' || Number.isNaN(rate) || rate < 0) {
      setFieldError('Enter a non-negative amount.');
      return;
    }

    const depositRate = Number(depositRateInput);
    if (depositRateInput.trim() === '' || Number.isNaN(depositRate) || depositRate < 0 || depositRate > 100) {
      setDepositRateError('Enter a percentage between 0 and 100.');
      return;
    }

    const shopName = shopNameInput.trim();
    if (shopName === '') {
      setShopNameError('Shop name is required.');
      return;
    }

    setSubmitting(true);
    try {
      const row = await updateSettings({
        daily_penalty_rate: rate,
        deposit_percentage: depositRate,
        shop_name: shopName,
        shop_address: shopAddressInput.trim(),
        shop_phone: shopPhoneInput.trim(),
      });
      setSettings(row);
      setRateInput(String(row.daily_penalty_rate));
      setDepositRateInput(String(row.deposit_percentage));
      setShopNameInput(row.shop_name ?? '');
      setShopAddressInput(row.shop_address ?? '');
      setShopPhoneInput(row.shop_phone ?? '');
      setDirty(false);
      showToast('Settings updated');
    } catch (err) {
      if (err instanceof ApiError && err.status === 400) {
        setFormError(err.message);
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
          <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-6">
            {formError && (
              <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
                {formError}
              </div>
            )}

            {/* Rental charges — both computed rates in one card, side by side */}
            <section className="rounded-lg border border-gray-200 bg-white p-6 shadow-card">
              <h2 className="text-sm font-semibold text-gray-900">Rental charges</h2>
              <p className="mt-1 text-sm text-gray-500">How penalties and deposits are calculated.</p>
              <div className="my-4 h-px bg-gray-100" />
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <Field label="Daily penalty rate" required error={fieldError}>
                    <MoneyInput
                      value={rateInput}
                      onChange={(e) => {
                        setRateInput(e.target.value);
                        setFieldError('');
                        setDirty(true);
                      }}
                      disabled={submitting}
                    />
                  </Field>
                  <p className="mt-2 text-xs text-gray-500">
                    Only affects returns processed after saving; existing penalties keep their rate.
                  </p>
                </div>
                <div>
                  <Field label="Deposit rate" required error={depositRateError}>
                    <PercentInput
                      value={depositRateInput}
                      onChange={(e) => {
                        setDepositRateInput(e.target.value);
                        setDepositRateError('');
                        setDirty(true);
                      }}
                      disabled={submitting}
                    />
                  </Field>
                  <p className="mt-2 text-xs text-gray-500">
                    The share of each unit's replacement cost held as a refundable deposit at checkout. Only
                    affects rentals checked out after saving; existing deposits keep their amount.
                  </p>
                </div>
              </div>
            </section>

            {/* Shop identity */}
            <section className="rounded-lg border border-gray-200 bg-white p-6 shadow-card">
              <h2 className="text-sm font-semibold text-gray-900">Shop identity</h2>
              <p className="mt-1 text-sm text-gray-500">Shown on printed receipts.</p>
              <div className="my-4 h-px bg-gray-100" />
              <div className="flex flex-col gap-4">
                <Field label="Shop name" required error={shopNameError}>
                  <TextInput
                    value={shopNameInput}
                    onChange={(e) => {
                      setShopNameInput(e.target.value);
                      setShopNameError('');
                      setDirty(true);
                    }}
                    disabled={submitting}
                  />
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Shop phone">
                    <TextInput
                      value={shopPhoneInput}
                      onChange={(e) => {
                        setShopPhoneInput(e.target.value);
                        setDirty(true);
                      }}
                      disabled={submitting}
                    />
                  </Field>
                  <Field label="Shop address">
                    <TextInput
                      value={shopAddressInput}
                      onChange={(e) => {
                        setShopAddressInput(e.target.value);
                        setDirty(true);
                      }}
                      disabled={submitting}
                    />
                  </Field>
                </div>
              </div>
            </section>

            <div className="flex flex-col gap-3 border-t border-gray-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-gray-400">Last updated {formatDateTime(settings.updated_at)}</p>
              <FormActions submitLabel="Save" pending={submitting} submitDisabled={!dirty} />
            </div>
          </form>
        )
      )}
    </div>
  );
}
