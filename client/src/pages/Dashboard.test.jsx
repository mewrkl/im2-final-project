import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Dashboard from './Dashboard.jsx';
import * as dashboardApi from '../api/dashboard.js';
import { ApiError } from '../api/client.js';

vi.mock('../api/dashboard.js', () => ({
  getDashboard: vi.fn(),
}));

function DetailStub() {
  return <div>Rental Detail Stub</div>;
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/rentals/:id" element={<DetailStub />} />
      </Routes>
    </MemoryRouter>,
  );
}

// The four deposit_amounts below (3000 + 5000 + 4300 + 5000) are chosen to sum
// to held_deposit_total, because that is the property this screen exists to
// show: every Held peso is on a rental that is either still out (active/
// due_today/overdue) or back and unsettled (awaiting_settlement), so the
// Deposit column accounts for the tile exactly.
const DASHBOARD_DATA = {
  stats: {
    active_rentals: 3,
    overdue_rentals: 1,
    available_units: 12,
    held_deposit_total: '17300.00',
    outstanding_balances: 2,
  },
  active: [
    { rental_id: 9, customer_name: 'Liza Cruz', expected_return_date: '2026-07-15', status: 'Active', item_count: 1, total_amount: '1400.00', deposit_amount: '3000.00' },
  ],
  due_today: [
    { rental_id: 5, customer_name: 'Ana Reyes', expected_return_date: '2026-07-08', status: 'Active', item_count: 2, total_amount: '2400.00', deposit_amount: '5000.00' },
  ],
  overdue: [
    {
      rental_id: 2,
      customer_name: 'Mark Villanueva',
      expected_return_date: '2026-07-01',
      status: 'Overdue',
      days_overdue: 7,
      item_count: 1,
      total_amount: '3200.00',
      deposit_amount: '4300.00',
    },
  ],
  awaiting_settlement: [
    { rental_id: 7, customer_name: 'Grace Lim', status: 'Returned', actual_return_date: '2026-07-10', deposit_amount: '5000.00' },
  ],
  outstanding: [
    { rental_id: 11, customer_name: 'Ben Santos', uncovered_amount: '850.00' },
  ],
};

