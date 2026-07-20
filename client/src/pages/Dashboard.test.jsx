import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Dashboard from './Dashboard.jsx';
import * as dashboardApi from '../api/dashboard.js';
import { ApiError } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';

vi.mock('../api/dashboard.js', () => ({
  getDashboard: vi.fn(),
}));

// AuthContext's real provider fetches /api/auth/me on mount; the dashboard
// only needs the `user.role` it exposes, so stub the hook directly rather
// than wiring a full provider + fetch mock per test.
vi.mock('../context/AuthContext.jsx', () => ({
  useAuth: vi.fn(),
}));

function DetailStub() {
  return <div>Rental Detail Stub</div>;
}
// Renders the search string it was navigated to, so a test can assert the
// exact query params Dashboard built rather than just "landed on Rentals".
function RentalsStub() {
  const location = useLocation();
  return (
    <div>
      Rentals Page Stub
      <span data-testid="rentals-search">{location.search}</span>
    </div>
  );
}
function InventoryStub() {
  return <div>Inventory Page Stub</div>;
}
// Renders the search string it was navigated to, so a test can assert the
// exact query params Dashboard built rather than just "landed on Reports".
function ReportsStub() {
  const location = useLocation();
  return (
    <div>
      Reports Page Stub
      <span data-testid="reports-search">{location.search}</span>
    </div>
  );
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/rentals" element={<RentalsStub />} />
        <Route path="/rentals/:id" element={<DetailStub />} />
        <Route path="/inventory" element={<InventoryStub />} />
        <Route path="/reports" element={<ReportsStub />} />
      </Routes>
    </MemoryRouter>,
  );
}

// Recent rentals has no total (a recency feed's total is meaningless) — just
// the 5 most-recent-first rows. Needs attention carries a true combined
// count across its three merged classes.
const DASHBOARD_DATA = {
  stats: {
    active_rentals: 3,
    overdue_rentals: 1,
    available_units: 12,
    held_deposit_total: '17300.00',
    outstanding_balances: 2,
  },
  recent: {
    rows: [
      { rental_id: 20, customer_name: 'Ana Reyes', rental_date: '2026-07-15', expected_return_date: '2026-07-18', status: 'Due today' },
      { rental_id: 18, customer_name: 'Grace Lim', rental_date: '2026-07-14', expected_return_date: '2026-07-17', status: 'Unsettled' },
      { rental_id: 15, customer_name: 'Liza Cruz', rental_date: '2026-07-13', expected_return_date: '2026-07-16', status: 'Active' },
      { rental_id: 12, customer_name: 'Ben Santos', rental_date: '2026-07-12', expected_return_date: '2026-07-15', status: 'Completed' },
      { rental_id: 9, customer_name: 'Rico Tan', rental_date: '2026-07-11', expected_return_date: '2026-07-14', status: 'Cancelled' },
    ],
  },
  attention: {
    total: 7,
    by_class: { overdue: 4, penalty_pending: 1, balance_owed: 2 },
    rows: [
      {
        rental_id: 2,
        customer_name: 'Mark Villanueva',
        status: 'Overdue',
        days_overdue: 7,
        // The server still sends the held deposit on this arm; the column
        // must NOT render it — see the Amount-column test below.
        amount: '4300.00',
      },
      {
        rental_id: 5,
        customer_name: 'Nina Ocampo',
        status: 'Balance owed',
        days_overdue: null,
        amount: '21300.00',
      },
    ],
  },
  fleet: {
    by_availability: [
      { availability: 'Available', count: 12 },
      { availability: 'Rented Out', count: 5 },
      { availability: 'Under Maintenance', count: 1 },
      { availability: 'Retired', count: 2 },
    ],
  },
  revenue_3m: [
    { month: '2026-06', revenue: '148000.00' },
    { month: '2026-07', revenue: '92500.00' },
  ],
};

