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

const PENDING_ROW = {
  penalty_id: 9,
  rental_id: 5,
  customer_name: 'Paolo Garcia',
  days_overdue: 2,
  daily_penalty_rate: '150.00',
  penalty_amount: '300.00',
  status: 'Pending',
  resolution_method: null,
  assessed_at: '2026-07-01 09:00:00',
};

const WAIVED_ROW = {
  penalty_id: 10,
  rental_id: 6,
  customer_name: 'Nina Cruz',
  days_overdue: 1,
  daily_penalty_rate: '150.00',
  penalty_amount: '150.00',
  status: 'Waived',
  resolution_method: null,
  assessed_at: '2026-06-15 09:00:00',
};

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

// The real server filters by `status`; the page issues one listPenalties()
// call per grouped section in the All view (Pending full, terminal
// previews). This fixture filters by status so each section renders only
// its own rows.
function mockListPenalties() {
  penaltiesApi.listPenalties.mockImplementation(({ status, page = 1, pageSize = 20 } = {}) => {
    const all = [PENDING_ROW, WAIVED_ROW];
    const rows = status ? all.filter((r) => r.status === status) : all;
    return Promise.resolve({ rows, total: rows.length, page, pageSize });
  });
}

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
    mockListPenalties();
    penaltiesApi.getPenalty.mockResolvedValue(PENALTY_9_DETAIL);
  });

  it('All view shows the Pending section in full and Waived as a preview', async () => {
    renderPage();
    expect(await screen.findByText('Paolo Garcia')).toBeInTheDocument();
    expect(await screen.findByText('Nina Cruz')).toBeInTheDocument();

    expect(screen.getByRole('heading', { name: 'Pending' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Waived' })).toBeInTheDocument();
    expect(penaltiesApi.listPenalties).toHaveBeenCalledWith(expect.objectContaining({ status: 'Pending' }));
    expect(penaltiesApi.listPenalties).toHaveBeenCalledWith(expect.objectContaining({ status: 'Waived' }));
  });

  it('clicking "View all" on Waived switches to a single paginated Waived table', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Nina Cruz');

    penaltiesApi.listPenalties.mockClear();
    await user.click(screen.getByRole('button', { name: 'View all →' }));

    expect(await screen.findByText('Nina Cruz')).toBeInTheDocument();
    expect(screen.queryByText('Paolo Garcia')).not.toBeInTheDocument();
    expect(penaltiesApi.listPenalties).toHaveBeenCalledWith(expect.objectContaining({ status: 'Waived' }));
  });

  it('Waive path requires a confirm step and then sends no resolution_method', async () => {
    const user = userEvent.setup();
    penaltiesApi.resolvePenalty.mockResolvedValue({ ...PENALTY_9_DETAIL, status: 'Waived' });
    renderPage();
    await user.click(await screen.findByText('Paolo Garcia'));

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Waive' }));
    await user.click(within(dialog).getByRole('button', { name: 'Waive penalty' }));

    // Clicking Waive penalty swaps in a confirm pane instead of submitting.
    expect(penaltiesApi.resolvePenalty).not.toHaveBeenCalled();
    expect(within(dialog).getByText(/written off/)).toBeInTheDocument();

    // Back returns to the form without submitting.
    await user.click(within(dialog).getByRole('button', { name: 'Back' }));
    expect(penaltiesApi.resolvePenalty).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Waive penalty' }));
    await user.click(within(dialog).getByRole('button', { name: 'Confirm waiver' }));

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
