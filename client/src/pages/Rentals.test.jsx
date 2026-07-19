import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Rentals from './Rentals.jsx';
import * as rentalsApi from '../api/rentals.js';

vi.mock('../api/rentals.js', () => ({
  listRentals: vi.fn(),
  listOverdueRentals: vi.fn(),
  getRentalsSummary: vi.fn(),
}));

// max_days_overdue feeds the Overdue card's secondary.
const SUMMARY = {
  by_status: [
    { status: 'Active', count: 2, total_amount: '5200.00' },
    { status: 'Returned', count: 6, total_amount: '31000.00' },
    { status: 'Overdue', count: 1, total_amount: '2400.00' },
  ],
  settlement: [
    { key: 'unsettled', count: 2, held_total: '5000.00' },
    { key: 'balance_owed', count: 1, outstanding_total: '1500.00' },
    { key: 'completed', count: 3 },
  ],
  max_days_overdue: 4,
  started_30d: [{ day: '2026-07-18', count: 2 }],
};

const ACTIVE_ROW = {
  rental_id: 1,
  customer_name: 'Ana Reyes',
  rental_date: '2026-07-15',
  expected_return_date: '2026-07-22',
  actual_return_date: null,
  status: 'Active',
  settlement_state: null,
  item_count: 2,
  total_amount: '2600.00',
  deposit_amount: '2000.00',
};

const OVERDUE_ROW = {
  rental_id: 2,
  customer_name: 'Mark Villanueva',
  rental_date: '2026-07-05',
  expected_return_date: '2026-07-12',
  actual_return_date: null,
  status: 'Overdue',
  settlement_state: null,
  item_count: 1,
  total_amount: '2400.00',
  deposit_amount: '3000.00',
  days_overdue: 3,
};

const UNSETTLED_ROW = {
  rental_id: 3,
  customer_name: 'Grace Lim',
  rental_date: '2026-07-01',
  expected_return_date: '2026-07-08',
  actual_return_date: '2026-07-08 15:00:00',
  status: 'Returned',
  settlement_state: 'unsettled',
  item_count: 1,
  total_amount: '1800.00',
  deposit_amount: '2000.00',
};

function mockLists() {
  rentalsApi.listRentals.mockImplementation(({ status, settlement, search, page = 1, pageSize = 20 } = {}) => {
    let rows = [ACTIVE_ROW, OVERDUE_ROW, UNSETTLED_ROW];
    if (status) rows = rows.filter((r) => r.status === status);
    if (settlement === 'unsettled') rows = [UNSETTLED_ROW];
    if (settlement === 'balance_owed' || settlement === 'completed') rows = [];
    if (search) rows = rows.filter((r) => r.customer_name.startsWith(search));
    return Promise.resolve({ rows, total: rows.length, page, pageSize });
  });
  rentalsApi.listOverdueRentals.mockImplementation(({ page = 1, pageSize = 20 } = {}) =>
    Promise.resolve({ rows: [OVERDUE_ROW], total: 1, page, pageSize }),
  );
}

// Same probe idiom as Penalties.test.jsx: the URL is the filter state, so
// tests assert it directly; the back button stands in for browser Back
// (MemoryRouter keeps a real history stack).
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

function renderPage(initialEntry = '/rentals') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path="/rentals" element={<Rentals />} />
      </Routes>
      <LocationProbe />
      <BackButton />
    </MemoryRouter>,
  );
}

