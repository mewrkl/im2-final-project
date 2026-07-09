import { render, screen, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route, useParams } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import NewRental from './NewRental.jsx';
import * as customersApi from '../api/customers.js';
import * as inventoryApi from '../api/inventory.js';
import * as categoriesApi from '../api/categories.js';
import * as rentalsApi from '../api/rentals.js';
import { ApiError } from '../api/client.js';
import { EnumsContext } from '../context/EnumsContext.jsx';
import { ToastProvider } from '../context/ToastContext.jsx';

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

function fillDateAndMethod(method = 'GCash') {
  fireEvent.change(screen.getByLabelText(/^Expected return date/), { target: { value: '2026-08-01' } });
  fireEvent.change(screen.getByLabelText(/^Deposit method/), { target: { value: method } });
}

describe('NewRental wizard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    customersApi.listCustomers.mockResolvedValue({ rows: CUSTOMERS, total: CUSTOMERS.length, page: 1, pageSize: 100 });
    inventoryApi.listInventory.mockResolvedValue({ rows: UNITS, total: UNITS.length, page: 1, pageSize: 100 });
    categoriesApi.listCategories.mockResolvedValue(CATEGORIES);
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
    });

    expect(await screen.findByText('Rental Detail 42')).toBeInTheDocument();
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
    // Modal closes, the new customer appears in the results list, auto-selected.
    expect(screen.queryByRole('dialog', { name: 'New Customer' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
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
    await user.type(screen.getByLabelText(/Deposit/), '5000');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(inventoryApi.createUnit).toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: 'New Unit' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
    // Appears both in the results table and the "Selected units" summary block.
    expect(screen.getAllByText('NEW-UNIT-055').length).toBeGreaterThan(0);
  });

  it('step 2 "Scan" injects+selects a resolved Available unit and closes the scanner', async () => {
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

  it('scanning a unit that is not Available shows the actual status and keeps the scanner open', async () => {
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
