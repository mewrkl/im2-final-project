import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import RentalDetail from './RentalDetail.jsx';
import * as rentalsApi from '../api/rentals.js';
import * as damageApi from '../api/damage.js';
import { ApiError } from '../api/client.js';
import { EnumsContext } from '../context/EnumsContext.jsx';
import { ToastProvider } from '../context/ToastContext.jsx';

vi.mock('../api/rentals.js', () => ({
  listRentals: vi.fn(),
  listOverdueRentals: vi.fn(),
  getRental: vi.fn(),
  returnRental: vi.fn(),
}));

// F10 — DepositResolveModal / PenaltyResolveModal fetch their own data by
// id; mocked here so mounting RentalDetail never triggers a real network
// call, even though the modals stay closed (Modal renders null) for every
// test below that doesn't explicitly open one.
vi.mock('../api/deposits.js', () => ({
  getDeposit: vi.fn(),
  getDepositSuggestion: vi.fn(),
  resolveDeposit: vi.fn(),
  settleBalance: vi.fn(),
}));
vi.mock('../api/penalties.js', () => ({
  getPenalty: vi.fn(),
  resolvePenalty: vi.fn(),
}));

// Damage — RentalDetail queries listDamage per Damaged/Lost line; mocked so
// tests that never touch such a line (the fixtures above are all Good) see
// zero calls, and the one Damaged-line test below controls the response.
vi.mock('../api/damage.js', () => ({
  listDamage: vi.fn(),
  getDamage: vi.fn(),
  createDamage: vi.fn(),
}));

const MOCK_ENUMS = {
  returnCondition: ['Good', 'Damaged', 'Lost'],
  depositStatus: ['Held', 'Full Refund', 'Partial Refund', 'Forfeited'],
  depositMethod: ['Cash', 'GCash'],
  penaltyStatus: ['Pending', 'Resolved', 'Waived'],
  penaltyResolutionMethod: ['Deposit Deduction', 'Separate Payment'],
  damageSeverity: ['Minor', 'Moderate', 'Severe', 'Total Loss'],
};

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
      <ToastProvider>
        <EnumsContext.Provider value={MOCK_ENUMS}>
          <Routes>
            <Route path="/rentals/:id" element={<RentalDetail />} />
          </Routes>
        </EnumsContext.Provider>
      </ToastProvider>
    </MemoryRouter>,
  );
}

// An Active rental with two open lines — used for the return-dialog tests.
const ACTIVE_RENTAL = {
  rental_id: 1,
  customer_id: 1,
  staff_id: 2,
  rental_date: '2026-07-05 09:00:00',
  expected_return_date: '2026-07-10',
  actual_return_date: null,
  status: 'Active',
  total_amount: '6000.00',
  notes: null,
  customer_first_name: 'Ana',
  customer_last_name: 'Reyes',
  customer_phone: '09171234501',
  customer_gov_id_type: "Driver's License",
  customer_gov_id_last4: '4821',
  customer_is_active: 1,
  staff_name: 'Maria Santos',
  items: [
    {
      rental_item_id: 1,
      inventory_id: 1,
      serial_number: 'CN-R6M2-001',
      brand: 'Canon',
      model: 'EOS R6 Mark II',
      category_name: 'Camera Bodies',
      daily_rate: '1200.00',
      line_subtotal: '6000.00',
      checkout_condition: 'Excellent - no visible wear',
      returned_at: null,
      return_condition: null,
    },
    {
      rental_item_id: 2,
      inventory_id: 2,
      serial_number: 'SY-A7M4-002',
      brand: 'Sony',
      model: 'Alpha A7 IV',
      category_name: 'Camera Bodies',
      daily_rate: '1100.00',
      line_subtotal: '5500.00',
      checkout_condition: 'Good condition',
      returned_at: null,
      return_condition: null,
    },
  ],
  deposit: { deposit_id: 1, rental_id: 1, amount: '15000.00', status: 'Held', refund_amount: null, method: 'Cash', resolved_at: null, notes: null },
  penalty: null,
};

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

