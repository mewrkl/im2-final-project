import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import CustomerDetail from './CustomerDetail.jsx';
import * as customersApi from '../api/customers.js';
import { ApiError } from '../api/client.js';

vi.mock('../api/customers.js', () => ({
  getCustomer: vi.fn(),
  listCustomerRentals: vi.fn(),
}));

function DetailStub() {
  return <div>Rental Detail Stub</div>;
}

function renderPage(id = '1') {
  return render(
    <MemoryRouter initialEntries={[`/customers/${id}`]}>
      <Routes>
        <Route path="/customers/:id" element={<CustomerDetail />} />
        <Route path="/rentals/:id" element={<DetailStub />} />
      </Routes>
    </MemoryRouter>,
  );
}

const CUSTOMER = {
  customer_id: 1,
  first_name: 'Ana',
  last_name: 'Reyes',
  phone: '09171234501',
  email: 'ana.reyes@gmail.com',
  address: 'Parañaque City',
  gov_id_type: "Driver's License",
  gov_id_last4: '4821',
  is_active: 1,
  created_at: '2026-01-01T00:00:00.000Z',
};

const RENTAL_ROWS = [
  {
    rental_id: 7,
    customer_id: 1,
    customer_name: 'Ana Reyes',
    rental_date: '2026-06-01',
    expected_return_date: '2026-06-05',
    actual_return_date: '2026-06-05',
    status: 'Returned',
    // Fully settled — the history row badges the derived word 'Completed'.
    settlement_state: 'completed',
    item_count: 2,
    total_amount: '4000.00',
  },
];

describe('CustomerDetail page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the customer info card (masked gov-ID as stored) and rental history; a row click navigates to rental detail', async () => {
    customersApi.getCustomer.mockResolvedValue(CUSTOMER);
    customersApi.listCustomerRentals.mockResolvedValue(RENTAL_ROWS);
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText('Reyes, Ana')).toBeInTheDocument();
    expect(
      screen.getByText((_, node) => node?.textContent === "Driver's License ••••4821", { selector: 'span' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();
    // The rental row wears its derived settlement word, not the raw 'Returned'.
    expect(screen.getByText('Completed')).toBeInTheDocument();

    await user.click(screen.getByText('#7'));
    expect(await screen.findByText('Rental Detail Stub')).toBeInTheDocument();
  });

  it('shows a not-found card on a 404', async () => {
    customersApi.getCustomer.mockRejectedValue(new ApiError(404, 'Customer not found'));
    customersApi.listCustomerRentals.mockResolvedValue([]);
    renderPage('999999');

    expect(await screen.findByText('Customer not found')).toBeInTheDocument();
  });

  it('shows an explicit error banner on a non-404 failure', async () => {
    customersApi.getCustomer.mockRejectedValue(new ApiError(500, 'Something broke'));
    customersApi.listCustomerRentals.mockResolvedValue([]);
    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent('Something broke');
  });
});
