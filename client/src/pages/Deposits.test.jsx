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
  // An open rental has no settlement state — the badge shows the raw status.
  settlement_state: null,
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
  settlement_state: null,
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
  // A Held deposit on a closed rental is the 'unsettled' slice.
  rental_status: 'Returned',
  settlement_state: 'unsettled',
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
// Also Forfeited, so it lands in the Forfeited preview/table alongside
// FORFEITED_ROW — a realistic multi-row terminal section.
const OUTSTANDING_BALANCE_ROW = {
  deposit_id: 3,
  rental_id: 3,
  customer_name: 'Rico Alonzo',
  rental_status: 'Returned',
  // Resolved deposit with an Outstanding shortfall — the 'balance_owed' slice.
  settlement_state: 'balance_owed',
  amount: '5000.00',
  status: 'Forfeited',
  refund_amount: '0.00',
  collection_method: 'Cash',
  refund_method: null,
  resolved_at: '2026-07-10 10:00:00',
  uncovered_amount: '3200.00',
  uncovered_status: 'Outstanding',
};

// The real server filters by `status`/`uncovered`; the grouped "All" view
// issues one listDeposits() call per section (Held + each terminal preview),
// and the single-status view issues one more for whatever filter is active.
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

// Each grouped section's disclosure is an `<h2><button aria-expanded
// aria-controls>…</button></h2>` — the button's own text includes the
// title, count, and summary, so it can't be matched by an exact role name.
// The plain-text filter pill for the same word has no `aria-expanded`
// attribute, which is what disambiguates the two.
function sectionToggle(title) {
  return screen
    .getAllByRole('button')
    .find((btn) => btn.hasAttribute('aria-expanded') && within(btn).queryByText(title));
}

function sectionEl(title) {
  return sectionToggle(title).closest('section');
}

async function openSection(user, title) {
  await user.click(sectionToggle(title));
  return sectionEl(title);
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

describe('Deposits page — grouped "All" view', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListDeposits();
    depositsApi.getDeposit.mockResolvedValue(DEPOSIT_2_DETAIL);
    depositsApi.getDepositSuggestion.mockResolvedValue(SUGGESTION);
  });

  it('the All view lands as four collapsed bars — counts and summaries fetched, no rows or tables in the DOM', async () => {
    const { container } = renderPage();

    expect(await within(sectionToggle('Held')).findByText('1')).toBeInTheDocument();
    expect(within(sectionToggle('Full Refund')).getByText('0')).toBeInTheDocument();
    expect(within(sectionToggle('Partial Refund')).getByText('0')).toBeInTheDocument();
    expect(within(sectionToggle('Forfeited')).getByText('2')).toBeInTheDocument();

    expect(screen.getByText('Money the shop is holding — not yet refunded, forfeited, or split')).toBeInTheDocument();
    expect(screen.getByText('Paid back to the customer in full')).toBeInTheDocument();
    expect(screen.getByText('Split — part returned, part kept against charges')).toBeInTheDocument();
    expect(screen.getByText('Kept by the shop in full')).toBeInTheDocument();

    for (const title of ['Held', 'Full Refund', 'Partial Refund', 'Forfeited']) {
      expect(sectionToggle(title)).toHaveAttribute('aria-expanded', 'false');
    }
    expect(container.querySelectorAll('table').length).toBe(0);
    expect(screen.queryByText('Ana Reyes')).not.toBeInTheDocument();
    expect(screen.queryByText('Mark Villanueva')).not.toBeInTheDocument();
  });

  it('renders a 5-row preview for Held and each terminal status, with no single table on screen', async () => {
    const { container } = renderPage();

    const heldSection = await openSection(userEvent.setup(), 'Held');
    expect(within(heldSection).getByText('Ana Reyes')).toBeInTheDocument();

    // Both Forfeited-status rows land in that one preview section.
    const forfeitedSection = await openSection(userEvent.setup(), 'Forfeited');
    expect(within(forfeitedSection).getByText('Mark Villanueva')).toBeInTheDocument();
    expect(within(forfeitedSection).getByText('Rico Alonzo')).toBeInTheDocument();

    expect(screen.queryByText('No deposits are currently Held.')).not.toBeInTheDocument();
    // Held previews at the same 5-row size as the terminal sections — it no
    // longer fetches a 100-row queue that dumped its whole list inline.
    expect(depositsApi.listDeposits).toHaveBeenCalledWith(expect.objectContaining({ status: 'Held', page: 1, pageSize: 5 }));
    expect(depositsApi.listDeposits).toHaveBeenCalledWith(expect.objectContaining({ status: 'Forfeited', page: 1, pageSize: 5 }));
    void container;
  });

  it('a zero-row terminal section (Partial Refund) shows its empty message and no "View all" link', async () => {
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Held')).findByText('1');

    const partialSection = await openSection(user, 'Partial Refund');
    expect(within(partialSection).getByText('No deposits are Partial Refund yet.')).toBeInTheDocument();
    expect(within(partialSection).queryByRole('button', { name: 'View all →' })).not.toBeInTheDocument();
  });

  it('the Held section shows "View all" like the terminal previews, and clicking it drops to the paginated Held table', async () => {
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Held')).findByText('1');

    const heldSection = await openSection(user, 'Held');
    // Consistent with the terminal previews: any non-empty section offers
    // "View all", so Held no longer dumps its whole list inline.
    await user.click(within(heldSection).getByRole('button', { name: 'View all →' }));

    expect(await screen.findByRole('heading', { name: 'Held', level: 2 })).toBeInTheDocument();
    expect(sectionToggle('Full Refund')).toBeUndefined();
    expect(screen.getByTestId('location')).toHaveTextContent('/deposits?status=Held');
  });

  it('a non-empty terminal preview (Forfeited, 2 rows) shows "View all", and clicking it drops to the single paginated Forfeited table', async () => {
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Forfeited')).findByText('2');

    const forfeitedSection = await openSection(user, 'Forfeited');
    await user.click(within(forfeitedSection).getByRole('button', { name: 'View all →' }));

    expect(await screen.findByRole('heading', { name: 'Forfeited', level: 2 })).toBeInTheDocument();
    expect(sectionToggle('Held')).toBeUndefined();
    expect(screen.getByTestId('location')).toHaveTextContent('/deposits?status=Forfeited');
    expect(depositsApi.listDeposits).toHaveBeenCalledWith(expect.objectContaining({ status: 'Forfeited' }));
  });

  it('clicking a row inside the grouped Held section opens the resolve modal directly', async () => {
    const user = userEvent.setup();
    renderPage();
    const heldSection = await openSection(user, 'Held');
    await user.click(within(heldSection).getByText('Ana Reyes'));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Resolve deposit' })).toBeInTheDocument();
  });

  it('resolving a deposit from the grouped view refetches the Held section (refreshKey bump)', async () => {
    const user = userEvent.setup();
    depositsApi.resolveDeposit.mockResolvedValue({ ...DEPOSIT_2_DETAIL, status: 'Full Refund', refund_amount: '23000.00' });
    renderPage();
    const heldSection = await openSection(user, 'Held');
    await user.click(within(heldSection).getByText('Ana Reyes'));

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: 'Full Refund' }));
    await user.click(within(dialog).getByRole('button', { name: 'Resolve deposit' }));

    await waitFor(() => expect(depositsApi.resolveDeposit).toHaveBeenCalledWith(1, { status: 'Full Refund' }));

    await waitFor(() => {
      const heldCalls = depositsApi.listDeposits.mock.calls.filter(([arg]) => arg.status === 'Held');
      expect(heldCalls.length).toBeGreaterThanOrEqual(2);
    });
  });
});

