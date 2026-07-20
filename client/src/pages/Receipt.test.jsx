import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Receipt from './Receipt.jsx';
import * as rentalsApi from '../api/rentals.js';
import * as damageApi from '../api/damage.js';
import * as settingsApi from '../api/settings.js';
import { ApiError } from '../api/client.js';

vi.mock('../api/rentals.js', () => ({
  getRental: vi.fn(),
}));
vi.mock('../api/damage.js', () => ({
  listDamage: vi.fn(),
}));
vi.mock('../api/settings.js', () => ({
  getSettings: vi.fn(),
}));

const SETTINGS = {
  shop_name: 'Lente Rentals',
  shop_address: '123 Rizal St, Manila',
  shop_phone: '0917-000-0000',
  daily_penalty_rate: '150.00',
};

const CHECKOUT_RENTAL = {
  rental_id: 1,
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
      checkout_condition: 'Excellent',
      returned_at: null,
      return_condition: null,
    },
  ],
  deposit: { deposit_id: 1, rental_id: 1, amount: '15000.00', status: 'Held', refund_amount: null, collection_method: 'Cash', refund_method: null, resolved_at: null, notes: null },
  penalty: null,
};

const SETTLED_RENTAL = {
  rental_id: 4,
  rental_date: '2026-05-10 09:00:00',
  expected_return_date: '2026-05-15',
  actual_return_date: '2026-05-18 14:00:00',
  status: 'Returned',
  // Resolved deposit, no shortfall — the receipt Status shows 'Completed'.
  settlement_state: 'completed',
  total_amount: '2250.00',
  notes: null,
  customer_first_name: 'Paolo',
  customer_last_name: 'Garcia',
  customer_phone: '09204567804',
  customer_gov_id_type: 'Postal ID',
  customer_gov_id_last4: '7734',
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
      checkout_condition: 'Good',
      returned_at: '2026-05-18 14:00:00',
      return_condition: 'Damaged',
    },
  ],
  deposit: {
    deposit_id: 4,
    rental_id: 4,
    amount: '5000.00',
    status: 'Partial Refund',
    refund_amount: '3700.00',
    method: 'Cash',
    resolved_at: '2026-05-18 15:00:00',
    notes: 'Penalty + damage deducted',
  },
  penalty: {
    penalty_id: 1,
    rental_id: 4,
    days_overdue: 3,
    daily_penalty_rate: '150.00',
    penalty_amount: '450.00',
    status: 'Resolved',
    resolution_method: 'Deposit Deduction',
  },
};

const DAMAGE_ROWS = [
  { assessment_id: 9, rental_item_id: 5, severity: 'Moderate', description: 'Scratched barrel', repair_cost: '600.00', charge_to_customer: '850.00' },
];

