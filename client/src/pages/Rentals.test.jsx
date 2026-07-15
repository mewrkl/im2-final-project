import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Rentals from './Rentals.jsx';
import * as rentalsApi from '../api/rentals.js';
import { EnumsContext } from '../context/EnumsContext.jsx';

// Renders the router's current path+search so URL round-trip assertions
// (write-back on filter change) can read it without reaching into history
// internals.
function LocationDisplay() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname + location.search}</div>;
}

vi.mock('../api/rentals.js', () => ({
  listRentals: vi.fn(),
  listOverdueRentals: vi.fn(),
  getRental: vi.fn(),
}));

const ENUMS = {
  rentalStatus: ['Reserved', 'Active', 'Returned', 'Overdue', 'Cancelled'],
};

const ACTIVE_ROW = {
  rental_id: 1,
  customer_id: 1,
  customer_name: 'Ana Reyes',
  rental_date: '2026-07-05 09:00:00',
  expected_return_date: '2026-07-10',
  actual_return_date: null,
  status: 'Active',
  total_amount: '6000.00',
  item_count: 1,
};

const RETURNED_ROW = {
  rental_id: 3,
  customer_id: 3,
  customer_name: 'Liza Tan',
  rental_date: '2026-06-01 09:00:00',
  expected_return_date: '2026-06-05',
  actual_return_date: '2026-06-05 10:00:00',
  status: 'Returned',
  total_amount: '4000.00',
  item_count: 1,
};

const OVERDUE_ROWS = [
  {
    rental_id: 2,
    customer_id: 2,
    customer_name: 'Mark Villanueva',
    rental_date: '2026-06-20 10:00:00',
    expected_return_date: '2026-06-27',
    actual_return_date: null,
    status: 'Overdue',
    total_amount: '12950.00',
    item_count: 2,
    days_overdue: 10,
  },
];

// The real server filters by `status`; the page issues one listRentals()
// call per grouped section in the All view (Active full, Returned preview)
// plus the dedicated overdue endpoint. This fixture filters by status the
// way the real API would so each section renders only its own rows.
function mockListRentals() {
  rentalsApi.listRentals.mockImplementation(({ status, page = 1, pageSize = 20 } = {}) => {
    const all = [ACTIVE_ROW, RETURNED_ROW];
    const rows = status ? all.filter((r) => r.status === status) : all;
    return Promise.resolve({ rows, total: rows.length, page, pageSize });
  });
}

function renderPage(initialEntries = ['/rentals']) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <EnumsContext.Provider value={ENUMS}>
        <Rentals />
      </EnumsContext.Provider>
    </MemoryRouter>,
  );
}

describe('Rentals page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListRentals();
    rentalsApi.listOverdueRentals.mockResolvedValue({ rows: OVERDUE_ROWS, total: OVERDUE_ROWS.length, page: 1, pageSize: 100 });
  });

  it('All view shows stacked Active/Overdue/Returned sections', async () => {
    renderPage();
    expect(await screen.findByText('Ana Reyes')).toBeInTheDocument();
    expect(await screen.findByText('Mark Villanueva')).toBeInTheDocument();
    expect(await screen.findByText('Liza Tan')).toBeInTheDocument();

    expect(screen.getByRole('heading', { name: 'Active' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Overdue' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Returned' })).toBeInTheDocument();
    // days_overdue now renders inside the shared Status cell, not a
    // dedicated column — scoped to the row since "10d" is otherwise opaque.
    const overdueRow = screen.getByText('Mark Villanueva').closest('tr');
    expect(within(overdueRow).getByText('10d')).toBeInTheDocument();
  });

  it('clicking "View all" on Returned switches the filter to a single paginated Returned table', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Liza Tan');

    rentalsApi.listRentals.mockClear();
    await user.click(screen.getByRole('button', { name: 'View all →' }));

    expect(await screen.findByText('Liza Tan')).toBeInTheDocument();
    expect(screen.queryByText('Ana Reyes')).not.toBeInTheDocument();
    expect(rentalsApi.listRentals).toHaveBeenCalledWith(expect.objectContaining({ status: 'Returned' }));
  });

  it('clicking the Active pill shows a single paginated Active table', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Ana Reyes');

    await user.click(screen.getByRole('button', { name: 'Active' }));

    expect(await screen.findByText('Ana Reyes')).toBeInTheDocument();
    expect(screen.queryByText('Liza Tan')).not.toBeInTheDocument();
  });

  it('?status=Overdue deep-link pre-selects the Overdue filter and shows days_overdue', async () => {
    renderPage(['/rentals?status=Overdue']);

    expect(await screen.findByText('Mark Villanueva')).toBeInTheDocument();
    // days_overdue renders inside the shared Status cell as "10d"; scoped to
    // the row since a bare "10" would also match the rows-per-page select's
    // <option value="10">.
    const row = screen.getByText('Mark Villanueva').closest('tr');
    expect(within(row).getByText('10d')).toBeInTheDocument();
    expect(rentalsApi.listOverdueRentals).toHaveBeenCalled();
  });

  it('?status=Active deep-link pre-selects the Active filter', async () => {
    renderPage(['/rentals?status=Active']);

    expect(await screen.findByText('Ana Reyes')).toBeInTheDocument();
    expect(rentalsApi.listRentals).toHaveBeenCalledWith(expect.objectContaining({ status: 'Active' }));
  });

  it('clicking a filter pill writes ?status= to the URL, and returning to All removes it', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/rentals']}>
        <EnumsContext.Provider value={ENUMS}>
          <Rentals />
        </EnumsContext.Provider>
        <LocationDisplay />
      </MemoryRouter>,
    );
    await screen.findByText('Ana Reyes');
    expect(screen.getByTestId('location')).toHaveTextContent('/rentals');

    await user.click(screen.getByRole('button', { name: 'Active' }));
    expect(await screen.findByTestId('location')).toHaveTextContent('/rentals?status=Active');

    await user.click(screen.getByRole('button', { name: 'All' }));
    expect(await screen.findByTestId('location')).toHaveTextContent('/rentals');
    expect(screen.getByTestId('location')).not.toHaveTextContent('status=');
  });
});