describe('Dashboard page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows a spinner while loading', () => {
    dashboardApi.getDashboard.mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
  });

  it('renders stat tiles and rows from the mocked response; a row click navigates to rental detail', async () => {
    dashboardApi.getDashboard.mockResolvedValue(DASHBOARD_DATA);
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText('3')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByText('₱17,300.00')).toBeInTheDocument();
    expect(screen.getByText('Liza Cruz')).toBeInTheDocument();
    expect(screen.getByText('Ana Reyes')).toBeInTheDocument();
    expect(screen.getByText('Mark Villanueva')).toBeInTheDocument();

    await user.click(screen.getByText('Ana Reyes'));
    expect(await screen.findByText('Rental Detail Stub')).toBeInTheDocument();
  });

  it('stat tiles show a caption and are clickable to a filtered route', async () => {
    dashboardApi.getDashboard.mockResolvedValue(DASHBOARD_DATA);
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText('Units ready to rent out now')).toBeInTheDocument();
    // Not "across active rentals": the tile sums every Held deposit, including
    // those on rentals already returned and awaiting settlement.
    expect(screen.getByText('Cash held on rentals not yet settled')).toBeInTheDocument();

    const availableTile = screen.getByText('Available units').closest('a');
    expect(availableTile).toHaveAttribute('href', '/inventory?availability=Available');
  });

  it('renders the Outstanding balances tile from stats.outstanding_balances and deep-links to the balance-owed filter', async () => {
    dashboardApi.getDashboard.mockResolvedValue(DASHBOARD_DATA);
    renderPage();

    expect(await screen.findByText('Outstanding balances')).toBeInTheDocument();
    const tile = screen.getByText('Outstanding balances').closest('a');
    expect(tile).toHaveAttribute('href', '/deposits?uncovered=Outstanding');
    expect(within(tile).getByText('2')).toBeInTheDocument();
  });

  it('the Outstanding balances tile is not alert-toned when the count is zero', async () => {
    dashboardApi.getDashboard.mockResolvedValue({
      ...DASHBOARD_DATA,
      stats: { ...DASHBOARD_DATA.stats, outstanding_balances: 0 },
    });
    renderPage();

    const tile = await screen.findByText('Outstanding balances');
    const valueEl = tile.closest('a').querySelector('p.mt-1');
    expect(valueEl).not.toHaveClass('text-red-600');
  });

  it('shows an explicit error banner on fetch failure, never a blank page', async () => {
    dashboardApi.getDashboard.mockRejectedValue(new ApiError(500, 'Something broke'));
    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent('Something broke');
  });

  it('lists returned-but-unsettled rentals under Awaiting settlement, with the deposit still held', async () => {
    dashboardApi.getDashboard.mockResolvedValue(DASHBOARD_DATA);
    renderPage();

    await screen.findByText('Grace Lim');
    const section = screen.getByRole('heading', { name: 'Awaiting settlement' }).closest('div');
    expect(within(section).getByText('Grace Lim')).toBeInTheDocument();
    // MoneyCell renders the ₱ and the digits as separate spans so columns
    // align, so match the formatted amount rather than the whole string.
    expect(within(section).getByText('5,000.00')).toBeInTheDocument();
  });

  it('every rental table carries a Deposit column, so the held total can be read row by row', async () => {
    dashboardApi.getDashboard.mockResolvedValue(DASHBOARD_DATA);
    renderPage();

    await screen.findByText('Liza Cruz');
    // Amounts without the ₱: MoneyCell puts the symbol in its own span.
    for (const [heading, deposit] of [
      ['Active rentals', '3,000.00'],
      ['Due today', '5,000.00'],
      ['Overdue', '4,300.00'],
    ]) {
      const section = screen.getByRole('heading', { name: heading }).closest('div');
      expect(within(section).getByText('Deposit')).toBeInTheDocument();
      expect(within(section).getByText(deposit)).toBeInTheDocument();
    }
  });

  it('a cancelled rental awaiting settlement reads as cancelled rather than as a blank return date', async () => {
    dashboardApi.getDashboard.mockResolvedValue({
      ...DASHBOARD_DATA,
      awaiting_settlement: [
        { rental_id: 30, customer_name: 'Noel Diaz', status: 'Cancelled', actual_return_date: null, deposit_amount: '2000.00' },
      ],
    });
    renderPage();

    await screen.findByText('Noel Diaz');
    const section = screen.getByRole('heading', { name: 'Awaiting settlement' }).closest('div');
    expect(within(section).getByText('— cancelled')).toBeInTheDocument();
  });

  it('says so plainly when nothing is awaiting settlement, rather than showing an empty table', async () => {
    dashboardApi.getDashboard.mockResolvedValue({ ...DASHBOARD_DATA, awaiting_settlement: [] });
    renderPage();

    expect(await screen.findByText("Every returned rental's deposit has been settled.")).toBeInTheDocument();
  });

  it('a rental due today appears only in the Due today table, not in Active rentals', async () => {
    dashboardApi.getDashboard.mockResolvedValue({
      ...DASHBOARD_DATA,
      active: [
        ...DASHBOARD_DATA.active,
        { rental_id: 5, customer_name: 'Ana Reyes', expected_return_date: '2026-07-08', status: 'Active', item_count: 2, total_amount: '2400.00' },
      ],
    });
    renderPage();

    await screen.findByText('Liza Cruz');
    const activeSection = screen.getByRole('heading', { name: 'Active rentals' }).closest('div');
    const dueTodaySection = screen.getByRole('heading', { name: 'Due today' }).closest('div');

    expect(within(dueTodaySection).getByText('Ana Reyes')).toBeInTheDocument();
    expect(within(activeSection).queryByText('Ana Reyes')).not.toBeInTheDocument();
  });
});
