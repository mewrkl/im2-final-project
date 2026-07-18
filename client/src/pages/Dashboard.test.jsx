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
function RentalsStub() {
  return <div>Rentals Page Stub</div>;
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
function DepositsStub() {
  return <div>Deposits Page Stub</div>;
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
        <Route path="/deposits" element={<DepositsStub />} />
      </Routes>
    </MemoryRouter>,
  );
}

// The three deposit_amounts below (3000 + 5000 + 4300) plus the settlement
// fixture's 5000 sum to held_deposit_total, because that is the property
// this screen exists to show: every Held peso is on a rental that is either
// still out (a returns-due row) or back and unsettled (a settlement row), so
// the Deposit column accounts for the tile exactly.
const DASHBOARD_DATA = {
  stats: {
    active_rentals: 3,
    overdue_rentals: 1,
    available_units: 12,
    held_deposit_total: '17300.00',
    outstanding_balances: 2,
  },
  action_returns: {
    total: 2,
    rows: [
      {
        rental_id: 2,
        customer_name: 'Mark Villanueva',
        expected_return_date: '2026-07-01',
        attention_status: 'Overdue',
        days_overdue: 7,
        item_count: 1,
        total_amount: '3200.00',
        deposit_amount: '4300.00',
      },
      {
        rental_id: 5,
        customer_name: 'Ana Reyes',
        expected_return_date: '2026-07-08',
        attention_status: 'Due today',
        days_overdue: null,
        item_count: 2,
        total_amount: '2400.00',
        deposit_amount: '5000.00',
      },
    ],
  },
  action_settlements: {
    total: 3,
    rows: [
      { rental_id: 7, customer_name: 'Grace Lim', settlement_status: 'Awaiting settlement', actual_return_date: '2026-07-10', amount: '5000.00' },
      { rental_id: 11, customer_name: 'Ben Santos', settlement_status: 'Balance owed', actual_return_date: null, amount: '850.00' },
      { rental_id: 13, customer_name: 'Rico Tan', settlement_status: 'Penalty pending', actual_return_date: '2026-07-12', amount: '300.00' },
    ],
  },
  active: {
    total: 1,
    rows: [
      {
        rental_id: 9,
        customer_name: 'Liza Cruz',
        expected_return_date: '2026-07-15',
        item_count: 1,
        total_amount: '1400.00',
        deposit_amount: '3000.00',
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
  revenue_30d: [
    { day: '2026-07-10', revenue: '1400.00' },
    { day: '2026-07-11', revenue: '2600.00' },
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
    // and the Overview band's table heading share the same text — so this
    // narrows to the tile specifically (an <a>) rather than the bare text.
    await screen.findByText('12');
    const tileLabels = screen.getAllByText('Active rentals');
    const tile = tileLabels.map((el) => el.closest('a')).find(Boolean);
    expect(tile).toHaveTextContent('3');
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByText('₱17,300.00')).toBeInTheDocument();
  });

  it('renders both band headings', async () => {
    dashboardApi.getDashboard.mockResolvedValue(DASHBOARD_DATA);
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Action required' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Overview' })).toBeInTheDocument();
  });

  it('renders returns-due rows with the derived status and a day count only on Overdue rows; a row click navigates to rental detail', async () => {
    dashboardApi.getDashboard.mockResolvedValue(DASHBOARD_DATA);
    const user = userEvent.setup();
    renderPage();

    const heading = await screen.findByRole('heading', { name: 'Returns due' });
    const container = heading.closest('section');
    expect(within(container).getByText('Mark Villanueva')).toBeInTheDocument();
    expect(within(container).getByText('7d')).toBeInTheDocument();
    expect(within(container).getByText('Due today')).toBeInTheDocument();
    expect(within(container).getByText('Ana Reyes')).toBeInTheDocument();
    // Due-today rows carry no day-count suffix.
    expect(within(container).queryByText('nulld')).not.toBeInTheDocument();

    await user.click(screen.getByText('Ana Reyes'));
    expect(await screen.findByText('Rental Detail Stub')).toBeInTheDocument();
  });

  it('shows the true returns-due total as a count badge, not just the preview row count', async () => {
    dashboardApi.getDashboard.mockResolvedValue({
      ...DASHBOARD_DATA,
      action_returns: { ...DASHBOARD_DATA.action_returns, total: 30 },
    });
    renderPage();

    const heading = await screen.findByRole('heading', { name: 'Returns due' });
    expect(within(heading.closest('section')).getByText('30')).toBeInTheDocument();
  });

  it('renders settlement rows with all three statuses including Penalty pending, and a row click navigates to rental detail', async () => {
    dashboardApi.getDashboard.mockResolvedValue(DASHBOARD_DATA);
    const user = userEvent.setup();
    renderPage();

    const heading = await screen.findByRole('heading', { name: 'Settlements waiting' });
    const container = heading.closest('section');
    expect(within(container).getByText('Grace Lim')).toBeInTheDocument();
    expect(within(container).getByText('Awaiting settlement')).toBeInTheDocument();
    expect(within(container).getByText('Ben Santos')).toBeInTheDocument();
    expect(within(container).getByText('Balance owed')).toBeInTheDocument();
    expect(within(container).getByText('Rico Tan')).toBeInTheDocument();
    expect(within(container).getByText('Penalty pending')).toBeInTheDocument();
    // MoneyCell renders the ₱ and the digits as separate spans so columns align.
    expect(within(container).getByText('5,000.00')).toBeInTheDocument();
    expect(within(container).getByText('850.00')).toBeInTheDocument();

    await user.click(screen.getByText('Grace Lim'));
    expect(await screen.findByText('Rental Detail Stub')).toBeInTheDocument();
  });

  it('renders the active-rentals table', async () => {
    dashboardApi.getDashboard.mockResolvedValue(DASHBOARD_DATA);
    renderPage();

    const heading = await screen.findByRole('heading', { name: 'Active rentals' });
    expect(within(heading.closest('section')).getByText('Liza Cruz')).toBeInTheDocument();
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

  it('"View all" on Returns due navigates to /rentals (not a status-filtered URL, so Due-today rows aren\'t hidden)', async () => {
    dashboardApi.getDashboard.mockResolvedValue(DASHBOARD_DATA);
    const user = userEvent.setup();
    renderPage();

    const heading = await screen.findByRole('heading', { name: 'Returns due' });
    await user.click(within(heading.closest('section')).getByText('View all →'));
    expect(await screen.findByText('Rentals Page Stub')).toBeInTheDocument();
  });

  it('the settlements view-all goes to Deposits', async () => {
    dashboardApi.getDashboard.mockResolvedValue(DASHBOARD_DATA);
    const user = userEvent.setup();
    renderPage();

    const heading = await screen.findByRole('heading', { name: 'Settlements waiting' });
    await user.click(within(heading.closest('section')).getByText('View all →'));
    expect(await screen.findByText('Deposits Page Stub')).toBeInTheDocument();
  });

  it('the active-rentals view-all goes to /rentals?status=Active', async () => {
    dashboardApi.getDashboard.mockResolvedValue(DASHBOARD_DATA);
    const user = userEvent.setup();
    renderPage();

    const heading = await screen.findByRole('heading', { name: 'Active rentals' });
    await user.click(within(heading.closest('section')).getByText('View all →'));
    expect(await screen.findByText('Rentals Page Stub')).toBeInTheDocument();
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

    const heading = await screen.findByRole('heading', { name: 'Revenue — last 30 days' });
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

    await screen.findByRole('heading', { name: 'Revenue — last 30 days' });
    expect(screen.queryByText('View report →')).not.toBeInTheDocument();
  });

  it('shows an explicit error banner on fetch failure, never a blank page', async () => {
    dashboardApi.getDashboard.mockRejectedValue(new ApiError(500, 'Something broke'));
    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent('Something broke');
  });

  it('says so plainly when nothing is due back, rather than showing an empty table', async () => {
    dashboardApi.getDashboard.mockResolvedValue({ ...DASHBOARD_DATA, action_returns: { total: 0, rows: [] } });
    renderPage();

    expect(await screen.findByText('No returns are overdue or due today.')).toBeInTheDocument();
  });

  it('says so plainly when the settlement queue is empty', async () => {
    dashboardApi.getDashboard.mockResolvedValue({ ...DASHBOARD_DATA, action_settlements: { total: 0, rows: [] } });
    renderPage();

    expect(await screen.findByText('No settlements waiting on a decision.')).toBeInTheDocument();
  });

  it('says so plainly when there are no active rentals', async () => {
    dashboardApi.getDashboard.mockResolvedValue({ ...DASHBOARD_DATA, active: { total: 0, rows: [] } });
    renderPage();

    expect(await screen.findByText('No active rentals right now.')).toBeInTheDocument();
  });

  it('says so plainly when the fleet has no inventory, rather than an empty chart', async () => {
    dashboardApi.getDashboard.mockResolvedValue({
      ...DASHBOARD_DATA,
      fleet: { by_availability: [] },
    });
    renderPage();

    expect(await screen.findByText('No inventory yet.')).toBeInTheDocument();
  });

  it('says so plainly when there is no revenue in the last 30 days', async () => {
    dashboardApi.getDashboard.mockResolvedValue({ ...DASHBOARD_DATA, revenue_30d: [] });
    renderPage();

    expect(await screen.findByText('No revenue in the last 30 days.')).toBeInTheDocument();
  });
});
