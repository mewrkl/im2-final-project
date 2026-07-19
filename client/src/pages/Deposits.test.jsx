import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Deposits from './Deposits.jsx';
import * as depositsApi from '../api/deposits.js';
import { EnumsContext } from '../context/EnumsContext.jsx';
import { ToastProvider } from '../context/ToastContext.jsx';

// Mirrors Rentals.test.jsx's URL round-trip helper — renders the router's
// current path+search so filter-writes-back-to-URL assertions can read it
// without reaching into history internals.
function LocationDisplay() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname + location.search}</div>;
}

vi.mock('../api/deposits.js', () => ({
  listDeposits: vi.fn(),
  getDeposit: vi.fn(),
  getDepositSuggestion: vi.fn(),
  resolveDeposit: vi.fn(),
  settleBalance: vi.fn(),
}));

const ENUMS = {
  depositStatus: ['Held', 'Full Refund', 'Partial Refund', 'Forfeited'],
  depositMethod: ['Cash', 'GCash'],
};

const HELD_ROW = {
  deposit_id: 1,
  rental_id: 1,
  customer_name: 'Ana Reyes',
  rental_status: 'Active',
  amount: '15000.00',
  status: 'Held',
  refund_amount: null,
  collection_method: 'Cash',
  resolved_at: null,
  created_at: '2026-07-05 09:00:00',
};

const FORFEITED_ROW = {
  deposit_id: 2,
  rental_id: 2,
  customer_name: 'Mark Villanueva',
  rental_status: 'Overdue',
  amount: '23000.00',
  status: 'Forfeited',
  refund_amount: '0.00',
  collection_method: 'GCash',
  refund_method: 'GCash',
  resolved_at: '2026-07-01 10:00:00',
  created_at: '2026-06-20 10:00:00',
};

const DEPOSIT_2_DETAIL = {
  deposit_id: 2,
  rental_id: 2,
  customer_name: 'Mark Villanueva',
  // Returned, not Overdue — a Held deposit can only be resolved once its
  // rental is closed out (deposits.service.js's RESOLVABLE_RENTAL_STATUSES).
  rental_status: 'Returned',
  amount: '23000.00',
  status: 'Held',
  refund_amount: null,
  collection_method: 'GCash',
  resolved_at: null,
  notes: null,
  rental_date: '2026-06-20 10:00:00',
  expected_return_date: '2026-06-27',
  actual_return_date: null,
};

// Zero charges here so this page-level suite's default (Full Refund) stays
// selectable — the charges>0 blocking rule and the resulting Partial Refund
// default are covered in DepositResolveModal.test.jsx.
const SUGGESTION = {
  deposit_amount: '23000.00',
  penalty_due: '0.00',
  damage_charges: '0.00',
  suggested_refund: '23000.00',
  uncovered: '0.00',
};

// The real server filters by `status`; the page issues one listDeposits()
// call per grouped section in the All view (Held full, terminal previews).
// This fixture filters by status so each section renders only its own rows.
function mockListDeposits() {
  depositsApi.listDeposits.mockImplementation(({ status, uncovered, page = 1, pageSize = 20 } = {}) => {
    let rows = [HELD_ROW, FORFEITED_ROW];
    if (status) rows = rows.filter((r) => r.status === status);
    if (uncovered) rows = rows.filter((r) => r.uncovered_status === uncovered);
    return Promise.resolve({ rows, total: rows.length, page, pageSize });
  });
}

function renderPage(initialEntries = ['/deposits'], { withLocation = false } = {}) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <ToastProvider>
        <EnumsContext.Provider value={ENUMS}>
          <Deposits />
          {withLocation && <LocationDisplay />}
        </EnumsContext.Provider>
      </ToastProvider>
    </MemoryRouter>,
  );
}