describe('Deposits page — single filtered table view', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListDeposits();
    depositsApi.getDeposit.mockResolvedValue(DEPOSIT_2_DETAIL);
    depositsApi.getDepositSuggestion.mockResolvedValue(SUGGESTION);
  });

  it('a ?status= deep link renders the filtered table directly', async () => {
    const { container } = renderPage('/deposits?status=Forfeited');

    expect(await screen.findByText('Mark Villanueva')).toBeInTheDocument();
    expect(container.querySelector('table')).toBeInTheDocument();
    expect(depositsApi.listDeposits).toHaveBeenCalledWith(expect.objectContaining({ status: 'Forfeited' }));
  });

  it('a ?uncovered= deep link with no status renders the table directly', async () => {
    renderPage('/deposits?uncovered=Outstanding');

    expect(await screen.findByText('Rico Alonzo')).toBeInTheDocument();
    expect(depositsApi.listDeposits).toHaveBeenCalledWith(
      expect.objectContaining({ status: '', uncovered: 'Outstanding' }),
    );
  });

  it('the table renders the Balance owed column (amount + status badge), rental status, refund amount, and resolved date', async () => {
    renderPage('/deposits?uncovered=Outstanding');

    const row = (await screen.findByText('Rico Alonzo')).closest('tr');
    expect(within(row).getByText('₱3,200.00')).toBeInTheDocument();
    expect(within(row).getByText('Outstanding')).toBeInTheDocument();
    // The rental-status column shows the derived settlement word, not the
    // stored 'Returned' — this row's rental owes beyond its deposit.
    expect(within(row).getByText('Balance owed')).toBeInTheDocument();
    // MoneyCell splits the peso sign and amount into separate spans.
    expect(within(row).getByText('0.00')).toBeInTheDocument(); // refund_amount
  });

  it('a Held deposit\'s "Balance owed" and "Refunded" columns render the empty placeholder', async () => {
    renderPage('/deposits?status=Held');

    const row = (await screen.findByText('Ana Reyes')).closest('tr');
    // Two dashes: refund_amount and uncovered_amount are both null for a
    // still-Held deposit.
    expect(within(row).getAllByText('—').length).toBeGreaterThanOrEqual(2);
  });

  it('browser Back from a filtered table returns to the grouped "All" view', async () => {
    const user = userEvent.setup();
    const { container } = renderPage();

    // Drill in via the Forfeited status pill.
    await within(sectionToggle('Held')).findByText('1');
    await user.click(screen.getByRole('button', { name: 'Forfeited' }));
    await screen.findByText('Mark Villanueva');

    await user.click(screen.getByRole('button', { name: 'back-probe' }));

    await within(sectionToggle('Held')).findByText('1');
    expect(screen.getByTestId('location')).toHaveTextContent(/\/deposits$/);
    void container;
  });

  it('the All status pill from a filtered table returns to the grouped view', async () => {
    const user = userEvent.setup();
    const { container } = renderPage('/deposits?status=Forfeited');
    await screen.findByText('Mark Villanueva');

    // Two "All" pills are on screen in the table view (status row + the
    // balance-owed row) — the status row is first.
    await user.click(screen.getAllByRole('button', { name: 'All' })[0]);

    await within(sectionToggle('Held')).findByText('1');
    void container;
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

  it('successfully resolving a deposit from the filtered table reloads it', async () => {
    const user = userEvent.setup();
    depositsApi.resolveDeposit.mockResolvedValue({ ...DEPOSIT_2_DETAIL, status: 'Full Refund', refund_amount: '23000.00' });
    renderPage('/deposits?status=Held');
    await user.click(await screen.findByText('Ana Reyes'));

    depositsApi.listDeposits.mockClear();
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: 'Full Refund' }));
    await user.click(within(dialog).getByRole('button', { name: 'Resolve deposit' }));

    await waitFor(() => expect(depositsApi.resolveDeposit).toHaveBeenCalled());
    await waitFor(() =>
      expect(depositsApi.listDeposits).toHaveBeenCalledWith(expect.objectContaining({ status: 'Held' })),
    );
  });
});

