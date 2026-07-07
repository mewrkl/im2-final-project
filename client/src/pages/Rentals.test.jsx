import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Rentals from './Rentals.jsx';
import * as rentalsApi from '../api/rentals.js';
import { EnumsContext } from '../context/EnumsContext.jsx';

vi.mock('../api/rentals.js', () => ({
  listRentals: vi.fn(),
  listOverdueRentals: vi.fn(),
  getRental: vi.fn(),
}));

const ENUMS = {
  rentalStatus: ['Reserved', 'Active', 'Returned', 'Overdue', 'Cancelled'],
};

const ALL_ROWS = [
  {
    rental_id: 1,
    customer_id: 1,
    customer_name: 'Ana Reyes',
    rental_date: '2026-07-05 09:00:00',
    expected_return_date: '2026-07-10',
    actual_return_date: null,
    status: 'Active',
    total_amount: '6000.00',
    item_count: 1,
  },
];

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

function renderPage() {
  return render(
    <MemoryRouter>
      <EnumsContext.Provider value={ENUMS}>
        <Rentals />
      </EnumsContext.Provider>
    </MemoryRouter>,
  );
}

describe('Rentals page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    rentalsApi.listRentals.mockResolvedValue(ALL_ROWS);
    rentalsApi.listOverdueRentals.mockResolvedValue(OVERDUE_ROWS);
  });

  it('renders mocked list rows on the All tab', async () => {
    renderPage();
    expect(await screen.findByText('Ana Reyes')).toBeInTheDocument();
    expect(rentalsApi.listRentals).toHaveBeenCalledWith({ status: undefined });
  });

  it('switching to the Overdue tab calls the overdue API and shows the days-overdue column', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Ana Reyes');

    await user.click(screen.getByRole('button', { name: 'Overdue' }));

    expect(await screen.findByText('Mark Villanueva')).toBeInTheDocument();
    expect(rentalsApi.listOverdueRentals).toHaveBeenCalled();
    expect(screen.getByText('Days overdue')).toBeInTheDocument();
    expect(screen.getByText('10')).toBeInTheDocument();
  });

  it('status filter change re-queries with the param', async () => {
    renderPage();
    await screen.findByText('Ana Reyes');

    const statusSelect = screen.getByLabelText('Status');
    await userEvent.selectOptions(statusSelect, 'Returned');

    expect(rentalsApi.listRentals).toHaveBeenLastCalledWith({ status: 'Returned' });
  });
});
