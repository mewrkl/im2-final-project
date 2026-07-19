import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Deposits from './Deposits.jsx';
import * as depositsApi from '../api/deposits.js';
import { EnumsContext } from '../context/EnumsContext.jsx';
import { ToastProvider } from '../context/ToastContext.jsx';

vi.mock('../api/deposits.js', () => ({
  listDeposits: vi.fn(),
  getDepositsSummary: vi.fn(),
  getDeposit: vi.fn(),
  getDepositSuggestion: vi.fn(),
  resolveDeposit: vi.fn(),
  settleBalance: vi.fn(),
}));

const ENUMS = {
  depositStatus: ['Held', 'Full Refund', 'Partial Refund', 'Forfeited'],
  depositMethod: ['Cash', 'GCash'],
};

// Partial Refund is deliberately zero: the summary must still render its
// card (muted), and clicking it must still open the (empty) filtered table.
const SUMMARY = {
  by_status: [
    { status: 'Held', count: 1, amount_total: '15000.00', refund_total: '0.00', retained_total: '0.00' },
    { status: 'Full Refund', count: 2, amount_total: '30000.00', refund_total: '30000.00', retained_total: '0.00' },
    { status: 'Partial Refund', count: 0, amount_total: '0.00', refund_total: '0.00', retained_total: '0.00' },
    { status: 'Forfeited', count: 1, amount_total: '23000.00', refund_total: '0.00', retained_total: '23000.00' },
  ],
  by_collection_method: [
    { method: 'Cash', count: 2 },
    { method: 'GCash', count: 2 },
  ],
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

// The real server filters by `status`/`uncovered`; the table view issues one
// listDeposits() call for the active filter combination.
function mockListDeposits() {
  depositsApi.listDeposits.mockImplementation(({ status, uncovered, page = 1, pageSize = 20 } = {}) => {
    let rows = [HELD_ROW, FORFEITED_ROW, OUTSTANDING_BALANCE_ROW];
    if (status) rows = rows.filter((r) => r.status === status);
    if (uncovered) rows = rows.filter((r) => r.uncovered_status === uncovered);
    return Promise.resolve({ rows, total: rows.length, page, pageSize });
  });
}

// Mirrors Penalties.test.jsx's probe idiom: the URL is the page's filter
// state now, so tests assert it directly; the back button stands in for
// the browser's Back control (MemoryRouter keeps a real history stack).
function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname + location.search}</div>;
}

function BackButton() {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate(-1)}>
      back-probe
    </button>
  );
}

function renderPage(initialEntry = '/deposits') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <ToastProvider>
        <EnumsContext.Provider value={ENUMS}>
          <Routes>
            <Route path="/deposits" element={<Deposits />} />
          </Routes>
          <LocationProbe />
          <BackButton />
        </EnumsContext.Provider>
      </ToastProvider>
    </MemoryRouter>,
  );
}