describe('RentalDetail — return dialog (F9)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows "Process return" for an Active rental, absent for a Returned one', async () => {
    rentalsApi.getRental.mockResolvedValue(ACTIVE_RENTAL);
    renderDetail('1');

    expect(await screen.findByText('Rental #1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Process return' })).toBeInTheDocument();
  });

  it('is absent for a Returned rental', async () => {
    rentalsApi.getRental.mockResolvedValue(RETURNED_LATE_RENTAL);
    renderDetail('4');

    expect(await screen.findByText('Rental #4')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Process return' })).not.toBeInTheDocument();
  });

  it('dialog lists every line with a condition Select defaulting to Good; Lost shows the retire warning', async () => {
    const user = userEvent.setup();
    rentalsApi.getRental.mockResolvedValue(ACTIVE_RENTAL);
    renderDetail('1');

    await user.click(await screen.findByRole('button', { name: 'Process return' }));

    const dialog = screen.getByRole('dialog');
    const selects = within(dialog).getAllByRole('combobox');
    expect(selects).toHaveLength(2);
    expect(selects[0]).toHaveValue('Good');
    expect(selects[1]).toHaveValue('Good');

    expect(within(dialog).queryByText('Unit will be retired.')).not.toBeInTheDocument();

    await user.selectOptions(selects[0], 'Lost');
    expect(within(dialog).getByText('Unit will be retired.')).toBeInTheDocument();
  });

  it('submits the exact request payload; success closes the dialog, refetches, and surfaces the penalty', async () => {
    const user = userEvent.setup();
    rentalsApi.getRental.mockResolvedValueOnce(ACTIVE_RENTAL).mockResolvedValueOnce({
      ...ACTIVE_RENTAL,
      status: 'Returned',
      actual_return_date: '2026-07-13 10:00:00',
      penalty: { penalty_id: 9, rental_id: 1, days_overdue: 3, daily_penalty_rate: '150.00', penalty_amount: '450.00', status: 'Pending', resolution_method: null },
      items: ACTIVE_RENTAL.items.map((item) => ({ ...item, returned_at: '2026-07-13 10:00:00', return_condition: 'Good' })),
    });
    rentalsApi.returnRental.mockResolvedValue({
      rental_id: 1,
      status: 'Returned',
      actual_return_date: '2026-07-13 10:00:00',
      penalty: { penalty_id: 9, rental_id: 1, days_overdue: 3, daily_penalty_rate: '150.00', penalty_amount: '450.00', status: 'Pending', resolution_method: null },
    });

    renderDetail('1');
    await user.click(await screen.findByRole('button', { name: 'Process return' }));

    const dialog = screen.getByRole('dialog');
    const selects = within(dialog).getAllByRole('combobox');
    await user.selectOptions(selects[1], 'Damaged');

    await user.click(within(dialog).getByRole('button', { name: 'Confirm return' }));

    await waitFor(() =>
      expect(rentalsApi.returnRental).toHaveBeenCalledWith(1, {
        items: [
          { rental_item_id: 1, return_condition: 'Good' },
          { rental_item_id: 2, return_condition: 'Damaged' },
        ],
      }),
    );

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await screen.findByText(/3 days overdue/)).toBeInTheDocument();
    expect(rentalsApi.getRental).toHaveBeenCalledTimes(2); // initial load + post-return refetch
  });

  it('a 409 from the server renders inline in the dialog; submit is disabled while in flight', async () => {
    const user = userEvent.setup();
    rentalsApi.getRental.mockResolvedValue(ACTIVE_RENTAL);
    let resolveReturn;
    rentalsApi.returnRental.mockReturnValue(
      new Promise((resolve, reject) => {
        resolveReturn = () => reject(new ApiError(409, 'Rental is not currently out (already returned, or never checked out)'));
      }),
    );

    renderDetail('1');
    await user.click(await screen.findByRole('button', { name: 'Process return' }));

    const dialog = screen.getByRole('dialog');
    const submitButton = within(dialog).getByRole('button', { name: 'Confirm return' });
    await user.click(submitButton);

    expect(submitButton).toBeDisabled();
    resolveReturn();

    expect(await within(dialog).findByText('Rental is not currently out (already returned, or never checked out)')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument(); // stays open so staff can see the error
  });
});

