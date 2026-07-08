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
}));

vi.mock('../api/inventory.js', () => ({
  listInventory: vi.fn(),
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
    customersApi.listCustomers.mockResolvedValue(CUSTOMERS);
    inventoryApi.listInventory.mockResolvedValue(UNITS);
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
});