describe('Deposits page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListDeposits();
    depositsApi.getDepositsSummary.mockResolvedValue(SUMMARY);
    depositsApi.getDeposit.mockResolvedValue(DEPOSIT_2_DETAIL);
    depositsApi.getDepositSuggestion.mockResolvedValue(SUGGESTION);
  });

  it('the All state is a summary — four status cards with counts + money secondaries, no table, no list fetch, and no balance-owed language anywhere', async () => {
    const { container } = renderPage();

    const heldCard = await screen.findByRole('link', { name: /Held/ });
    expect(heldCard).toHaveAttribute('href', '/deposits?status=Held');
    expect(within(heldCard).getByText('1')).toBeInTheDocument();
    expect(within(heldCard).getByText('₱15,000.00 held')).toBeInTheDocument();

    const fullRefundCard = await screen.findByRole('link', { name: /Full Refund/ });
    expect(within(fullRefundCard).getByText('₱30,000.00 refunded')).toBeInTheDocument();

    const forfeitedCard = await screen.findByRole('link', { name: /Forfeited/ });
    expect(within(forfeitedCard).getByText('₱23,000.00 retained')).toBeInTheDocument();

    expect(container.querySelector('table')).not.toBeInTheDocument();
    expect(depositsApi.listDeposits).not.toHaveBeenCalled();
    expect(depositsApi.getDepositsSummary).toHaveBeenCalled();

    // HARD rule: no uncovered/balance-owed card, field, or figure on the
    // summary — that presentation was relocated onto the dashboard.
    expect(screen.queryByText(/uncovered/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/balance/i)).not.toBeInTheDocument();
  });

  it('a zero-count status still shows its card — muted but clickable', async () => {
    renderPage();
    const partialCard = await screen.findByRole('link', { name: /Partial Refund/ });
    expect(partialCard).toHaveAttribute('href', '/deposits?status=Partial%20Refund');
    expect(within(partialCard).getByText('0')).toHaveClass('text-gray-400');
  });

  it('clicking a stat card switches to the filtered table — only then is the list fetched', async () => {
    const user = userEvent.setup();
    const { container } = renderPage();

    await user.click(await screen.findByRole('link', { name: /Held/ }));

    expect(await screen.findByText('Ana Reyes')).toBeInTheDocument();
    expect(container.querySelector('table')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/deposits?status=Held');
    expect(depositsApi.listDeposits).toHaveBeenCalledWith(expect.objectContaining({ status: 'Held' }));
  });

  it('browser Back from a filtered table returns to the summary', async () => {
    const user = userEvent.setup();
    const { container } = renderPage();

    await user.click(await screen.findByRole('link', { name: /Held/ }));
    await screen.findByText('Ana Reyes');

    await user.click(screen.getByRole('button', { name: 'back-probe' }));

    expect(await screen.findByRole('link', { name: /Forfeited/ })).toBeInTheDocument();
    expect(container.querySelector('table')).not.toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(/\/deposits$/);
  });

  it('the All pill from a filtered table returns to the summary too', async () => {
    const user = userEvent.setup();
    const { container } = renderPage('/deposits?status=Forfeited');
    await screen.findByText('Mark Villanueva');

    // Two "All" pills are on screen in the table view (status row + the
    // table-only balance row) — the status row is first.
    await user.click(screen.getAllByRole('button', { name: 'All' })[0]);

    expect(await screen.findByRole('link', { name: /Held/ })).toBeInTheDocument();
    expect(container.querySelector('table')).not.toBeInTheDocument();
  });

  it('a ?status= deep link renders the filtered table directly and never fetches the summary', async () => {
    const { container } = renderPage('/deposits?status=Forfeited');

    expect(await screen.findByText('Mark Villanueva')).toBeInTheDocument();
    expect(container.querySelector('table')).toBeInTheDocument();
    expect(depositsApi.getDepositsSummary).not.toHaveBeenCalled();
    expect(depositsApi.listDeposits).toHaveBeenCalledWith(expect.objectContaining({ status: 'Forfeited' }));
  });

  // This is the dashboard tile's contract: the "Outstanding balances" tile
  // deep-links to ?uncovered=Outstanding with no status= at all, and that
  // must land straight on the table — never the summary, which carries no
  // balance-owed concept at all.
  it('a ?uncovered= deep link with no status renders the table directly and never fetches the summary', async () => {
    renderPage('/deposits?uncovered=Outstanding');

    expect(await screen.findByText('Rico Alonzo')).toBeInTheDocument();
    expect(depositsApi.listDeposits).toHaveBeenCalledWith(
      expect.objectContaining({ status: '', uncovered: 'Outstanding' }),
    );
    expect(depositsApi.getDepositsSummary).not.toHaveBeenCalled();
  });

  it('a summary fetch failure shows the banner, never a blank page', async () => {
    depositsApi.getDepositsSummary.mockRejectedValue(new Error('boom'));
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the summary. Please try again.');
  });

  it('opening a Held row from the filtered table shows the resolve form with the mocked suggestion breakdown', async () => {
    const user = userEvent.setup();
    renderPage('/deposits?status=Held');
    await user.click(await screen.findByText('Ana Reyes'));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Resolve deposit' })).toBeInTheDocument();
    const suggestedRow = within(dialog).getByText('Suggested refund').closest('div');
    expect(within(suggestedRow).getByText('₱23,000.00')).toBeInTheDocument();
  });

  it('choosing Full Refund disables the refund input', async () => {
    const user = userEvent.setup();
    renderPage('/deposits?status=Held');
    await user.click(await screen.findByText('Ana Reyes'));

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: 'Full Refund' }));

    expect(within(dialog).getByLabelText('Refund amount')).toBeDisabled();
  });

  it('choosing Partial Refund enables the refund input, prefilled with the suggestion', async () => {
    const user = userEvent.setup();
    renderPage('/deposits?status=Held');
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
    renderPage('/deposits?status=Held');
    await user.click(await screen.findByText('Ana Reyes'));

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: 'Full Refund' }));
    await user.click(within(dialog).getByRole('button', { name: 'Resolve deposit' }));

    await waitFor(() => expect(depositsApi.resolveDeposit).toHaveBeenCalledWith(1, { status: 'Full Refund' }));
  });

  it('choosing Forfeited requires a confirm step before the resolve API is called', async () => {
    const user = userEvent.setup();
    depositsApi.resolveDeposit.mockResolvedValue({ ...DEPOSIT_2_DETAIL, status: 'Forfeited', refund_amount: '0.00' });
    renderPage('/deposits?status=Held');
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

describe('Deposits page — Balance owed (uncovered) filter (table view only)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListDeposits();
    depositsApi.getDepositsSummary.mockResolvedValue(SUMMARY);
    depositsApi.getDeposit.mockResolvedValue(DEPOSIT_2_DETAIL);
    depositsApi.getDepositSuggestion.mockResolvedValue(SUGGESTION);
  });

  it('the Balance owed pills are absent from the summary but appear once a status filter drops into the table', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('link', { name: /Held/ });
    expect(screen.queryByRole('button', { name: 'Outstanding' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: /Held/ }));
    await screen.findByText('Ana Reyes');
    expect(screen.getByRole('button', { name: 'Outstanding' })).toBeInTheDocument();
  });

  it('clicking the Outstanding balance pill from the table view writes ?uncovered= to the URL and drills through to a row', async () => {
    const user = userEvent.setup();
    // Rico's fixture row is a Forfeited deposit with an Outstanding balance
    // (OUTSTANDING_BALANCE_ROW), so start from the Forfeited table — the
    // pill composes uncovered= onto whatever status filter is already active.
    renderPage('/deposits?status=Forfeited');
    await screen.findByText('Mark Villanueva');

    await user.click(screen.getByRole('button', { name: 'Outstanding' }));

    expect(await screen.findByText('Rico Alonzo')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/deposits?status=Forfeited&uncovered=Outstanding');
    expect(depositsApi.listDeposits).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'Forfeited', uncovered: 'Outstanding' }),
    );
  });

  it('a deep-link URL with ?uncovered=Outstanding (no status) pre-selects the pill, leaves the status pill on All, and returns rows', async () => {
    renderPage('/deposits?uncovered=Outstanding');

    expect(await screen.findByText('Rico Alonzo')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Outstanding' })).toHaveAttribute('aria-pressed', 'true');
    // The status pill must read "All", not any specific status — an explicit
    // uncovered= with no status= must not be misrepresented as defaulting
    // to anything.
    const statusAllPill = screen.getAllByRole('button', { name: 'All' })[0];
    expect(statusAllPill).toHaveAttribute('aria-pressed', 'true');
  });
});
