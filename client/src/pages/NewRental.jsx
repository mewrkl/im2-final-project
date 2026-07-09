import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { listCustomers } from '../api/customers.js';
import { listInventory } from '../api/inventory.js';
import { listCategories } from '../api/categories.js';
import { createRental } from '../api/rentals.js';
import { ApiError } from '../api/client.js';
import { formatMoney } from '../lib/format.js';
import Button from '../components/Button.jsx';
import Spinner from '../components/Spinner.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import Field from '../components/form/Field.jsx';
import TextInput from '../components/form/TextInput.jsx';
import MoneyInput from '../components/form/MoneyInput.jsx';
import TextArea from '../components/form/TextArea.jsx';
import Select from '../components/form/Select.jsx';
import Checkbox from '../components/form/Checkbox.jsx';
import { PlusIcon, QrIcon } from '../components/icons.jsx';
import CustomerFormModal from '../components/CustomerFormModal.jsx';
import InventoryFormModal from '../components/InventoryFormModal.jsx';
import ScannerModal from '../components/ScannerModal.jsx';
import { useToast } from '../context/ToastContext.jsx';

const STEPS = [
  { key: 1, label: 'Customer' },
  { key: 2, label: 'Units' },
  { key: 3, label: 'Dates & payment' },
  { key: 4, label: 'Confirm' },
];

// Today as YYYY-MM-DD, for the date input's `min` and the client-side day
// count preview only — the server's SQL result is the authoritative total
// (ADR-0006: all real date math lives in SQL).
function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

// Plain string/Date diff for the confirm-step preview only — never sent to
// the server and never used to compute the real bill (that happens in SQL).
function previewDayCount(expectedReturnDate) {
  if (!expectedReturnDate) return 1;
  const today = new Date(`${todayIso()}T00:00:00Z`);
  const expected = new Date(`${expectedReturnDate}T00:00:00Z`);
  const diffDays = Math.round((expected - today) / 86400000);
  return Math.max(diffDays, 1);
}

function Card({ title, description, children }) {
  return (
    <div className="rounded-lg border border-gray-200 bg-white p-6 shadow-card">
      {title && (
        <div className="mb-4">
          <h2 className="text-sm font-semibold text-gray-900">{title}</h2>
          {description && <p className="mt-0.5 text-sm text-gray-500">{description}</p>}
        </div>
      )}
      {children}
    </div>
  );
}

