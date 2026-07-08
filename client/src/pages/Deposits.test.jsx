import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Deposits from './Deposits.jsx';
import * as depositsApi from '../api/deposits.js';
import { EnumsContext } from '../context/EnumsContext.jsx';
import { ToastProvider } from '../context/ToastContext.jsx';

vi.mock('../api/deposits.js', () => ({
  listDeposits: vi.fn(),
  getDeposit: vi.fn(),
  getDepositSuggestion: vi.fn(),
  resolveDeposit: vi.fn(),
}));

const ENUMS = {
  depositStatus: ['Held', 'Full Refund', 'Partial Refund', 'Forfeited'],
  depositMethod: ['Cash', 'GCash'],
};

const HELD_ROWS = [
  {
    deposit_id: 1,
    rental_id: 1,
    customer_name: 'Ana Reyes',
    rental_status: 'Active',
    amount: '15000.00',
    status: 'Held',
    refund_amount: null,
    method: 'Cash',
    resolved_at: null,
    created_at: '2026-07-05 09:00:00',
  },
  {
    deposit_id: 2,
    rental_id: 2,
    customer_name: 'Mark Villanueva',
    rental_status: 'Overdue',
    amount: '23000.00',
    status: 'Held',
    refund_amount: null,
    method: 'GCash',
    resolved_at: null,
    created_at: '2026-06-20 10:00:00',
  },
];

const DEPOSIT_2_DETAIL = {
  deposit_id: 2,
  rental_id: 2,
  customer_name: 'Mark Villanueva',
  rental_status: 'Overdue',
  amount: '23000.00',
  status: 'Held',
  refund_amount: null,
  method: 'GCash',
  resolved_at: null,
  notes: null,
  rental_date: '2026-06-20 10:00:00',
  expected_return_date: '2026-06-27',
  actual_return_date: null,
};

const SUGGESTION = {
  deposit_amount: '23000.00',
  penalty_due: '1500.00',
  damage_charges: '0.00',
  suggested_refund: '21500.00',
  uncovered: '0.00',
};

function renderPage() {
  return render(
    <MemoryRouter>
      <ToastProvider>
        <EnumsContext.Provider value={ENUMS}>
          <Deposits />
        </EnumsContext.Provider>
      </ToastProvider>
    </MemoryRouter>,
  );
}

describe('Deposits page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    depositsApi.listDeposits.mockResolvedValue(HELD_ROWS);
    depositsApi.getDeposit.mockResolvedValue(DEPOSIT_2_DETAIL);
    depositsApi.getDepositSuggestion.mockResolvedValue(SUGGESTION);
  });

  it('renders the mocked Held rows by default (status omitted from the request)', async () => {
    renderPage();
    expect(await screen.findByText('Ana Reyes')).toBeInTheDocument();
    expect(screen.getByText('Mark Villanueva')).toBeInTheDocument();
    expect(depositsApi.listDeposits).toHaveBeenCalledWith({ status: undefined });
  });

  it('filter change re-queries with the selected status', async () => {
    renderPage();
    await screen.findByText('Ana Reyes');

    const statusSelect = screen.getByLabelText('Status');
    await userEvent.selectOptions(statusSelect, 'Forfeited');

    expect(depositsApi.listDeposits).toHaveBeenLastCalledWith({ status: 'Forfeited' });
  });

  it('opening a Held row shows the resolve form with the mocked suggestion breakdown', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByText('Mark Villanueva'));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Resolve deposit' })).toBeInTheDocument();
    expect(within(dialog).getByText('Suggested refund')).toBeInTheDocument();
    expect(within(dialog).getByText('₱21,500.00')).toBeInTheDocument();
  });

  it('choosing Full Refund disables the refund input', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByText('Mark Villanueva'));

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: 'Full Refund' }));

    expect(within(dialog).getByLabelText('Refund amount')).toBeDisabled();
  });

  it('choosing Partial Refund enables the refund input, prefilled with the suggestion', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByText('Mark Villanueva'));

    const dialog = await screen.findByRole('dialog');
    const refundInput = within(dialog).getByLabelText('Refund amount');
    // Default radio selection is Full Refund per the component; switch to Partial.
    await user.click(within(dialog).getByRole('radio', { name: 'Partial Refund' }));

    expect(refundInput).toBeEnabled();
    expect(refundInput).toHaveValue(21500);
  });

  it('submit calls the resolve API with the chosen status', async () => {
    const user = userEvent.setup();
    depositsApi.resolveDeposit.mockResolvedValue({ ...DEPOSIT_2_DETAIL, status: 'Forfeited', refund_amount: '0.00' });
    renderPage();
    await user.click(await screen.findByText('Mark Villanueva'));

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: 'Forfeited' }));
    await user.click(within(dialog).getByRole('button', { name: 'Resolve deposit' }));

    await waitFor(() => expect(depositsApi.resolveDeposit).toHaveBeenCalledWith(2, { status: 'Forfeited' }));
  });
});
