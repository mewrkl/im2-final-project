import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import RentalDetail from './RentalDetail.jsx';
import * as rentalsApi from '../api/rentals.js';
import { ApiError } from '../api/client.js';

vi.mock('../api/rentals.js', () => ({
  listRentals: vi.fn(),
  listOverdueRentals: vi.fn(),
  getRental: vi.fn(),
}));

const RETURNED_LATE_RENTAL = {
  rental_id: 4,
  customer_id: 4,
  staff_id: 1,
  rental_date: '2026-05-10 09:00:00',
  expected_return_date: '2026-05-15',
  actual_return_date: '2026-05-18 14:00:00',
  status: 'Returned',
  total_amount: '2250.00',
  notes: 'Returned 3 days late',
  customer_first_name: 'Paolo',
  customer_last_name: 'Garcia',
  customer_phone: '09204567804',
  customer_gov_id_type: 'Postal ID',
  customer_gov_id_last4: '7734',
  customer_is_active: 1,
  staff_name: 'Maria Santos',
  items: [
    {
      rental_item_id: 5,
      inventory_id: 6,
      serial_number: 'SG35-006',
      brand: 'Sigma',
      model: '35mm f/1.4 DG HSM Art',
      category_name: 'Lenses',
      daily_rate: '450.00',
      line_subtotal: '2250.00',
      checkout_condition: 'Good condition',
      returned_at: '2026-05-18 14:00:00',
      return_condition: 'Good',
    },
  ],
  deposit: {
    deposit_id: 4,
    rental_id: 4,
    amount: '5000.00',
    status: 'Partial Refund',
    refund_amount: '4550.00',
    method: 'Cash',
    resolved_at: '2026-05-18 15:00:00',
    notes: 'Penalty of 450.00 deducted for 3 days late return',
  },
  penalty: {
    penalty_id: 1,
    rental_id: 4,
    days_overdue: 3,
    daily_penalty_rate: '150.00',
    penalty_amount: '450.00',
    status: 'Resolved',
    resolution_method: 'Deposit Deduction',
    assessed_at: '2026-05-18 14:30:00',
  },
};

function renderDetail(id = '4') {
  return render(
    <MemoryRouter initialEntries={[`/rentals/${id}`]}>
      <Routes>
        <Route path="/rentals/:id" element={<RentalDetail />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('RentalDetail page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders lines, deposit card, and penalty card for a returned-late rental', async () => {
    rentalsApi.getRental.mockResolvedValue(RETURNED_LATE_RENTAL);
    renderDetail();

    expect(await screen.findByText('Rental #4')).toBeInTheDocument();
    expect(screen.getByText('SG35-006')).toBeInTheDocument();
    expect(screen.getByText('Late penalty')).toBeInTheDocument();
    expect(screen.getByText('Resolved')).toBeInTheDocument();
    expect(screen.getByText('Deposit Deduction')).toBeInTheDocument();
  });

  it('omits the penalty card when penalty is null', async () => {
    rentalsApi.getRental.mockResolvedValue({ ...RETURNED_LATE_RENTAL, penalty: null });
    renderDetail();

    expect(await screen.findByText('Rental #4')).toBeInTheDocument();
    expect(screen.queryByText('Late penalty')).not.toBeInTheDocument();
  });

  it('shows a not-found state on a 404', async () => {
    rentalsApi.getRental.mockRejectedValue(new ApiError(404, 'Rental not found'));
    renderDetail('999999');

    expect(await screen.findByText('Rental not found')).toBeInTheDocument();
  });
});
