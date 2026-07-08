import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Penalties from './Penalties.jsx';
import * as penaltiesApi from '../api/penalties.js';
import { EnumsContext } from '../context/EnumsContext.jsx';
import { ToastProvider } from '../context/ToastContext.jsx';

vi.mock('../api/penalties.js', () => ({
  listPenalties: vi.fn(),
  getPenalty: vi.fn(),
  resolvePenalty: vi.fn(),
}));

const ENUMS = {
  penaltyStatus: ['Pending', 'Resolved', 'Waived'],
  penaltyResolutionMethod: ['Deposit Deduction', 'Separate Payment'],
};

const PENDING_ROWS = [
  {
    penalty_id: 9,
    rental_id: 5,
    customer_name: 'Paolo Garcia',
    days_overdue: 2,
    daily_penalty_rate: '150.00',
    penalty_amount: '300.00',
    status: 'Pending',
    resolution_method: null,
    assessed_at: '2026-07-01 09:00:00',
  },
];

const PENALTY_9_DETAIL = {
  penalty_id: 9,
  rental_id: 5,
  customer_name: 'Paolo Garcia',
  days_overdue: 2,
  daily_penalty_rate: '150.00',
  penalty_amount: '300.00',
  status: 'Pending',
  resolution_method: null,
  assessed_at: '2026-07-01 09:00:00',
  rental_date: '2026-06-10 09:00:00',
  expected_return_date: '2026-06-13',
  actual_return_date: '2026-06-13 16:00:00',
};

function renderPage() {
  return render(
    <MemoryRouter>
      <ToastProvider>
        <EnumsContext.Provider value={ENUMS}>
          <Penalties />
        </EnumsContext.Provider>
      </ToastProvider>
    </MemoryRouter>,
  );
}

describe('Penalties page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    penaltiesApi.listPenalties.mockResolvedValue(PENDING_ROWS);
    penaltiesApi.getPenalty.mockResolvedValue(PENALTY_9_DETAIL);
  });

  it('renders the mocked Pending list by default (status omitted from the request)', async () => {
    renderPage();
    expect(await screen.findByText('Paolo Garcia')).toBeInTheDocument();
    expect(penaltiesApi.listPenalties).toHaveBeenCalledWith({ status: undefined });
  });

  it('Waive path sends no resolution_method', async () => {
    const user = userEvent.setup();
    penaltiesApi.resolvePenalty.mockResolvedValue({ ...PENALTY_9_DETAIL, status: 'Waived' });
    renderPage();
    await user.click(await screen.findByText('Paolo Garcia'));

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Waive' }));
    await user.click(within(dialog).getByRole('button', { name: 'Waive penalty' }));

    await waitFor(() => expect(penaltiesApi.resolvePenalty).toHaveBeenCalledWith(9, { status: 'Waived' }));
  });

  it('Resolve path requires picking a resolution method', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByText('Paolo Garcia'));

    const dialog = await screen.findByRole('dialog');
    // Resolve is the default action; the method select starts empty and is required.
    const methodSelect = within(dialog).getByLabelText(/Resolution method/);
    expect(methodSelect).toHaveValue('');
    expect(methodSelect).toBeRequired();

    await user.selectOptions(methodSelect, 'Deposit Deduction');
    await user.click(within(dialog).getByRole('button', { name: 'Resolve penalty' }));

    await waitFor(() =>
      expect(penaltiesApi.resolvePenalty).toHaveBeenCalledWith(9, {
        status: 'Resolved',
        resolution_method: 'Deposit Deduction',
      }),
    );
  });
});
