import { render, screen, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route, useParams } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import NewRental from './NewRental.jsx';
import * as customersApi from '../api/customers.js';
import * as inventoryApi from '../api/inventory.js';
import * as categoriesApi from '../api/categories.js';
import * as rentalsApi from '../api/rentals.js';
import * as settingsApi from '../api/settings.js';
import { ApiError } from '../api/client.js';
import { EnumsContext } from '../context/EnumsContext.jsx';
import { ToastProvider } from '../context/ToastContext.jsx';
import { todayIso } from '../lib/format.js';

// One calendar day after "today" (real clock — the wizard's own
// previewDayCount reads todayIso() at render time, so fake timers aren't
// needed; matching its local-midnight-to-local-midnight math here keeps the
// diff pinned at exactly 1 regardless of which day the suite actually runs).
function tomorrowIso() {
  const d = new Date(`${todayIso()}T00:00:00`);
  d.setDate(d.getDate() + 1);
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${month}-${day}`;
}

vi.mock('../api/customers.js', () => ({
  listCustomers: vi.fn(),
  createCustomer: vi.fn(),
  updateCustomer: vi.fn(),
}));

vi.mock('../api/inventory.js', () => ({
  listInventory: vi.fn(),
  createUnit: vi.fn(),
  updateUnit: vi.fn(),
  getInventoryBySerial: vi.fn(),
}));

// qr-scanner needs a real camera/worker in the browser — stub it so opening
// the scanner in jsdom exercises only the manual-input path.
vi.mock('qr-scanner', () => ({
  default: class MockQrScanner {
    static hasCamera = vi.fn().mockResolvedValue(false);
    start = vi.fn().mockResolvedValue(undefined);
    stop = vi.fn();
    destroy = vi.fn();
  },
}));

vi.mock('../api/categories.js', () => ({
  listCategories: vi.fn(),
}));

vi.mock('../api/rentals.js', () => ({
  createRental: vi.fn(),
}));

vi.mock('../api/settings.js', () => ({
  getSettings: vi.fn(),
}));

const MOCK_ENUMS = {
  depositMethod: ['Cash', 'GCash'],
};

const CUSTOMERS = [
  {
    customer_id: 1,
    first_name: 'Ana',
    last_name: 'Reyes',
    phone: '09171234501',
    gov_id_type: "Driver's License",
    gov_id_last4: '4821',
    is_active: 1,
  },
  {
    customer_id: 6,
    first_name: 'Ramon',
    last_name: 'Aquino',
    phone: '09226789006',
    gov_id_type: null,
    gov_id_last4: null,
    is_active: 0,
  },
];

const UNITS = [
  {
    inventory_id: 3,
    category_id: 1,
    category_name: 'Camera Bodies',
    serial_number: 'NK-Z6M3-003',
    model: 'Z6 III',
    brand: 'Nikon',
    daily_rate: '1000.00',
    deposit_amount: '13000.00',
    availability: 'Available',
  },
  {
    inventory_id: 4,
    category_id: 2,
    category_name: 'Lenses',
    serial_number: 'RF2470-004',
    model: 'RF 24-70mm f/2.8L IS USM',
    brand: 'Canon',
    daily_rate: '700.00',
    deposit_amount: '8000.00',
    availability: 'Available',
  },
];

const CATEGORIES = [
  { category_id: 1, name: 'Camera Bodies' },
  { category_id: 2, name: 'Lenses' },
];

// Deliberately more than one page's worth, for the paging tests below.
const MANY_CUSTOMERS = Array.from({ length: 25 }, (_, i) => ({
  customer_id: 100 + i,
  first_name: `First${i + 1}`,
  last_name: `Last${String(i + 1).padStart(2, '0')}`,
  phone: null,
  gov_id_type: null,
  gov_id_last4: null,
  is_active: 1,
}));

const MANY_UNITS = Array.from({ length: 25 }, (_, i) => ({
  inventory_id: 200 + i,
  category_id: 1,
  category_name: 'Camera Bodies',
  serial_number: `UNIT-${String(i + 1).padStart(2, '0')}`,
  model: `Model ${i + 1}`,
  brand: 'TestBrand',
  daily_rate: '500.00',
  deposit_amount: '5000.00',
  availability: 'Available',
}));

function DetailStub() {
  const { id } = useParams();
  return <div>Rental Detail {id}</div>;
}

function renderWizard() {
  return render(
    <MemoryRouter initialEntries={['/rentals/new']}>
      <ToastProvider>
        <EnumsContext.Provider value={MOCK_ENUMS}>
          <Routes>
            <Route path="/rentals/new" element={<NewRental />} />
            <Route path="/rentals/:id" element={<DetailStub />} />
          </Routes>
        </EnumsContext.Provider>
      </ToastProvider>
    </MemoryRouter>,
  );
}

async function selectCustomer(user, name = 'Reyes, Ana') {
  await user.click(await screen.findByText(name));
}

async function selectUnits(user, serials) {
  for (const serial of serials) {
    await user.click(await screen.findByText(serial));
  }
}

function fillDateAndMethod(method = 'GCash', referenceNo = 'GCASH-REF-001') {
  fireEvent.change(screen.getByLabelText(/^Expected return date/), { target: { value: '2026-08-01' } });
  fireEvent.change(screen.getByLabelText(/^Deposit method/), { target: { value: method } });
  if (method === 'GCash') {
    fireEvent.change(screen.getByLabelText(/^Reference no\./), { target: { value: referenceNo } });
  }
}

describe('NewRental wizard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    customersApi.listCustomers.mockResolvedValue({ rows: CUSTOMERS, total: CUSTOMERS.length, page: 1, pageSize: 5 });
    inventoryApi.listInventory.mockResolvedValue({ rows: UNITS, total: UNITS.length, page: 1, pageSize: 10 });
    categoriesApi.listCategories.mockResolvedValue(CATEGORIES);
    settingsApi.getSettings.mockResolvedValue({ daily_penalty_rate: '150.00' });
  });

  it('gates Next until a customer, then a unit, then a valid date + method are provided', async () => {
    const user = userEvent.setup();
    renderWizard();

    await screen.findByText('Reyes, Ana');
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();

    await selectCustomer(user);
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Next' }));

    expect(await screen.findByText('Select units')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();

    await selectUnits(user, ['NK-Z6M3-003']);
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Next' }));

    expect(await screen.findByRole('heading', { name: 'Dates & payment' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();

    fillDateAndMethod();
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
  });

  it('inactive customer row is not selectable', async () => {
    const user = userEvent.setup();
    renderWizard();

    await screen.findByText('Aquino, Ramon');
    expect(screen.getByText('Inactive')).toBeInTheDocument();

    await user.click(screen.getByText('Aquino, Ramon'));
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });

  it('full flow: submits the exact checkout payload shape and navigates to the new rental', async () => {
    const user = userEvent.setup();
    rentalsApi.createRental.mockResolvedValue({
      rental_id: 42,
      status: 'Active',
      total_amount: '5100.00',
      deposit_id: 9,
      deposit_amount: '9999.00',
    });

    renderWizard();

    await selectCustomer(user);
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await selectUnits(user, ['NK-Z6M3-003', 'RF2470-004']);
    const conditionInputs = screen.getAllByPlaceholderText('Condition note (optional)');
    await user.type(conditionInputs[1], 'Minor scuff');
    await user.click(screen.getByRole('button', { name: 'Next' }));

    fillDateAndMethod('GCash');
    fireEvent.change(screen.getByLabelText(/^Deposit override/), { target: { value: '9999' } });
    await user.click(screen.getByRole('button', { name: 'Next' }));

    expect(await screen.findByText('Confirm rental')).toBeInTheDocument();
    expect(screen.getByText('Ana Reyes')).toBeInTheDocument();
    expect(screen.getByText('override')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Confirm & check out' }));

    expect(rentalsApi.createRental).toHaveBeenCalledWith({
      customer_id: 1,
      items: [{ inventory_id: 3 }, { inventory_id: 4, checkout_condition: 'Minor scuff' }],
      expected_return_date: '2026-08-01',
      deposit_method: 'GCash',
      deposit_override: 9999,
      reference_no: 'GCASH-REF-001',
    });

    expect(await screen.findByText('Rental Detail 42')).toBeInTheDocument();
  });

  it('step 4 "View rental terms" opens the terms modal on the Rental terms tab', async () => {
    const user = userEvent.setup();
    renderWizard();

    await selectCustomer(user);
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await selectUnits(user, ['NK-Z6M3-003']);
    await user.click(screen.getByRole('button', { name: 'Next' }));

    fillDateAndMethod('Cash');
    await user.click(screen.getByRole('button', { name: 'Next' }));

    expect(await screen.findByText('Confirm rental')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Terms & conditions' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'View rental terms' }));

    expect(await screen.findByRole('dialog', { name: 'Terms & conditions' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Rental terms' })).toHaveAttribute('aria-selected', 'true');
  });

  it('a 409 from the server renders inline on the confirm step and keeps wizard state', async () => {
    const user = userEvent.setup();
    rentalsApi.createRental.mockRejectedValue(new ApiError(409, 'Unit(s) not Available: NK-Z6M3-003'));

    renderWizard();

    await selectCustomer(user);
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await selectUnits(user, ['NK-Z6M3-003']);
    await user.click(screen.getByRole('button', { name: 'Next' }));

    fillDateAndMethod('Cash');
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await user.click(screen.getByRole('button', { name: 'Confirm & check out' }));

    expect(await screen.findByText('Unit(s) not Available: NK-Z6M3-003')).toBeInTheDocument();
    // Wizard state survives the failed submit — still on the confirm step, customer intact.
    expect(screen.getByText('Confirm rental')).toBeInTheDocument();
    expect(screen.getByText('Ana Reyes')).toBeInTheDocument();
  });

  it('step 1 "Add customer" creates and auto-selects a new customer without leaving the wizard', async () => {
    const user = userEvent.setup();
    customersApi.createCustomer.mockResolvedValue({
      customer_id: 99,
      first_name: 'Nico',
      last_name: 'Santos',
      phone: '09990001111',
      is_active: 1,
      gov_id_type: null,
      gov_id_last4: null,
    });

    renderWizard();
    await screen.findByText('Reyes, Ana');

    await user.click(screen.getByRole('button', { name: 'Add customer' }));
    expect(await screen.findByRole('dialog', { name: 'New Customer' })).toBeInTheDocument();

    await user.type(screen.getByLabelText(/First name/), 'Nico');
    await user.type(screen.getByLabelText(/Last name/), 'Santos');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(customersApi.createCustomer).toHaveBeenCalled();
    // Modal closes and the new customer is selected. The list refetches under the
    // active search and need not contain them — the mocked list provably doesn't,
    // so this singular getByText passing is itself proof the name is coming from
    // the "Selected customer" summary rather than an injected row.
    expect(screen.queryByRole('dialog', { name: 'New Customer' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
    expect(screen.getByText('Selected customer')).toBeInTheDocument();
    expect(screen.getByText('Santos, Nico')).toBeInTheDocument();
  });

  it('step 2 "Add unit" creates and auto-selects a new unit without leaving the wizard', async () => {
    const user = userEvent.setup();
    inventoryApi.createUnit.mockResolvedValue({
      inventory_id: 55,
      category_id: 1,
      category_name: 'Camera Bodies',
      serial_number: 'NEW-UNIT-055',
      model: 'Test Model',
      brand: 'TestBrand',
      daily_rate: '500.00',
      deposit_amount: '5000.00',
      availability: 'Available',
    });

    renderWizard();
    await selectCustomer(user);
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await screen.findByText('Select units');
    await user.click(screen.getByRole('button', { name: 'Add unit' }));
    expect(await screen.findByRole('dialog', { name: 'New Unit' })).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/Category/), 'Camera Bodies');
    await user.type(screen.getByLabelText(/Serial number/), 'NEW-UNIT-055');
    await user.type(screen.getByLabelText(/Model/), 'Test Model');
    await user.type(screen.getByLabelText(/Daily rate/), '500');
    await user.type(screen.getByLabelText(/Replacement cost/), '150000');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(inventoryApi.createUnit).toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: 'New Unit' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
    // Appears in the "Selected units" summary; the results table refetches under
    // the current filter and need not contain it.
    expect(screen.getAllByText('NEW-UNIT-055').length).toBeGreaterThan(0);
  });

  // The picker used to ask for pageSize:100 — the server's own clamp ceiling —
  // and drop the response's `total`, so a shop with more rows than that had
  // customers it could never select and no sign they existed. These two lock in
  // that the list pages, and that paging away from a selection doesn't lose it.
  it('reaches customers beyond the first page and keeps a selection made on an earlier one', async () => {
    const user = userEvent.setup();
    customersApi.listCustomers.mockImplementation((search, { page = 1, pageSize = 5 } = {}) =>
      Promise.resolve({
        rows: MANY_CUSTOMERS.slice((page - 1) * pageSize, page * pageSize),
        total: MANY_CUSTOMERS.length,
        page,
        pageSize,
      }),
    );

    renderWizard();

    // 5 to a page, so row 21 is four pages away — the kind of row the old
    // picker rendered off the end of its 100-row slab and could never reach.
    await screen.findByText('Last01, First1');
    expect(screen.getByText('1–5 of 25')).toBeInTheDocument();
    expect(screen.queryByText('Last21, First21')).not.toBeInTheDocument();

    await user.click(screen.getByText('Last01, First1'));
    for (let i = 0; i < 4; i += 1) {
      await user.click(screen.getByRole('button', { name: 'Next page' }));
    }

    expect(await screen.findByText('Last21, First21')).toBeInTheDocument();
    expect(customersApi.listCustomers).toHaveBeenLastCalledWith('', expect.objectContaining({ page: 5 }));

    // The last page holds rows 21-25, so the page-1 selection can only be
    // rendering from the summary — it survived four list swaps, Next still open.
    expect(screen.getByText('Selected customer')).toBeInTheDocument();
    expect(screen.getByText('Last01, First1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
  });

  it('offers the picker page sizes rather than the table pages\', starting at 5 customers and 10 units', async () => {
    const user = userEvent.setup();
    customersApi.listCustomers.mockImplementation((search, { page = 1, pageSize = 5 } = {}) =>
      Promise.resolve({ rows: MANY_CUSTOMERS.slice((page - 1) * pageSize, page * pageSize), total: 25, page, pageSize }),
    );
    inventoryApi.listInventory.mockImplementation(({ page = 1, pageSize = 10 } = {}) =>
      Promise.resolve({ rows: MANY_UNITS.slice((page - 1) * pageSize, page * pageSize), total: 25, page, pageSize }),
    );

    renderWizard();

    await screen.findByText('Last01, First1');
    const customerSelect = await screen.findByRole('combobox', { name: 'Rows per page' });
    expect([...customerSelect.options].map((o) => o.value)).toEqual(['5', '10', '20']);
    expect(customerSelect).toHaveValue('5');
    expect(customersApi.listCustomers).toHaveBeenCalledWith('', expect.objectContaining({ pageSize: 5 }));

    await user.click(screen.getByText('Last01, First1'));
    await user.click(screen.getByRole('button', { name: 'Next' }));

    // Units browse wider than customers, so they start a page-size up.
    await screen.findByText('Select units');
    const unitSelect = await screen.findByRole('combobox', { name: 'Rows per page' });
    expect(unitSelect).toHaveValue('10');
    expect(inventoryApi.listInventory).toHaveBeenCalledWith(expect.objectContaining({ pageSize: 10 }));
  });

  it('lets a unit selected on an earlier page still be removed from the summary', async () => {
    const user = userEvent.setup();
    inventoryApi.listInventory.mockImplementation(({ page = 1, pageSize = 10 } = {}) =>
      Promise.resolve({
        rows: MANY_UNITS.slice((page - 1) * pageSize, page * pageSize),
        total: MANY_UNITS.length,
        page,
        pageSize,
      }),
    );

    renderWizard();
    await selectCustomer(user);
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await screen.findByText('Select units');
    await screen.findByText('UNIT-01');
    expect(screen.queryByText('UNIT-11')).not.toBeInTheDocument();

    await user.click(screen.getByText('UNIT-01'));
    expect(screen.getByText('Selected units (1)')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Next page' }));
    expect(await screen.findByText('UNIT-11')).toBeInTheDocument();

    // Exactly one UNIT-01 left, and it's the summary's — the table row it was
    // selected from is now on another page. Clicking that row was the only way
    // to deselect before this change, so Remove is what keeps an off-page
    // selection reversible rather than stuck on the rental.
    expect(screen.getAllByText('UNIT-01')).toHaveLength(1);
    expect(screen.getByText('Selected units (1)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Remove UNIT-01' }));

    expect(screen.queryByText('Selected units (1)')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });

  // Scan-to-add is temporarily hidden from the UI (NewRental.jsx) — re-enable
  // these two tests when the "Scan" button/modal render is restored.
  it.skip('step 2 "Scan" injects+selects a resolved Available unit and closes the scanner', async () => {
    const user = userEvent.setup();
    const SCANNED_UNIT = {
      inventory_id: 77,
      category_id: 1,
      category_name: 'Camera Bodies',
      serial_number: 'SCANNED-077',
      model: 'Scanned Model',
      brand: 'TestBrand',
      daily_rate: '250.00',
      deposit_amount: '2000.00',
      availability: 'Available',
    };
    inventoryApi.getInventoryBySerial.mockResolvedValue(SCANNED_UNIT);

    renderWizard();
    await selectCustomer(user);
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await screen.findByText('Select units');
    await user.click(screen.getByRole('button', { name: 'Scan' }));
    expect(await screen.findByRole('dialog', { name: 'Scan unit' })).toBeInTheDocument();

    await user.type(screen.getByLabelText('Serial number'), 'SCANNED-077');
    await user.click(screen.getByRole('button', { name: 'Look up' }));

    expect(inventoryApi.getInventoryBySerial).toHaveBeenCalledWith('SCANNED-077');
    // Single-scan add: the scanner closes and the unit is selected.
    expect(screen.queryByRole('dialog', { name: 'Scan unit' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
    expect(screen.getAllByText('SCANNED-077').length).toBeGreaterThan(0);
  });

  // The bug this pair guards: Step 3/4 used to label the item-cost-only figure
  // "total" next to an unsummed deposit, so the displayed "total" could show
  // smaller than the deposit. previewDays is pinned via fake system time so
  // dailyRateSum * previewDays lands on exactly 1500 (one day), making the
  // subtotal+deposit math ₱17,220.00 predictable rather than depending on the
  // real clock at test-run time.
  it('step 4 "Total due at checkout" is the subtotal plus the deposit, not the subtotal alone', async () => {
    const user = userEvent.setup();
    const BUDGET_UNIT = {
      inventory_id: 9,
      category_id: 1,
      category_name: 'Camera Bodies',
      serial_number: 'BUDGET-009',
      model: 'Budget Cam',
      brand: 'TestBrand',
      daily_rate: '1500.00',
      deposit_amount: '15720.00',
      availability: 'Available',
    };
    inventoryApi.listInventory.mockResolvedValue({ rows: [BUDGET_UNIT], total: 1, page: 1, pageSize: 10 });

    renderWizard();
    await selectCustomer(user);
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await selectUnits(user, ['BUDGET-009']);
    await user.click(screen.getByRole('button', { name: 'Next' }));

    fireEvent.change(screen.getByLabelText(/^Expected return date/), { target: { value: tomorrowIso() } });
    fireEvent.change(screen.getByLabelText(/^Deposit method/), { target: { value: 'Cash' } });

    // Step 3 shows all three figures — subtotal 1,500.00, deposit
    // 15,720.00, and their sum 17,220.00 — never the subtotal alone.
    expect(screen.getByText('Subtotal (preview):')).toBeInTheDocument();
    expect(screen.getByText('Total due at checkout:')).toBeInTheDocument();
    expect(screen.getByText(/₱17,220.00/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Next' }));

    expect(await screen.findByText('Confirm rental')).toBeInTheDocument();
    expect(screen.getByText('Total due at checkout (preview)')).toBeInTheDocument();
    expect(screen.getByText('₱17,220.00')).toBeInTheDocument();
  });

  it('step 4 "Total due at checkout" tracks a live deposit override, not the computed deposit sum', async () => {
    const user = userEvent.setup();
    const BUDGET_UNIT = {
      inventory_id: 9,
      category_id: 1,
      category_name: 'Camera Bodies',
      serial_number: 'BUDGET-009',
      model: 'Budget Cam',
      brand: 'TestBrand',
      daily_rate: '1500.00',
      deposit_amount: '15720.00',
      availability: 'Available',
    };
    inventoryApi.listInventory.mockResolvedValue({ rows: [BUDGET_UNIT], total: 1, page: 1, pageSize: 10 });

    renderWizard();
    await selectCustomer(user);
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await selectUnits(user, ['BUDGET-009']);
    await user.click(screen.getByRole('button', { name: 'Next' }));

    fireEvent.change(screen.getByLabelText(/^Expected return date/), { target: { value: tomorrowIso() } });
    fireEvent.change(screen.getByLabelText(/^Deposit method/), { target: { value: 'Cash' } });
    fireEvent.change(screen.getByLabelText(/^Deposit override/), { target: { value: '3000' } });

    // 1,500.00 subtotal + the 3,000.00 override, not the 15,720.00 computed sum.
    expect(screen.getByText(/₱4,500.00/)).toBeInTheDocument();
    expect(screen.queryByText(/₱17,220.00/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Next' }));

    expect(await screen.findByText('Confirm rental')).toBeInTheDocument();
    expect(screen.getByText('₱4,500.00')).toBeInTheDocument();
  });

  it.skip('scanning a unit that is not Available shows the actual status and keeps the scanner open', async () => {
    const user = userEvent.setup();
    inventoryApi.getInventoryBySerial.mockResolvedValue({
      inventory_id: 88,
      category_id: 1,
      category_name: 'Camera Bodies',
      serial_number: 'RENTED-088',
      model: 'Rented Model',
      brand: 'TestBrand',
      daily_rate: '250.00',
      deposit_amount: '2000.00',
      availability: 'Rented Out',
    });

    renderWizard();
    await selectCustomer(user);
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await screen.findByText('Select units');
    await user.click(screen.getByRole('button', { name: 'Scan' }));
    expect(await screen.findByRole('dialog', { name: 'Scan unit' })).toBeInTheDocument();

    await user.type(screen.getByLabelText('Serial number'), 'RENTED-088');
    await user.click(screen.getByRole('button', { name: 'Look up' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('RENTED-088 is Rented Out');
    // Rejected: scanner stays open, unit is not added.
    expect(screen.getByRole('dialog', { name: 'Scan unit' })).toBeInTheDocument();
  });
});