describe('Rentals page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLists();
    rentalsApi.getRentalsSummary.mockResolvedValue(SUMMARY);
  });

  it('the All state is a summary — status and settlement cards, no table, no list fetch', async () => {
    const { container } = renderPage();

    const activeCard = await screen.findByRole('link', { name: /Active/ });
    expect(activeCard).toHaveAttribute('href', '/rentals?status=Active');
    expect(within(activeCard).getByText('2')).toBeInTheDocument();
    expect(within(activeCard).getByText('₱5,200.00 out')).toBeInTheDocument();

    const unsettledCard = screen.getByRole('link', { name: /Unsettled/ });
    expect(unsettledCard).toHaveAttribute('href', '/rentals?settlement=unsettled');
    expect(within(unsettledCard).getByText('₱5,000.00 held to settle')).toBeInTheDocument();

    const balanceCard = screen.getByRole('link', { name: /Balance owed/ });
    expect(balanceCard).toHaveAttribute('href', '/rentals?settlement=balance_owed');
    expect(within(balanceCard).getByText('₱1,500.00 still owed')).toBeInTheDocument();

    expect(screen.getByRole('link', { name: /Completed/ })).toHaveAttribute('href', '/rentals?settlement=completed');

    expect(container.querySelector('table')).not.toBeInTheDocument();
    expect(rentalsApi.listRentals).not.toHaveBeenCalled();
    expect(rentalsApi.listOverdueRentals).not.toHaveBeenCalled();
  });

  it('the Overdue card alarms and carries the worst day-count', async () => {
    renderPage();
    const overdueCard = await screen.findByRole('link', { name: /Overdue/ });
    expect(overdueCard).toHaveAttribute('href', '/rentals?status=Overdue');
    expect(within(overdueCard).getByText('1')).toHaveClass('text-red-600');
    expect(within(overdueCard).getByText('worst is 4d late')).toBeInTheDocument();
  });

  it('exactly the five lifecycle/settlement cards render — Reserved and Cancelled are gone', async () => {
    renderPage();
    await screen.findByRole('link', { name: /Active/ });
    expect(screen.getAllByRole('link')).toHaveLength(5);
    expect(screen.queryByText('Reserved')).not.toBeInTheDocument();
    expect(screen.queryByText('Cancelled')).not.toBeInTheDocument();
  });

  it('clicking the Unsettled card opens the settlement-filtered table — only then is the list fetched', async () => {
    const user = userEvent.setup();
    const { container } = renderPage();

    await user.click(await screen.findByRole('link', { name: /Unsettled/ }));

    expect(await screen.findByText('Grace Lim')).toBeInTheDocument();
    const table = container.querySelector('table');
    expect(table).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/rentals?settlement=unsettled');
    expect(rentalsApi.listRentals).toHaveBeenCalledWith(
      expect.objectContaining({ settlement: 'unsettled', status: undefined }),
    );
    // The row's badge wears the derived settlement state, not the stored
    // "Returned" — same vocabulary as the card that opened this view.
    expect(within(table).getByText('Unsettled')).toBeInTheDocument();
    expect(within(table).queryByText('Returned')).not.toBeInTheDocument();
  });

  it('the Overdue view still rides the dedicated overdue endpoint and shows day counts', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('link', { name: /Active/ });

    await user.click(screen.getByRole('button', { name: 'Overdue' }));

    expect(await screen.findByText('Mark Villanueva')).toBeInTheDocument();
    expect(screen.getByText('3d')).toBeInTheDocument();
    expect(rentalsApi.listOverdueRentals).toHaveBeenCalled();
    expect(rentalsApi.listRentals).not.toHaveBeenCalled();
  });

  it('browser Back from a filtered table returns to the summary', async () => {
    const user = userEvent.setup();
    const { container } = renderPage();

    await user.click(await screen.findByRole('link', { name: /Active/ }));
    await screen.findByText('Ana Reyes');

    await user.click(screen.getByRole('button', { name: 'back-probe' }));

    expect(await screen.findByRole('link', { name: /Unsettled/ })).toBeInTheDocument();
    expect(container.querySelector('table')).not.toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(/\/rentals$/);
  });

  it('a ?status= deep link renders the table directly and never fetches the summary', async () => {
    const { container } = renderPage('/rentals?status=Active');

    expect(await screen.findByText('Ana Reyes')).toBeInTheDocument();
    expect(container.querySelector('table')).toBeInTheDocument();
    expect(rentalsApi.getRentalsSummary).not.toHaveBeenCalled();
    expect(rentalsApi.listRentals).toHaveBeenCalledWith(expect.objectContaining({ status: 'Active' }));
  });

  it('?status=Returned (no pill anymore) still works as a deep link, rows badged by settlement state', async () => {
    const { container } = renderPage('/rentals?status=Returned');
    expect(await screen.findByText('Grace Lim')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Returned' })).toBeInTheDocument();
    expect(rentalsApi.listRentals).toHaveBeenCalledWith(expect.objectContaining({ status: 'Returned' }));
    expect(within(container.querySelector('table')).getByText('Unsettled')).toBeInTheDocument();
  });

  it('a ?search= deep link (no status) shows the flat All-results table, not the summary', async () => {
    renderPage('/rentals?search=Mark');
    expect(await screen.findByText('Mark Villanueva')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'All results' })).toBeInTheDocument();
    expect(rentalsApi.getRentalsSummary).not.toHaveBeenCalled();
    expect(rentalsApi.listRentals).toHaveBeenCalledWith(expect.objectContaining({ search: 'Mark' }));
  });

  it('typing a search from the summary drops to the results table after the debounce', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('link', { name: /Active/ });

    await user.type(screen.getByLabelText('Search rentals'), 'Ana');

    expect(await screen.findByText('Ana Reyes', undefined, { timeout: 2000 })).toBeInTheDocument();
    expect(rentalsApi.listRentals).toHaveBeenCalledWith(expect.objectContaining({ search: 'Ana' }));
    expect(screen.getByRole('heading', { name: 'All results' })).toBeInTheDocument();
  });

  it('a summary fetch failure shows the banner, never a blank page', async () => {
    rentalsApi.getRentalsSummary.mockRejectedValue(new Error('boom'));
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the summary. Please try again.');
  });
});