function stubUser(role) {
  useAuth.mockReturnValue({ user: role ? { role } : null, logout: vi.fn() });
}

describe('Dashboard page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stubUser('Staff');
  });

  it('shows a spinner while loading', () => {
    dashboardApi.getDashboard.mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
  });

  it('renders stat tiles', async () => {
    dashboardApi.getDashboard.mockResolvedValue(DASHBOARD_DATA);
    renderPage();

    // "Active rentals" is deliberately ambiguous here — the stat tile label
    // and one of Recent rentals' status badges share the same text — so
    // this narrows to the tile specifically (an <a>) rather than the bare
    // text.
    await screen.findByText('12');
    const tileLabels = screen.getAllByText('Active rentals');
    const tile = tileLabels.map((el) => el.closest('a')).find(Boolean);
    expect(tile).toHaveTextContent('3');
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByText('₱17,300.00')).toBeInTheDocument();
  });

  it('the "Balance owed" tile lands on Rentals, not Deposits — settlement work is single-homed', async () => {
    const user = userEvent.setup();
    dashboardApi.getDashboard.mockResolvedValue(DASHBOARD_DATA);
    renderPage();

    const tile = (await screen.findAllByText('Balance owed')).map((el) => el.closest('a')).find(Boolean);
    expect(tile).toBeTruthy();
    await user.click(tile);

    // Chasing an unpaid balance is settlement work; the Deposits page no
    // longer offers an Outstanding pill, so this must not point there.
    expect(await screen.findByText('Rentals Page Stub')).toBeInTheDocument();
    expect(screen.getByTestId('rentals-search')).toHaveTextContent('settlement=balance_owed');
  });

  it('has no band headings anywhere on the page', async () => {
    dashboardApi.getDashboard.mockResolvedValue(DASHBOARD_DATA);
    renderPage();
    await screen.findByText('Mark Villanueva');

    expect(screen.queryByRole('heading', { name: 'Action required' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Overview' })).not.toBeInTheDocument();
  });

  it('renders Recent rentals with its caption, both dates, and no money column', async () => {
    dashboardApi.getDashboard.mockResolvedValue(DASHBOARD_DATA);
    renderPage();

    const heading = await screen.findByRole('heading', { name: 'Recent rentals' });
    const container = heading.closest('section');
    // Both tables carry a caption so their heading blocks are the same height.
    expect(within(container).getByText('The latest checkouts and returns.')).toBeInTheDocument();
    // Four columns, same as Needs attention — a fifth overflowed the equal
    // half-width cell and hid Status behind a scrollbar. `Due` survives;
    // `Rented` largely restated the newest-first row order.
    expect(within(container).getByText('Due')).toBeInTheDocument();
    expect(within(container).queryByText('Rented')).not.toBeInTheDocument();
    expect(within(container).getByText('Status')).toBeInTheDocument();
    // A recency feed's money isn't the actionable number, and `total_amount`
    // excluded the deposit — the column is gone, header and values both.
    expect(within(container).queryByText('Subtotal')).not.toBeInTheDocument();
    expect(within(container).queryByText('5,000.00')).not.toBeInTheDocument();
  });

  it('renders Recent rentals with every derived status, no count badge, and a row click navigates to rental detail', async () => {
    dashboardApi.getDashboard.mockResolvedValue(DASHBOARD_DATA);
    const user = userEvent.setup();
    renderPage();

    const heading = await screen.findByRole('heading', { name: 'Recent rentals' });
    const container = heading.closest('section');
    expect(within(container).getByText('Ana Reyes')).toBeInTheDocument();
    expect(within(container).getByText('Due today')).toBeInTheDocument();
    expect(within(container).getByText('Grace Lim')).toBeInTheDocument();
    expect(within(container).getByText('Unsettled')).toBeInTheDocument();
    expect(within(container).getByText('Ben Santos')).toBeInTheDocument();
    expect(within(container).getByText('Completed')).toBeInTheDocument();
    expect(within(container).getByText('Rico Tan')).toBeInTheDocument();
    expect(within(container).getByText('Cancelled')).toBeInTheDocument();
    expect(within(container).getByText('Liza Cruz')).toBeInTheDocument();
    // Recent rentals is a recency feed — its total is meaningless, so no
    // count pill should render next to the title.
    expect(within(heading.parentElement).queryByText(/^\d+$/)).not.toBeInTheDocument();

    await user.click(screen.getByText('Ana Reyes'));
    expect(await screen.findByText('Rental Detail Stub')).toBeInTheDocument();
  });

  it('renders Needs attention rows with a day count, and a row click navigates to rental detail', async () => {
    dashboardApi.getDashboard.mockResolvedValue(DASHBOARD_DATA);
    const user = userEvent.setup();
    renderPage();

    const heading = await screen.findByRole('heading', { name: 'Needs attention' });
    const container = heading.closest('section');
    // The prose subheading sits under the title; the per-class links sit in
    // the top-right slot (asserted separately below).
    expect(within(container).getByText('Overdue returns, penalties, and unpaid balances.')).toBeInTheDocument();
    expect(within(container).getByText('Mark Villanueva')).toBeInTheDocument();
    expect(within(container).getByText('7d')).toBeInTheDocument();
    // "Overdue" appears once as the row's status badge; the breakdown link
    // reads "4 overdue" (lowercase), so it can't collide.
    expect(within(container).getAllByText('Overdue').length).toBe(1);

    await user.click(screen.getByText('Mark Villanueva'));
    expect(await screen.findByText('Rental Detail Stub')).toBeInTheDocument();
  });

  // The section has no "View all →" because no single page lists this union
  // of three unrelated problems — the breakdown links are what make the
  // count reachable instead.
  it('breaks the attention count into three links, one per class', async () => {
    dashboardApi.getDashboard.mockResolvedValue(DASHBOARD_DATA);
    renderPage();

    const heading = await screen.findByRole('heading', { name: 'Needs attention' });
    const container = heading.closest('section');
    expect(within(container).getByRole('button', { name: '4 overdue' })).toBeInTheDocument();
    expect(within(container).getByRole('button', { name: '1 penalty pending' })).toBeInTheDocument();
    expect(within(container).getByRole('button', { name: '2 balance owed' })).toBeInTheDocument();
    // The three arms are what the badge totals — 4 + 1 + 2.
    expect(within(container).getByText('7')).toBeInTheDocument();
  });

  it.each([
    ['4 overdue', 'status=Overdue'],
    ['1 penalty pending', 'settlement=penalty_pending'],
    ['2 balance owed', 'settlement=balance_owed'],
  ])('the "%s" link opens the Rentals filter that lists exactly it (%s)', async (name, expected) => {
    dashboardApi.getDashboard.mockResolvedValue(DASHBOARD_DATA);
    const user = userEvent.setup();
    renderPage();

    const heading = await screen.findByRole('heading', { name: 'Needs attention' });
    await user.click(within(heading.closest('section')).getByRole('button', { name }));

    expect(await screen.findByText('Rentals Page Stub')).toBeInTheDocument();
    expect(screen.getByTestId('rentals-search')).toHaveTextContent(expected);
  });

  it('drops a zero-count class rather than linking into an empty table', async () => {
    dashboardApi.getDashboard.mockResolvedValue({
      ...DASHBOARD_DATA,
      attention: {
        ...DASHBOARD_DATA.attention,
        total: 4,
        by_class: { overdue: 4, penalty_pending: 0, balance_owed: 0 },
      },
    });
    renderPage();

    const heading = await screen.findByRole('heading', { name: 'Needs attention' });
    const container = heading.closest('section');
    expect(within(container).getByRole('button', { name: '4 overdue' })).toBeInTheDocument();
    expect(within(container).queryByRole('button', { name: /penalty pending/ })).not.toBeInTheDocument();
    expect(within(container).queryByRole('button', { name: /balance owed/ })).not.toBeInTheDocument();
  });

  it('shows an Amount only on Balance-owed rows — the held deposit on the other arms is not money owed', async () => {
    dashboardApi.getDashboard.mockResolvedValue(DASHBOARD_DATA);
    renderPage();

    const heading = await screen.findByRole('heading', { name: 'Needs attention' });
    const container = heading.closest('section');

    // The Balance-owed row's uncovered balance renders (MoneyCell splits the
    // ₱ and the digits into separate spans so columns align).
    expect(within(container).getByText('21,300.00')).toBeInTheDocument();
    // The Overdue row carries amount '4300.00' in the payload, but that's the
    // deposit sitting safely in the till, not a shortfall — it must not show
    // under the same "Amount" header.
    expect(within(container).queryByText('4,300.00')).not.toBeInTheDocument();
  });

  it('shows the true Needs-attention total as a count badge, not just the preview row count', async () => {
    dashboardApi.getDashboard.mockResolvedValue({
      ...DASHBOARD_DATA,
      attention: { ...DASHBOARD_DATA.attention, total: 12 },
    });
    renderPage();

    const heading = await screen.findByRole('heading', { name: 'Needs attention' });
    expect(within(heading.closest('section')).getByText('12')).toBeInTheDocument();
  });

  it('has no expand/toggle affordances anywhere on the page', async () => {
    dashboardApi.getDashboard.mockResolvedValue(DASHBOARD_DATA);
    renderPage();
    await screen.findByText('Mark Villanueva');

    expect(screen.queryByText(/see breakdown/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/see daily figures/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/hide breakdown/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/hide daily figures/i)).not.toBeInTheDocument();
  });

  it('"View all" on Recent rentals opens the all-records table view (?view=all), not the Overview', async () => {
    dashboardApi.getDashboard.mockResolvedValue(DASHBOARD_DATA);
    const user = userEvent.setup();
    renderPage();

    const heading = await screen.findByRole('heading', { name: 'Recent rentals' });
    await user.click(within(heading.closest('section')).getByText('View all →'));
    expect(await screen.findByText('Rentals Page Stub')).toBeInTheDocument();
    expect(screen.getByTestId('rentals-search').textContent).toBe('?view=all');
  });

  it('Needs attention has no "View all" affordance — no single page shows this merged mix', async () => {
    dashboardApi.getDashboard.mockResolvedValue(DASHBOARD_DATA);
    renderPage();

    const heading = await screen.findByRole('heading', { name: 'Needs attention' });
    expect(within(heading.closest('section')).queryByText('View all →')).not.toBeInTheDocument();
  });

  it('the fleet card view-all goes to Inventory', async () => {
    dashboardApi.getDashboard.mockResolvedValue(DASHBOARD_DATA);
    const user = userEvent.setup();
    renderPage();

    const heading = await screen.findByRole('heading', { name: 'Fleet status' });
    await user.click(within(heading.closest('div')).getByText('View all →'));
    expect(await screen.findByText('Inventory Page Stub')).toBeInTheDocument();
  });

  it('an admin sees "View report →" on the revenue card, and it navigates to /reports with tab=revenue and a start/end range', async () => {
    stubUser('Administrator');
    dashboardApi.getDashboard.mockResolvedValue(DASHBOARD_DATA);
    const user = userEvent.setup();
    renderPage();

    const heading = await screen.findByRole('heading', { name: 'Revenue — last 3 months' });
    const link = within(heading.closest('div')).getByText('View report →');
    expect(link.tagName).toBe('BUTTON'); // matches the page's other view-all affordances, not an <a>
    await user.click(link);

    await screen.findByText('Reports Page Stub');
    const search = new URLSearchParams(screen.getByTestId('reports-search').textContent);
    expect(search.get('tab')).toBe('revenue');
    expect(search.get('start')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(search.get('end')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(search.get('start') < search.get('end')).toBe(true);
  });

  it('a non-admin sees no "View report →" affordance on the revenue card', async () => {
    stubUser('Staff');
    dashboardApi.getDashboard.mockResolvedValue(DASHBOARD_DATA);
    renderPage();

    await screen.findByRole('heading', { name: 'Revenue — last 3 months' });
    expect(screen.queryByText('View report →')).not.toBeInTheDocument();
  });

  it('shows an explicit error banner on fetch failure, never a blank page', async () => {
    dashboardApi.getDashboard.mockRejectedValue(new ApiError(500, 'Something broke'));
    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent('Something broke');
  });

  it('says so plainly when there are no recent rentals, rather than showing an empty table', async () => {
    dashboardApi.getDashboard.mockResolvedValue({ ...DASHBOARD_DATA, recent: { rows: [] } });
    renderPage();

    expect(await screen.findByText('No rentals yet.')).toBeInTheDocument();
  });

  it('says so plainly when nothing needs attention', async () => {
    dashboardApi.getDashboard.mockResolvedValue({ ...DASHBOARD_DATA, attention: { total: 0, rows: [] } });
    renderPage();

    expect(await screen.findByText('Nothing needs attention right now.')).toBeInTheDocument();
  });

  it('says so plainly when the fleet has no inventory, rather than an empty chart', async () => {
    dashboardApi.getDashboard.mockResolvedValue({
      ...DASHBOARD_DATA,
      fleet: { by_availability: [] },
    });
    renderPage();

    expect(await screen.findByText('No inventory yet.')).toBeInTheDocument();
  });

  it('says so plainly when there is no revenue in the last 3 months', async () => {
    dashboardApi.getDashboard.mockResolvedValue({ ...DASHBOARD_DATA, revenue_3m: [] });
    renderPage();

    expect(await screen.findByText('No revenue in the last 3 months.')).toBeInTheDocument();
  });

  // Fixed-height regression: both tables must always occupy exactly 5 rows'
  // worth of height (Table's minRows=5), so a differently-sized data set on
  // one side never makes the page taller or shorter around it.
  describe('fixed table height (minRows=5)', () => {
    it('Recent rentals with 5 real rows renders no filler rows', async () => {
      dashboardApi.getDashboard.mockResolvedValue(DASHBOARD_DATA);
      renderPage();

      const heading = await screen.findByRole('heading', { name: 'Recent rentals' });
      const container = heading.closest('section');
      expect(within(container).queryAllByRole('row', { hidden: true }).filter((r) => r.getAttribute('aria-hidden') === 'true')).toHaveLength(0);
    });

    it('Needs attention with 2 real rows renders 3 filler rows', async () => {
      dashboardApi.getDashboard.mockResolvedValue(DASHBOARD_DATA);
      const { container: root } = renderPage();
      await screen.findByRole('heading', { name: 'Needs attention' });

      const heading = screen.getByRole('heading', { name: 'Needs attention' });
      const section = heading.closest('section');
      const fillerRows = section.querySelectorAll('tr[aria-hidden="true"]');
      expect(fillerRows).toHaveLength(3);
      // Kept for readability of the "root" variable so eslint doesn't flag it unused.
      expect(root).toBeTruthy();
    });

    it('Needs attention with 0 rows renders 4 filler rows plus the empty-message row', async () => {
      dashboardApi.getDashboard.mockResolvedValue({ ...DASHBOARD_DATA, attention: { total: 0, rows: [] } });
      renderPage();

      const heading = await screen.findByRole('heading', { name: 'Needs attention' });
      const section = heading.closest('section');
      expect(section.querySelectorAll('tr[aria-hidden="true"]')).toHaveLength(4);
      expect(within(section).getByText('Nothing needs attention right now.')).toBeInTheDocument();
    });
  });
});