function renderReceipt(id = '1', query = '') {
  return render(
    <MemoryRouter initialEntries={[`/rentals/${id}/receipt${query}`]}>
      <Routes>
        <Route path="/rentals/:id/receipt" element={<Receipt />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('Receipt page — checkout stage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders shop header, lines, total, and deposit, with no settlement section', async () => {
    rentalsApi.getRental.mockResolvedValue(CHECKOUT_RENTAL);
    settingsApi.getSettings.mockResolvedValue(SETTINGS);
    renderReceipt();

    expect(await screen.findByText('Lente Rentals')).toBeInTheDocument();
    expect(screen.getByText('123 Rizal St, Manila')).toBeInTheDocument();
    expect(screen.getByText('CN-R6M2-001')).toBeInTheDocument();
    expect(screen.getAllByText(/₱6,000.00/)[0]).toBeInTheDocument();
    expect(screen.getAllByText(/₱15,000.00/)[0]).toBeInTheDocument();
    // "Subtotal" also labels the line-items table column — the footer's own
    // "Subtotal" row is what the checkout-stage story below verifies.
    expect(screen.getAllByText('Subtotal').length).toBeGreaterThan(0);
    expect(screen.queryByText('Settlement')).not.toBeInTheDocument();
    expect(damageApi.listDamage).not.toHaveBeenCalled();
  });

  it('shows the total collected at checkout as subtotal + deposit, not just the subtotal', async () => {
    rentalsApi.getRental.mockResolvedValue(CHECKOUT_RENTAL);
    settingsApi.getSettings.mockResolvedValue(SETTINGS);
    renderReceipt();

    expect(await screen.findByText('Lente Rentals')).toBeInTheDocument();
    expect(screen.getByText('Total collected at checkout')).toBeInTheDocument();
    // 6,000.00 subtotal + 15,000.00 deposit = 21,000.00 — the bug this
    // regression guards was labeling the subtotal-only figure "Total" next
    // to an unsummed deposit.
    expect(screen.getByText(/₱21,000.00/)).toBeInTheDocument();
  });
});

describe('Receipt page — settled stage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the settlement section with penalty math, damage charge, and refund', async () => {
    rentalsApi.getRental.mockResolvedValue(SETTLED_RENTAL);
    settingsApi.getSettings.mockResolvedValue(SETTINGS);
    damageApi.listDamage.mockResolvedValue(DAMAGE_ROWS);
    renderReceipt('4');

    expect(await screen.findByText('Settlement')).toBeInTheDocument();
    // The Status field shows the derived settlement word, not 'Returned'.
    expect(screen.getByText('Completed')).toBeInTheDocument();
    expect(damageApi.listDamage).toHaveBeenCalledWith({ rentalItem: 5 });
    expect(screen.getByText(/3 day\(s\) overdue/)).toBeInTheDocument();
    expect(screen.getByText('Scratched barrel')).toBeInTheDocument();
    expect(
      screen.getByText(
        (_, node) => node?.textContent === '₱5,000.00 − ₱450.00 (penalty) − ₱850.00 (damage) = ₱3,700.00',
        { selector: 'p' },
      ),
    ).toBeInTheDocument();
  });
});

describe('Receipt page — error state', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows an explicit error banner when the rental fetch rejects', async () => {
    rentalsApi.getRental.mockRejectedValue(new ApiError(500, 'Something broke'));
    settingsApi.getSettings.mockResolvedValue(SETTINGS);
    renderReceipt();

    expect(await screen.findByRole('alert')).toHaveTextContent('Something broke');
  });

  it('shows a not-found state on a 404', async () => {
    rentalsApi.getRental.mockRejectedValue(new ApiError(404, 'Rental not found'));
    settingsApi.getSettings.mockResolvedValue(SETTINGS);
    renderReceipt('999999');

    expect(await screen.findByText('Rental not found')).toBeInTheDocument();
  });
});

describe('Receipt page — auto-print', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.print = vi.fn();
  });

  it('calls window.print once after load when ?print=1, and never on error', async () => {
    rentalsApi.getRental.mockResolvedValue(CHECKOUT_RENTAL);
    settingsApi.getSettings.mockResolvedValue(SETTINGS);
    renderReceipt('1', '?print=1');

    expect(await screen.findByText('Lente Rentals')).toBeInTheDocument();
    // The auto-print effect runs after the commit that renders the shop name,
    // so findByText resolving does not mean it has fired yet — assert through
    // waitFor rather than racing it.
    await waitFor(() => expect(window.print).toHaveBeenCalledTimes(1));
  });

  it('does not auto-print without the query param', async () => {
    rentalsApi.getRental.mockResolvedValue(CHECKOUT_RENTAL);
    settingsApi.getSettings.mockResolvedValue(SETTINGS);
    renderReceipt('1');

    expect(await screen.findByText('Lente Rentals')).toBeInTheDocument();
    expect(window.print).not.toHaveBeenCalled();
  });

  it('does not auto-print on an error state even with ?print=1', async () => {
    rentalsApi.getRental.mockRejectedValue(new ApiError(500, 'Something broke'));
    settingsApi.getSettings.mockResolvedValue(SETTINGS);
    renderReceipt('1', '?print=1');

    expect(await screen.findByRole('alert')).toHaveTextContent('Something broke');
    expect(window.print).not.toHaveBeenCalled();
  });
});