// A Returned rental with a still-Held deposit and a still-Pending penalty —
// the one shape where both F10 resolve buttons should appear.
const RETURNED_WITH_OPEN_RESOLUTIONS = {
  ...RETURNED_LATE_RENTAL,
  status: 'Returned',
  deposit: { ...RETURNED_LATE_RENTAL.deposit, status: 'Held', refund_amount: null, resolved_at: null },
  penalty: { ...RETURNED_LATE_RENTAL.penalty, status: 'Pending', resolution_method: null },
};

describe('RentalDetail — F10 deposit/penalty resolve buttons', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders both Resolve buttons for a Returned rental with a Held deposit and a Pending penalty', async () => {
    rentalsApi.getRental.mockResolvedValue(RETURNED_WITH_OPEN_RESOLUTIONS);
    renderDetail('4');

    expect(await screen.findByText('Rental #4')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Resolve deposit' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Resolve penalty' })).toBeInTheDocument();
  });

  it('omits the Resolve deposit button for an Active rental, even with a Held deposit', async () => {
    rentalsApi.getRental.mockResolvedValue(ACTIVE_RENTAL);
    renderDetail('1');

    expect(await screen.findByText('Rental #1')).toBeInTheDocument();
    expect(ACTIVE_RENTAL.deposit.status).toBe('Held');
    expect(screen.queryByRole('button', { name: 'Resolve deposit' })).not.toBeInTheDocument();
  });

  it('omits both Resolve buttons once the deposit and penalty are already resolved', async () => {
    rentalsApi.getRental.mockResolvedValue(RETURNED_LATE_RENTAL);
    renderDetail('4');

    expect(await screen.findByText('Rental #4')).toBeInTheDocument();
    expect(RETURNED_LATE_RENTAL.deposit.status).toBe('Partial Refund');
    expect(RETURNED_LATE_RENTAL.penalty.status).toBe('Resolved');
    expect(screen.queryByRole('button', { name: 'Resolve deposit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resolve penalty' })).not.toBeInTheDocument();
  });
});

// A Returned rental whose one line came back Damaged — the shape RentalDetail
// queries listDamage for.
const RETURNED_DAMAGED_RENTAL = {
  ...RETURNED_LATE_RENTAL,
  items: [{ ...RETURNED_LATE_RENTAL.items[0], return_condition: 'Damaged' }],
};

describe('RentalDetail — damage assessment affordance', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('a returned-Damaged line with no assessment shows Record damage', async () => {
    rentalsApi.getRental.mockResolvedValue(RETURNED_DAMAGED_RENTAL);
    damageApi.listDamage.mockResolvedValue([]);
    renderDetail('4');

    expect(await screen.findByText('Rental #4')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Record damage' })).toBeInTheDocument();
    expect(damageApi.listDamage).toHaveBeenCalledWith({ rentalItem: 5 });
  });

  it('a returned-Damaged line with an existing assessment shows the summary affordance instead', async () => {
    rentalsApi.getRental.mockResolvedValue(RETURNED_DAMAGED_RENTAL);
    damageApi.listDamage.mockResolvedValue([
      { assessment_id: 1, severity: 'Moderate', charge_to_customer: '500.00' },
    ]);
    renderDetail('4');

    expect(await screen.findByText('Rental #4')).toBeInTheDocument();
    expect(await screen.findByText('Moderate')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record damage' })).not.toBeInTheDocument();
  });
});