describe('Deposits page — Balance owed (uncovered) filter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListDeposits();
    depositsApi.getDeposit.mockResolvedValue(DEPOSIT_2_DETAIL);
    depositsApi.getDepositSuggestion.mockResolvedValue(SUGGESTION);
  });

  it('the Balance owed pill row offers Paid and Written Off, but NOT Outstanding', async () => {
    renderPage();
    await within(sectionToggle('Held')).findByText('1');

    expect(screen.getByText('Balance owed', { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Paid' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Written Off' })).toBeInTheDocument();
    // Outstanding is settlement WORK, and settlement work is single-homed on
    // the Rentals page (?settlement=balance_owed). Paid/Written Off stay
    // because Rentals cannot tell them apart — both are simply "no
    // Outstanding balance" to its `completed` predicate.
    expect(screen.queryByRole('button', { name: 'Outstanding' })).not.toBeInTheDocument();
  });

  it('clicking a balance pill composes ?uncovered= onto the active status filter', async () => {
    const user = userEvent.setup();
    renderPage('/deposits?status=Forfeited');
    await screen.findByText('Mark Villanueva');

    await user.click(screen.getByRole('button', { name: 'Written Off' }));

    expect(screen.getByTestId('location')).toHaveTextContent('/deposits?status=Forfeited&uncovered=Written+Off');
    await waitFor(() =>
      expect(depositsApi.listDeposits).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'Forfeited', uncovered: 'Written Off' }),
      ),
    );
  });

  it('a deep-link to ?uncovered=Outstanding still filters, with no balance pill selected', async () => {
    // The pill was removed, but the param must keep working: the server still
    // honours it, and old bookmarks/deep-links must not break. FilterPills
    // does a `===` compare, so no option matches and none is pressed — a
    // valid state, not a broken one.
    renderPage('/deposits?uncovered=Outstanding');

    expect(await screen.findByText('Rico Alonzo')).toBeInTheDocument();
    for (const name of ['Paid', 'Written Off']) {
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'false');
    }
    // The status pill must read "All", not any specific status — an explicit
    // uncovered= with no status= must not be misrepresented as defaulting
    // to anything.
    const statusAllPill = screen.getAllByRole('button', { name: 'All' })[0];
    expect(statusAllPill).toHaveAttribute('aria-pressed', 'true');
  });

  it('an active uncovered= filter alone (status still All) drops to the single table, not the grouped view', async () => {
    renderPage('/deposits?uncovered=Outstanding');

    await screen.findByText('Rico Alonzo');
    expect(screen.queryByRole('heading', { name: 'Held' })).not.toBeInTheDocument();
  });
});