function Stepper({ step }) {
  return (
    <ol className="flex flex-wrap items-center gap-2 text-sm">
      {STEPS.map((s, index) => (
        <li key={s.key} className="flex items-center gap-2">
          <span
            className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold ${
              s.key === step
                ? 'bg-accent-600 text-white'
                : s.key < step
                  ? 'bg-accent-100 text-accent-700'
                  : 'bg-gray-100 text-gray-400'
            }`}
          >
            {s.key < step ? '✓' : s.key}
          </span>
          <span className={s.key === step ? 'font-medium text-gray-900' : 'text-gray-500'}>{s.label}</span>
          {index < STEPS.length - 1 && <span className="mx-1 text-gray-300">—</span>}
        </li>
      ))}
    </ol>
  );
}

function maskedGovId(row) {
  if (!row.gov_id_type || !row.gov_id_last4) return null;
  return `${row.gov_id_type} ••••${row.gov_id_last4}`;
}

export default function NewRental() {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [step, setStep] = useState(1);

  // Step 1 — customer
  const [customerSearch, setCustomerSearch] = useState('');
  const [customerResults, setCustomerResults] = useState([]);
  const [customersLoading, setCustomersLoading] = useState(false);
  const [selectedCustomer, setSelectedCustomer] = useState(null);
  const [showAddCustomer, setShowAddCustomer] = useState(false);
  const customerDebounce = useRef(null);

  // Step 2 — units
  const [categories, setCategories] = useState([]);
  const [categoryFilter, setCategoryFilter] = useState('');
  const [unitSearch, setUnitSearch] = useState('');
  const [unitResults, setUnitResults] = useState([]);
  const [unitsLoading, setUnitsLoading] = useState(false);
  const [selectedUnits, setSelectedUnits] = useState([]); // [{ inventory_id, serial_number, brand, model, daily_rate, deposit_amount, checkout_condition }]
  const [showAddUnit, setShowAddUnit] = useState(false);
  const [showScanUnit, setShowScanUnit] = useState(false);
  const unitDebounce = useRef(null);

  // Step 3 — dates & payment
  const [expectedReturnDate, setExpectedReturnDate] = useState('');
  const [depositMethod, setDepositMethod] = useState('');
  const [depositOverride, setDepositOverride] = useState('');
  const [notes, setNotes] = useState('');

  // Submission
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');

  const loadCustomers = useCallback(async (search) => {
    setCustomersLoading(true);
    try {
      // Search-select, not a paginated table — pageSize maxed out (100, the
      // server's clamp ceiling) so the picker still shows every match.
      const { rows } = await listCustomers(search, { pageSize: 100 });
      setCustomerResults(rows);
    } catch {
      setCustomerResults([]);
    } finally {
      setCustomersLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCustomers('');
    listCategories()
      .then(setCategories)
      .catch(() => setCategories([]));
  }, [loadCustomers]);

  function handleCustomerSearchChange(value) {
    setCustomerSearch(value);
    if (customerDebounce.current) clearTimeout(customerDebounce.current);
    customerDebounce.current = setTimeout(() => loadCustomers(value.trim()), 300);
  }

  const loadUnits = useCallback(async (filters) => {
    setUnitsLoading(true);
    try {
      // Search-select, not a paginated table — pageSize maxed out (100, the
      // server's clamp ceiling) so the picker still shows every match.
      const { rows } = await listInventory({ availability: 'Available', pageSize: 100, ...filters });
      setUnitResults(rows);
    } catch {
      setUnitResults([]);
    } finally {
      setUnitsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (step === 2) {
      loadUnits({ category: categoryFilter || undefined, search: unitSearch || undefined });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, categoryFilter]);

  function handleUnitSearchChange(value) {
    setUnitSearch(value);
    if (unitDebounce.current) clearTimeout(unitDebounce.current);
    unitDebounce.current = setTimeout(() => {
      loadUnits({ category: categoryFilter || undefined, search: value || undefined });
    }, 300);
  }

  useEffect(
    () => () => {
      if (customerDebounce.current) clearTimeout(customerDebounce.current);
      if (unitDebounce.current) clearTimeout(unitDebounce.current);
    },
    [],
  );

  function toggleUnit(unit) {
    setSelectedUnits((prev) => {
      const exists = prev.find((u) => u.inventory_id === unit.inventory_id);
      if (exists) {
        return prev.filter((u) => u.inventory_id !== unit.inventory_id);
      }
      return [
        ...prev,
        {
          inventory_id: unit.inventory_id,
          serial_number: unit.serial_number,
          brand: unit.brand,
          model: unit.model,
          daily_rate: unit.daily_rate,
          deposit_amount: unit.deposit_amount,
          checkout_condition: '',
        },
      ];
    });
  }

  function updateUnitCondition(inventoryId, value) {
    setSelectedUnits((prev) =>
      prev.map((u) => (u.inventory_id === inventoryId ? { ...u, checkout_condition: value } : u)),
    );
  }

  // Step 1 "Add customer": the new row is active by definition, so it's
  // always selectable — inject it at the top of the results and select it.
  function handleCustomerCreated(newCustomer) {
    setShowAddCustomer(false);
    setCustomerResults((prev) => [newCustomer, ...prev.filter((c) => c.customer_id !== newCustomer.customer_id)]);
    setSelectedCustomer(newCustomer);
  }

  // Step 2 "Add unit": a freshly created unit is always Available, so it
  // matches the step's availability filter — inject it and auto-select via
  // the same toggleUnit path the table rows use.
  function handleUnitCreated(newUnit) {
    setShowAddUnit(false);
    setUnitResults((prev) => [newUnit, ...prev.filter((u) => u.inventory_id !== newUnit.inventory_id)]);
    if (!selectedUnits.some((u) => u.inventory_id === newUnit.inventory_id)) {
      toggleUnit(newUnit);
    }
  }

  // Scan-to-add: the scanner resolves a full unit row by serial and hands it
  // here. Throwing surfaces the message inline in the scanner modal (and
  // keeps it open) instead of silently failing — a scanned unit skips the
  // step's "Available only" search filter, so both rules it would normally
  // enforce (no duplicates, must be Available) are checked by hand here.
  async function handleUnitScanned(unit) {
    if (selectedUnits.some((u) => u.inventory_id === unit.inventory_id)) {
      throw new Error(`${unit.serial_number} is already added.`);
    }
    if (unit.availability !== 'Available') {
      throw new Error(`${unit.serial_number} is ${unit.availability}.`);
    }
    setUnitResults((prev) => [unit, ...prev.filter((u) => u.inventory_id !== unit.inventory_id)]);
    toggleUnit(unit);
    setShowScanUnit(false);
    showToast(`${unit.serial_number} added`);
  }

  const dailyRateSum = selectedUnits.reduce((sum, u) => sum + Number(u.daily_rate), 0);
  const depositSum = selectedUnits.reduce((sum, u) => sum + Number(u.deposit_amount), 0);
  const overrideActive = depositOverride.trim() !== '';
  const depositDisplayAmount = overrideActive ? Number(depositOverride) : depositSum;
  const previewDays = previewDayCount(expectedReturnDate);
  const previewTotal = dailyRateSum * previewDays;

  const canAdvanceFrom = {
    1: selectedCustomer !== null,
    2: selectedUnits.length > 0,
    3: expectedReturnDate !== '' && depositMethod !== '',
  };

  function goNext() {
    if (canAdvanceFrom[step]) setStep((s) => Math.min(s + 1, 4));
  }

  function goBack() {
    setSubmitError('');
    setStep((s) => Math.max(s - 1, 1));
  }

  async function handleSubmit() {
    setSubmitError('');
    setSubmitting(true);
    try {
      const payload = {
        customer_id: selectedCustomer.customer_id,
        items: selectedUnits.map((u) => ({
          inventory_id: u.inventory_id,
          ...(u.checkout_condition.trim() ? { checkout_condition: u.checkout_condition.trim() } : {}),
        })),
        expected_return_date: expectedReturnDate,
        deposit_method: depositMethod,
        ...(overrideActive ? { deposit_override: Number(depositOverride) } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      };
      const result = await createRental(payload);
      showToast('Rental created');
      navigate(`/rentals/${result.rental_id}`);
    } catch (err) {
      setSubmitError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Link to="/rentals" className="text-sm font-medium text-accent-600 hover:text-accent-700">
            ← Back to Rentals
          </Link>
          <h1 className="mt-1 text-lg font-semibold text-gray-900">New Rental</h1>
        </div>
      </div>

      <Card>
        <Stepper step={step} />
      </Card>

      {step === 1 && (
        <Card title="Select a customer" description="Search by name, phone, or gov-ID reference.">
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-3 sm:flex-row">
              <div className="flex-1">
                <TextInput
                  type="search"
                  placeholder="Search customers…"
                  value={customerSearch}
                  onChange={(e) => handleCustomerSearchChange(e.target.value)}
                  aria-label="Search customers"
                />
              </div>
              <Button
                type="button"
                variant="secondary"
                icon={<PlusIcon />}
                onClick={() => setShowAddCustomer(true)}
              >
                Add customer
              </Button>
            </div>

            {customersLoading ? (
              <div className="flex justify-center py-10">
                <Spinner size="lg" />
              </div>
            ) : (
              <ul className="flex flex-col divide-y divide-gray-100 rounded-md border border-gray-200">
                {customerResults.length === 0 && (
                  <li className="px-4 py-6 text-center text-sm text-gray-500">No customers match your search.</li>
                )}
                {customerResults.map((row) => {
                  const isSelected = selectedCustomer?.customer_id === row.customer_id;
                  const isSelectable = !!row.is_active;
                  return (
                    <li key={row.customer_id}>
                      <button
                        type="button"
                        disabled={!isSelectable}
                        onClick={() => isSelectable && setSelectedCustomer(row)}
                        className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm transition-colors ${
                          isSelectable ? 'cursor-pointer hover:bg-gray-50' : 'cursor-not-allowed opacity-60'
                        } ${isSelected ? 'bg-accent-50' : ''}`}
                      >
                        <div>
                          <p className="font-medium text-gray-900">
                            {row.last_name}, {row.first_name}
                          </p>
                          <p className="mt-0.5 text-xs text-gray-500">
                            {row.phone || '—'}
                            {maskedGovId(row) ? ` · ${maskedGovId(row)}` : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          {!row.is_active && <StatusBadge value="Inactive" />}
                          {isSelected && <span className="text-xs font-semibold text-accent-700">Selected</span>}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </Card>
      )}

      {step === 2 && (
        <Card title="Select units" description="Available equipment only. Add an optional condition note per unit.">
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-3 sm:flex-row">
              <div className="flex-1">
                <TextInput
                  type="search"
                  placeholder="Search serial, brand, model…"
                  value={unitSearch}
                  onChange={(e) => handleUnitSearchChange(e.target.value)}
                  aria-label="Search units"
                />
              </div>
              <div className="sm:w-56">
                <Select
                  options={categories.map((c) => ({ value: c.category_id, label: c.name }))}
                  placeholder="All categories"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                />
              </div>
              <Button
                type="button"
                variant="secondary"
                icon={<QrIcon />}
                onClick={() => setShowScanUnit(true)}
              >
                Scan
              </Button>
              <Button
                type="button"
                variant="secondary"
                icon={<PlusIcon />}
                onClick={() => setShowAddUnit(true)}
              >
                Add unit
              </Button>
            </div>

            {unitsLoading ? (
              <div className="flex justify-center py-10">
                <Spinner size="lg" />
              </div>
            ) : (
              <div className="overflow-hidden rounded-md border border-gray-200">
                <table className="min-w-full divide-y divide-gray-200 text-sm">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className="w-10 px-4 py-2" />
                      <th className="px-4 py-2 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">Serial</th>
                      <th className="px-4 py-2 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">Brand / Model</th>
                      <th className="px-4 py-2 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">Category</th>
                      <th className="px-4 py-2 text-right text-xs font-semibold uppercase tracking-wide text-gray-500">Daily rate</th>
                      <th className="px-4 py-2 text-right text-xs font-semibold uppercase tracking-wide text-gray-500">Deposit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 bg-white">
                    {unitResults.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-gray-500">
                          No available units match the current filter.
                        </td>
                      </tr>
                    )}
                    {unitResults.map((unit) => {
                      const checked = selectedUnits.some((u) => u.inventory_id === unit.inventory_id);
                      return (
                        <tr
                          key={unit.inventory_id}
                          onClick={() => toggleUnit(unit)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              toggleUnit(unit);
                            } else if (event.key === ' ') {
                              event.preventDefault();
                              toggleUnit(unit);
                            }
                          }}
                          tabIndex={0}
                          role="button"
                          className={`cursor-pointer transition-colors hover:bg-gray-50 ${checked ? 'bg-accent-50' : ''}`}
                        >
                          <td className="px-4 py-2" onClick={(e) => e.stopPropagation()}>
                            <Checkbox
                              checked={checked}
                              onChange={() => toggleUnit(unit)}
                              aria-label={`Select ${unit.serial_number}`}
                            />
                          </td>
                          <td className="px-4 py-2 font-medium text-gray-900">{unit.serial_number}</td>
                          <td className="px-4 py-2 text-gray-800">
                            {unit.brand ? `${unit.brand} ` : ''}
                            {unit.model}
                          </td>
                          <td className="px-4 py-2 text-gray-800">{unit.category_name}</td>
                          <td className="px-4 py-2 text-right text-gray-800">{formatMoney(unit.daily_rate)}</td>
                          <td className="px-4 py-2 text-right text-gray-800">{formatMoney(unit.deposit_amount)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {selectedUnits.length > 0 && (
              <div className="flex flex-col gap-3 rounded-md border border-gray-200 bg-gray-50 p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                  Selected units ({selectedUnits.length})
                </h3>
                {selectedUnits.map((u) => (
                  <div key={u.inventory_id} className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <span className="w-40 shrink-0 text-sm font-medium text-gray-900">{u.serial_number}</span>
                    <div className="flex-1">
                      <TextInput
                        placeholder="Condition note (optional)"
                        value={u.checkout_condition}
                        onChange={(e) => updateUnitCondition(u.inventory_id, e.target.value)}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-col gap-1 border-t border-gray-100 pt-4 text-sm text-gray-600 sm:flex-row sm:justify-end sm:gap-6">
              <span>
                <span className="font-medium text-gray-900">{selectedUnits.length}</span> unit(s)
              </span>
              <span>
                Σ daily rate: <span className="font-medium text-gray-900">{formatMoney(dailyRateSum)}</span>
              </span>
              <span>
                Σ deposit: <span className="font-medium text-gray-900">{formatMoney(depositSum)}</span>
              </span>
            </div>
          </div>
        </Card>
      )}

      {step === 3 && (
        <Card title="Dates & payment">
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Expected return date" required>
                <TextInput
                  type="date"
                  min={todayIso()}
                  value={expectedReturnDate}
                  onChange={(e) => setExpectedReturnDate(e.target.value)}
                />
              </Field>
              <Field label="Deposit method" required>
                <Select
                  enumKey="depositMethod"
                  placeholder="Select method"
                  value={depositMethod}
                  onChange={(e) => setDepositMethod(e.target.value)}
                />
              </Field>
            </div>

            <Field label="Deposit override">
              <MoneyInput
                placeholder={`Computed sum: ${formatMoney(depositSum)} (leave blank to use this)`}
                value={depositOverride}
                onChange={(e) => setDepositOverride(e.target.value)}
              />
            </Field>

            <Field label="Notes">
              <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional notes for this rental" />
            </Field>

            <div className="flex flex-col gap-2 border-t border-gray-100 pt-4 text-sm text-gray-600 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-6">
              <span>
                <span className="font-medium text-gray-900">
                  {selectedCustomer ? `${selectedCustomer.first_name} ${selectedCustomer.last_name}` : '—'}
                </span>{' '}
                · {selectedUnits.length} unit(s)
              </span>
              <span className="flex flex-wrap gap-x-6 gap-y-1">
                <span>
                  Preview total:{' '}
                  <span className="font-medium text-gray-900">
                    {expectedReturnDate ? formatMoney(previewTotal) : '—'}
                  </span>
                </span>
                <span>
                  Deposit: <span className="font-medium text-gray-900">{formatMoney(depositDisplayAmount)}</span>
                </span>
              </span>
            </div>
          </div>
        </Card>
      )}

      {step === 4 && (
        <Card title="Confirm rental">
          <div className="flex flex-col gap-5">
            {submitError && (
              <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
                {submitError}
              </div>
            )}

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">Customer</h3>
              <p className="mt-1 text-sm text-gray-900">
                {selectedCustomer ? `${selectedCustomer.first_name} ${selectedCustomer.last_name}` : '—'}
              </p>
            </div>

            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Lines</h3>
              <div className="overflow-hidden rounded-md border border-gray-200">
                <table className="min-w-full divide-y divide-gray-200 text-sm">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className="px-4 py-2 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">Serial</th>
                      <th className="px-4 py-2 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">Brand / Model</th>
                      <th className="px-4 py-2 text-right text-xs font-semibold uppercase tracking-wide text-gray-500">Rate × Days</th>
                      <th className="px-4 py-2 text-right text-xs font-semibold uppercase tracking-wide text-gray-500">Subtotal (preview)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 bg-white">
                    {selectedUnits.map((u) => (
                      <tr key={u.inventory_id}>
                        <td className="px-4 py-2 font-medium text-gray-900">{u.serial_number}</td>
                        <td className="px-4 py-2 text-gray-800">
                          {u.brand ? `${u.brand} ` : ''}
                          {u.model}
                        </td>
                        <td className="px-4 py-2 text-right text-gray-800">
                          {formatMoney(u.daily_rate)} × {previewDays}
                        </td>
                        <td className="px-4 py-2 text-right text-gray-800">{formatMoney(Number(u.daily_rate) * previewDays)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-xs text-gray-400">
                Preview only — the confirmed total on the next screen comes from the server.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">Grand total (preview)</h3>
                <p className="mt-1 text-lg font-semibold text-gray-900">{formatMoney(previewTotal)}</p>
              </div>
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">Deposit</h3>
                <p className="mt-1 text-lg font-semibold text-gray-900">
                  {formatMoney(depositDisplayAmount)}
                  {overrideActive && (
                    <span className="ml-2 align-middle text-xs font-medium text-accent-700">override</span>
                  )}
                </p>
                <p className="text-xs text-gray-500">{depositMethod}</p>
              </div>
            </div>

            {notes.trim() && (
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">Notes</h3>
                <p className="mt-1 text-sm text-gray-900">{notes.trim()}</p>
              </div>
            )}
          </div>
        </Card>
      )}

      <div className="flex justify-between">
        <Button variant="secondary" onClick={goBack} disabled={step === 1 || submitting}>
          Back
        </Button>
        {step < 4 ? (
          <Button variant="primary" onClick={goNext} disabled={!canAdvanceFrom[step]}>
            Next
          </Button>
        ) : (
          <Button variant="primary" loading={submitting} onClick={handleSubmit}>
            Confirm & check out
          </Button>
        )}
      </div>

      <CustomerFormModal
        open={showAddCustomer}
        onClose={() => setShowAddCustomer(false)}
        mode="create"
        onSaved={handleCustomerCreated}
      />

      <InventoryFormModal
        open={showAddUnit}
        onClose={() => setShowAddUnit(false)}
        mode="create"
        onSaved={handleUnitCreated}
      />

      <ScannerModal
        open={showScanUnit}
        onClose={() => setShowScanUnit(false)}
        onResolved={handleUnitScanned}
        title="Scan unit"
      />
    </div>
  );
}