describe('Deposits page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListDeposits();
    depositsApi.getDeposit.mockResolvedValue(DEPOSIT_2_DETAIL);
    depositsApi.getDepositSuggestion.mockResolvedValue(SUGGESTION);
  });

  it('All view shows the Held section in full and Forfeited as a preview', async () => {
    renderPage();
    expect(await screen.findByText('Ana Reyes')).toBeInTheDocument();
    expect(await screen.findByText('Mark Villanueva')).toBeInTheDocument();

    expect(screen.getByRole('heading', { name: 'Held' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Forfeited' })).toBeInTheDocument();
    expect(depositsApi.listDeposits).toHaveBeenCalledWith(expect.objectContaining({ status: 'Held' }));
    expect(depositsApi.listDeposits).toHaveBeenCalledWith(expect.objectContaining({ status: 'Forfeited' }));
  });

  it('clicking "View all" on Forfeited switches to a single paginated Forfeited table', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Mark Villanueva');

    depositsApi.listDeposits.mockClear();
    await user.click(screen.getByRole('button', { name: 'View all →' }));

    expect(await screen.findByText('Mark Villanueva')).toBeInTheDocument();
    expect(screen.queryByText('Ana Reyes')).not.toBeInTheDocument();
    expect(depositsApi.listDeposits).toHaveBeenCalledWith(expect.objectContaining({ status: 'Forfeited' }));
  });

  it('opening a Held row shows the resolve form with the mocked suggestion breakdown', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByText('Ana Reyes'));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Resolve deposit' })).toBeInTheDocument();
    const suggestedRow = within(dialog).getByText('Suggested refund').closest('div');
    expect(within(suggestedRow).getByText('₱23,000.00')).toBeInTheDocument();
  });

  it('choosing Full Refund disables the refund input', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByText('Ana Reyes'));

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: 'Full Refund' }));

    expect(within(dialog).getByLabelText('Refund amount')).toBeDisabled();
  });

  it('choosing Partial Refund enables the refund input, prefilled with the suggestion', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByText('Ana Reyes'));

    const dialog = await screen.findByRole('dialog');
    const refundInput = within(dialog).getByLabelText('Refund amount');
    // Default radio selection is Full Refund per the component; switch to Partial.
    await user.click(within(dialog).getByRole('radio', { name: 'Partial Refund' }));

    expect(refundInput).toBeEnabled();
    expect(refundInput).toHaveValue(23000);
  });

  it('submit calls the resolve API with the chosen status', async () => {
    const user = userEvent.setup();
    depositsApi.resolveDeposit.mockResolvedValue({ ...DEPOSIT_2_DETAIL, status: 'Full Refund', refund_amount: '23000.00' });
    renderPage();
    await user.click(await screen.findByText('Ana Reyes'));

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: 'Full Refund' }));
    await user.click(within(dialog).getByRole('button', { name: 'Resolve deposit' }));

    await waitFor(() => expect(depositsApi.resolveDeposit).toHaveBeenCalledWith(1, { status: 'Full Refund' }));
  });

  it('choosing Forfeited requires a confirm step before the resolve API is called', async () => {
    const user = userEvent.setup();
    depositsApi.resolveDeposit.mockResolvedValue({ ...DEPOSIT_2_DETAIL, status: 'Forfeited', refund_amount: '0.00' });
    renderPage();
    await user.click(await screen.findByText('Ana Reyes'));

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: 'Forfeited' }));
    await user.click(within(dialog).getByRole('button', { name: 'Resolve deposit' }));

    // Clicking Resolve deposit swaps in a confirm pane instead of submitting.
    expect(depositsApi.resolveDeposit).not.toHaveBeenCalled();
    expect(within(dialog).getByText(/kept by the shop/)).toBeInTheDocument();

    // Back returns to the form with the Forfeited choice intact.
    await user.click(within(dialog).getByRole('button', { name: 'Back' }));
    expect(within(dialog).getByRole('radio', { name: 'Forfeited' })).toBeChecked();
    expect(depositsApi.resolveDeposit).not.toHaveBeenCalled();

    // Re-confirm and actually submit this time.
    await user.click(within(dialog).getByRole('button', { name: 'Resolve deposit' }));
    await user.click(within(dialog).getByRole('button', { name: 'Confirm forfeiture' }));

    await waitFor(() => expect(depositsApi.resolveDeposit).toHaveBeenCalledWith(1, { status: 'Forfeited' }));
  });
});

// A resolved deposit still carrying an Outstanding balance — the row the
// "Balance owed" filter and the dashboard's deep-link both exist to surface.
const OUTSTANDING_BALANCE_ROW = {
  deposit_id: 3,
  rental_id: 3,
  customer_name: 'Rico Alonzo',
  rental_status: 'Returned',
  amount: '5000.00',
  status: 'Forfeited',
  refund_amount: '0.00',
  collection_method: 'Cash',
  refund_method: null,
  resolved_at: '2026-07-10 10:00:00',
  uncovered_amount: '3200.00',
  uncovered_status: 'Outstanding',
};

function mockListDepositsWithBalance() {
  depositsApi.listDeposits.mockImplementation(({ status, uncovered, page = 1, pageSize = 20 } = {}) => {
    let rows = [HELD_ROW, FORFEITED_ROW, OUTSTANDING_BALANCE_ROW];
    if (status) rows = rows.filter((r) => r.status === status);
    if (uncovered) rows = rows.filter((r) => r.uncovered_status === uncovered);
    return Promise.resolve({ rows, total: rows.length, page, pageSize });
  });
}

describe('Deposits page — Balance owed (uncovered) filter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListDepositsWithBalance();
    depositsApi.getDeposit.mockResolvedValue(DEPOSIT_2_DETAIL);
    depositsApi.getDepositSuggestion.mockResolvedValue(SUGGESTION);
  });

  it('clicking the Outstanding balance pill drops to the paginated view, writes ?uncovered= to the URL, and drills through to a row', async () => {
    const user = userEvent.setup();
    renderPage(['/deposits'], { withLocation: true });
    await screen.findByText('Ana Reyes'); // All view (Held section) loaded first

    await user.click(screen.getByRole('button', { name: 'Outstanding' }));

    expect(await screen.findByText('Rico Alonzo')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/deposits?uncovered=Outstanding');
    expect(depositsApi.listDeposits).toHaveBeenCalledWith(
      expect.objectContaining({ status: '', uncovered: 'Outstanding' }),
    );
  });

  it('a deep-link URL with ?uncovered=Outstanding pre-selects the pill, leaves the status pill on All, and returns rows (the drill-through this feature is meant to guarantee)', async () => {
    renderPage(['/deposits?uncovered=Outstanding']);

    expect(await screen.findByText('Rico Alonzo')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Outstanding' })).toHaveAttribute('aria-pressed', 'true');
    // The status pill must read "All", not "Held" — an explicit uncovered=
    // with no status= must not be misrepresented as also defaulting to Held.
    const statusPills = screen.getAllByRole('button', { name: 'All' });
    const statusAllPill = statusPills[0];
    expect(statusAllPill).toHaveAttribute('aria-pressed', 'true');
  });

  it('clearing the balance filter (back to All) returns to the grouped Held/terminal sections view', async () => {
    const user = userEvent.setup();
    renderPage(['/deposits?uncovered=Outstanding'], { withLocation: true });
    await screen.findByText('Rico Alonzo');

    const balanceAllButtons = screen.getAllByRole('button', { name: 'All' });
    // Two "All" pills exist (status row + balance row); click the second.
    await user.click(balanceAllButtons[1]);

    expect(await screen.findByRole('heading', { name: 'Held' })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/deposits');
    expect(screen.getByTestId('location')).not.toHaveTextContent('uncovered');
  });
});
