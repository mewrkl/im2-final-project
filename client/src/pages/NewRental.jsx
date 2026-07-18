import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { listCustomers } from '../api/customers.js';
import { listInventory } from '../api/inventory.js';
import { listCategories } from '../api/categories.js';
import { createRental } from '../api/rentals.js';
import { ApiError } from '../api/client.js';
import { formatMoney, todayIso } from '../lib/format.js';
import { usePaginatedList } from '../hooks/usePaginatedList.js';
import Button from '../components/Button.jsx';
import Pagination from '../components/Pagination.jsx';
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
import TermsModal from '../components/TermsModal.jsx';
import { useToast } from '../context/ToastContext.jsx';

const STEPS = [
  { key: 1, label: 'Customer' },
  { key: 2, label: 'Units' },
  { key: 3, label: 'Dates & payment' },
  { key: 4, label: 'Confirm' },
];

// The pickers run shorter than the table pages (10/20/50): here the list is a
// step to get through, not a screen to work in, so the useful sizes are small
// and 50 — which would bury the step buttons — isn't offered at all. Customers
// start at 5 and units at 10: you pick exactly one customer, usually by search,
// but you often browse several units.
//
// These sizes are deliberately not persisted (see the two usePaginatedList
// calls). Persistence is one app-wide key by design, so two pickers on one
// screen can't remember two different sizes — and 5 isn't in the app-wide
// allowlist, so writing it would read back as "not set" everywhere else.
const PICKER_PAGE_SIZES = [5, 10, 20];
const CUSTOMER_PAGE_SIZE = 5;
const UNIT_PAGE_SIZE = 10;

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

  // Step 1 — customer. `customerSearch` is the input's value; `customerSearchFilter`
  // is the debounced copy the fetch actually keys off, so a keystroke doesn't
  // refetch (and reset the page) on every character.
  const [customerSearch, setCustomerSearch] = useState('');
  const [customerSearchFilter, setCustomerSearchFilter] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState(null);
  const [showAddCustomer, setShowAddCustomer] = useState(false);
  const customerDebounce = useRef(null);

  // Step 2 — units
  const [categories, setCategories] = useState([]);
  const [categoryFilter, setCategoryFilter] = useState('');
  const [unitSearch, setUnitSearch] = useState('');
  const [unitSearchFilter, setUnitSearchFilter] = useState('');
  const [selectedUnits, setSelectedUnits] = useState([]); // [{ inventory_id, serial_number, brand, model, daily_rate, deposit_amount, checkout_condition }]
  const [showAddUnit, setShowAddUnit] = useState(false);
  const [showScanUnit, setShowScanUnit] = useState(false);
  const unitDebounce = useRef(null);

  // Step 3 — dates & payment
  const [expectedReturnDate, setExpectedReturnDate] = useState('');
  const [depositMethod, setDepositMethod] = useState('');
  const [depositOverride, setDepositOverride] = useState('');
  const [referenceNo, setReferenceNo] = useState('');
  const [notes, setNotes] = useState('');

  // Submission
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');

  // Step 4 — pre-checkout terms disclosure
  const [showTerms, setShowTerms] = useState(false);

  // Both pickers page through the server rather than asking for one oversized
  // slab: the previous `pageSize: 100` was the server's own clamp ceiling, so
  // once a shop passed 100 customers the 101st was unreachable here — silently,
  // since the response's `total` was discarded too.
  //
  // The fetcher's closed-over values and the `filters` object below it must stay
  // in lock-step. The hook only reads `filters` to notice a change (and reset to
  // page 1); the values it actually sends come from the fetcher's closure.
  const fetchCustomers = useCallback(
    ({ page, pageSize }) => listCustomers(customerSearchFilter, { page, pageSize }),
    [customerSearchFilter],
  );
  const {
    rows: customerResults,
    total: customerTotal,
    page: customerPage,
    pageSize: customerPageSize,
    loading: customersLoading,
    error: customersError,
    setPage: setCustomerPage,
    setPageSize: setCustomerPageSize,
    reload: reloadCustomers,
  } = usePaginatedList(fetchCustomers, { search: customerSearchFilter }, { pageSize: CUSTOMER_PAGE_SIZE });

  // No `isActive` filter: inactive customers stay listed but disabled, so a
  // staffer can tell "Ramon is inactive" apart from "Ramon isn't registered".
  const fetchUnits = useCallback(
    ({ page, pageSize }) =>
      listInventory({
        availability: 'Available',
        category: categoryFilter || undefined,
        search: unitSearchFilter || undefined,
        page,
        pageSize,
      }),
    [categoryFilter, unitSearchFilter],
  );
  const {
    rows: unitResults,
    total: unitTotal,
    page: unitPage,
    pageSize: unitPageSize,
    loading: unitsLoading,
    error: unitsError,
    setPage: setUnitPage,
    setPageSize: setUnitPageSize,
    reload: reloadUnits,
  } = usePaginatedList(
    fetchUnits,
    { availability: 'Available', category: categoryFilter, search: unitSearchFilter },
    { pageSize: UNIT_PAGE_SIZE },
  );

  useEffect(() => {
    listCategories()
      .then(setCategories)
      .catch(() => setCategories([]));
  }, []);

  // Both handlers only move the debounced filter; the hook owns the refetch and
  // resets to page 1 itself, so nothing here calls setPage.
  function handleCustomerSearchChange(value) {
    setCustomerSearch(value);
    if (customerDebounce.current) clearTimeout(customerDebounce.current);
    customerDebounce.current = setTimeout(() => setCustomerSearchFilter(value.trim()), 300);
  }

  function handleUnitSearchChange(value) {
    setUnitSearch(value);
    if (unitDebounce.current) clearTimeout(unitDebounce.current);
    unitDebounce.current = setTimeout(() => setUnitSearchFilter(value.trim()), 300);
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

  // Step 1 "Add customer": select the row we were just handed, then refetch.
  // The selection deliberately doesn't wait on the refetch, which reloads under
  // whatever search is active and so need not contain the new customer at all —
  // wrong search, or simply a later page. The "Selected customer" summary below
  // the list, not a row injected into it, is what confirms the choice.
  function handleCustomerCreated(newCustomer) {
    setShowAddCustomer(false);
    setSelectedCustomer(newCustomer);
    reloadCustomers();
  }

  // Step 2 "Add unit": same shape — a new unit is always Available, but "matches
  // the filter" no longer implies "is on the page you're looking at".
  function handleUnitCreated(newUnit) {
    setShowAddUnit(false);
    if (!selectedUnits.some((u) => u.inventory_id === newUnit.inventory_id)) {
      toggleUnit(newUnit);
    }
    reloadUnits();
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
    // No refetch: a scan reads, it doesn't mutate — nothing changed server-side,
    // and a scanned unit bypasses the step's Available+search filter by design,
    // so a reload couldn't surface it anyway. The toast confirms the add and the
    // "Selected units" block (with its Remove) is where it lives afterwards.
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
    3:
      expectedReturnDate !== '' &&
      depositMethod !== '' &&
      (depositMethod !== 'GCash' || referenceNo.trim() !== ''),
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
        ...(referenceNo.trim() ? { reference_no: referenceNo.trim() } : {}),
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
    // min-h-full so this column always fills <main>, which is what lets the
    // step bar's mt-auto push it to the bottom on a short step instead of
    // letting it ride up under the content. Resolves at lg+, where the shell
    // (lg:h-screen) gives <main> a definite height to take a percentage of.
    <div className="flex min-h-full flex-col gap-5">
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

            {customersError && (
              <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
                {customersError}
              </div>
            )}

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

            {/* Outside the loading ternary on purpose: hiding the Prev/Next you
                just clicked behind the spinner it triggered makes paging feel
                broken. Pagination self-hides when there is nothing to page. */}
            <Pagination
              page={customerPage}
              pageSize={customerPageSize}
              total={customerTotal}
              onPageChange={setCustomerPage}
              onPageSizeChange={setCustomerPageSize}
              options={PICKER_PAGE_SIZES}
            />

            {/* Also outside the ternary, and the reason paging is safe here: the
                chosen customer can now sit on another page or behind a search
                that excludes them, so the row highlight alone would leave the
                step looking empty while Next is inexplicably enabled. Reads
                "Last, First" to match the list it summarises. */}
            {selectedCustomer && (
              <div className="flex flex-col gap-3 rounded-md border border-gray-200 bg-gray-50 p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">Selected customer</h3>
                <div>
                  <p className="text-sm font-medium text-gray-900">
                    {selectedCustomer.last_name}, {selectedCustomer.first_name}
                  </p>
                  <p className="mt-0.5 text-xs text-gray-500">
                    {selectedCustomer.phone || '—'}
                    {maskedGovId(selectedCustomer) ? ` · ${maskedGovId(selectedCustomer)}` : ''}
                  </p>
                </div>
              </div>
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
              {/* Scan-to-add temporarily hidden from the UI (kept in source —
                  ScannerModal.jsx and handleUnitScanned are unchanged). */}
              <Button
                type="button"
                variant="secondary"
                icon={<PlusIcon />}
                onClick={() => setShowAddUnit(true)}
              >
                Add unit
              </Button>
            </div>

            {unitsError && (
              <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
                {unitsError}
              </div>
            )}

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

            <Pagination
              page={unitPage}
              pageSize={unitPageSize}
              total={unitTotal}
              onPageChange={setUnitPage}
              onPageSizeChange={setUnitPageSize}
              options={PICKER_PAGE_SIZES}
            />

            {/* Remove is not a convenience: deselecting used to mean clicking the
                table row again, which only works while that row is on screen.
                Paging (and scan-to-add, which bypasses the filter entirely) can
                strand a selected unit off-page, so without this the staffer
                could add a unit and then have no way to take it back off. */}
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
                    <Button
                      type="button"
                      variant="secondary"
                      className="shrink-0 px-3 py-1.5 text-xs"
                      onClick={() => toggleUnit(u)}
                      aria-label={`Remove ${u.serial_number}`}
                    >
                      Remove
                    </Button>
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
              <Field label="Reference no." required={depositMethod === 'GCash'}>
                <TextInput
                  placeholder={depositMethod === 'GCash' ? 'GCash reference number' : 'Optional'}
                  value={referenceNo}
                  onChange={(e) => setReferenceNo(e.target.value)}
                  maxLength={50}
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
                  Subtotal (preview):{' '}
                  <span className="font-medium text-gray-900">
                    {expectedReturnDate ? formatMoney(previewTotal) : '—'}
                  </span>
                </span>
                <span>
                  Deposit: <span className="font-medium text-gray-900">{formatMoney(depositDisplayAmount)}</span>
                </span>
                <span>
                  Total due at checkout:{' '}
                  <span className="font-medium text-gray-900">
                    {expectedReturnDate ? formatMoney(previewTotal + depositDisplayAmount) : '—'}
                  </span>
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

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">Subtotal (preview)</h3>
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
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                  Total due at checkout (preview)
                </h3>
                <p className="mt-1 text-xl font-bold text-gray-900">
                  {formatMoney(previewTotal + depositDisplayAmount)}
                </p>
              </div>
            </div>

            {notes.trim() && (
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">Notes</h3>
                <p className="mt-1 text-sm text-gray-900">{notes.trim()}</p>
              </div>
            )}

            <div>
              <button
                type="button"
                onClick={() => setShowTerms(true)}
                className="text-sm font-medium text-accent-700 underline-offset-2 hover:underline"
              >
                View rental terms
              </button>
            </div>
          </div>
        </Card>
      )}

      {/* Pinned so the step controls stay reachable no matter how far down the
          picker list runs. The negative insets all pay for <main>'s padding
          (p-4, sm:p-6): -mx bleeds the bar to its edges, -mb makes the resting
          position flush so it doesn't hop when it unsticks, and the negative
          `bottom` matters most — sticky resolves the offset against main's
          *content* box, so a plain bottom-0 leaves a padding-height strip of
          rows scrolling visibly underneath. Keep these three in step with
          Layout's padding if it ever changes.
          mt-auto carries the case sticky cannot: sticky only pins while the
          bar's natural position would fall below the scrollport, so on a step
          short enough not to overflow (step 1 with no customer picked yet) it
          would simply sit wherever the content happened to end, drifting up
          and down as the selected-customer summary appears. Filling the column
          (min-h-full on the root) and pushing the bar down with mt-auto fixes
          its resting place at the bottom; sticky then takes over once a list
          is long enough to scroll. -mb-4 keeps both positions identical, so
          the handover is invisible.
          Both only engage at lg and up: Layout's bounded shell (lg:h-screen
          lg:overflow-hidden) is what makes <main> a real scroll container and
          gives it the definite height min-h-full needs. Below lg the document
          scrolls instead, so the bar sits in flow. That's tolerable because
          paging keeps the page about a viewport tall — the two changes cover
          for each other, which is why forcing this on mobile isn't worth
          reworking the app-wide shell. */}
      <div className="sticky -bottom-4 z-10 -mx-4 -mb-4 mt-auto flex justify-between border-t border-gray-200 bg-white px-4 py-3 sm:-bottom-6 sm:-mx-6 sm:-mb-6 sm:px-6">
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

      <TermsModal open={showTerms} onClose={() => setShowTerms(false)} initialTab="rental" />
    </div>
  );
}
