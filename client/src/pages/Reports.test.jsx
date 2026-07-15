import { cloneElement } from 'react';
import { render, screen, within, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Reports, { defaultDateRange } from './Reports.jsx';
import { todayIso } from '../lib/format.js';
import * as reportsApi from '../api/reports.js';
import * as customersApi from '../api/customers.js';
import * as categoriesApi from '../api/categories.js';
import * as inventoryApi from '../api/inventory.js';
import * as settingsApi from '../api/settings.js';

// ResponsiveContainer measures via ResizeObserver, which reports zero size
// in jsdom and never renders its children. Replace it with a fixed-size
// pass-through so the charts underneath render for smoke assertions.
vi.mock('recharts', async () => {
  const actual = await vi.importActual('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }) => cloneElement(children, { width: 400, height: 300 }),
  };
});

vi.mock('../api/reports.js', () => ({
  rentalHistory: vi.fn(),
  equipmentUtilization: vi.fn(),
  depositSummary: vi.fn(),
  maintenanceCost: vi.fn(),
  penaltyCollection: vi.fn(),
}));

vi.mock('../api/customers.js', () => ({ listCustomers: vi.fn() }));
vi.mock('../api/categories.js', () => ({ listCategories: vi.fn() }));
vi.mock('../api/inventory.js', () => ({ listInventory: vi.fn() }));
vi.mock('../api/settings.js', () => ({ getSettings: vi.fn() }));

const RENTAL_ROWS = [
  {
    rental_id: 10,
    customer_name: 'Doe, Jane',
    staff_name: 'Juan Cruz',
    rental_date: '2026-06-01',
    expected_return_date: '2026-06-05',
    actual_return_date: null,
    expected_duration_days: 4,
    status: 'Active',
    total_amount: '800.00',
    deposit_status: null,
    deposit_amount: null,
    deposit_refund_amount: null,
  },
];

const UTILIZATION_DATA = {
  perCategory: [{ category: 'Cameras', revenue: '1200.00' }],
  perUnit: [
    { serial_number: 'NK-Z6M3-003', model: 'Z6 III', category: 'Cameras', times_rented: 3, revenue: '1200.00' },
    { serial_number: 'ZERO-001', model: 'Idle Lens', category: 'Lenses', times_rented: 0, revenue: '0.00' },
  ],
};

const DEPOSIT_ROWS = [
  { status: 'Held', deposit_count: 2, total_held_amount: '3000.00', total_refunded_amount: '0.00', total_retained_amount: '0.00', total_uncovered_amount: '0.00', still_outstanding_amount: '0.00' },
  { status: 'Full Refund', deposit_count: 1, total_held_amount: '0.00', total_refunded_amount: '1500.00', total_retained_amount: '0.00', total_uncovered_amount: '0.00', still_outstanding_amount: '0.00' },
  // A Forfeited deposit that still left a balance owed — the case the two new
  // columns exist for.
  { status: 'Forfeited', deposit_count: 1, total_held_amount: '5000.00', total_refunded_amount: '0.00', total_retained_amount: '5000.00', total_uncovered_amount: '1500.00', still_outstanding_amount: '1500.00' },
];

const MAINTENANCE_DATA = {
  perCategory: [{ category: 'Cameras', total_cost: '800.00' }],
  perUnit: [{ serial_number: 'NK-Z6M3-003', model: 'Z6 III', category: 'Cameras', log_count: 1, total_cost: '800.00' }],
};

const PENALTY_DATA = {
  rollup: [
    { status: 'Pending', resolution_method: null, penalty_count: 2, total_penalty_amount: '400.00' },
    { status: 'Resolved', resolution_method: 'Charged to deposit', penalty_count: 1, total_penalty_amount: '100.00' },
  ],
  detail: [
    {
      penalty_id: 1,
      rental_id: 10,
      customer_name: 'Doe, Jane',
      days_overdue: 2,
      daily_penalty_rate: '100.00',
      penalty_amount: '200.00',
      status: 'Pending',
      resolution_method: null,
      assessed_at: '2026-06-10 10:00:00',
    },
  ],
};

function renderPage(initialEntries = ['/reports']) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <Reports />
    </MemoryRouter>,
  );
}

describe('defaultDateRange', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 6, 8)); // local calendar: July 8, 2026
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns a 90-day span as YYYY-MM-DD strings computed on the local calendar', () => {
    const { start, end } = defaultDateRange();
    expect(end).toBe('2026-07-08');
    expect(start).toBe('2026-04-09');
    expect(start < end).toBe(true);
  });
});

describe('Reports page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    reportsApi.rentalHistory.mockResolvedValue(RENTAL_ROWS);
    reportsApi.equipmentUtilization.mockResolvedValue(UTILIZATION_DATA);
    reportsApi.depositSummary.mockResolvedValue(DEPOSIT_ROWS);
    reportsApi.maintenanceCost.mockResolvedValue(MAINTENANCE_DATA);
    reportsApi.penaltyCollection.mockResolvedValue(PENALTY_DATA);
    customersApi.listCustomers.mockResolvedValue({
      rows: [{ customer_id: 5, first_name: 'Jane', last_name: 'Doe' }],
      total: 1,
      page: 1,
      pageSize: 100,
    });
    categoriesApi.listCategories.mockResolvedValue([{ category_id: 2, name: 'Cameras' }]);
    inventoryApi.listInventory.mockResolvedValue({
      rows: [{ inventory_id: 9, serial_number: 'NK-Z6M3-003', brand: 'Nikon', model: 'Z6 III' }],
      total: 1,
      page: 1,
      pageSize: 100,
    });
    settingsApi.getSettings.mockResolvedValue({
      shop_name: 'GGF Rentals',
      shop_address: '123 Rizal St., Manila',
      shop_phone: '0917-000-0000',
    });
  });

  it('renders all 5 tabs and defaults to Rental History', async () => {
    renderPage();
    await screen.findAllByText('Doe, Jane');
    ['Rental History', 'Equipment Utilization', 'Deposit Summary', 'Maintenance Cost', 'Penalty Collection'].forEach((label) => {
      expect(screen.getByRole('tab', { name: label })).toBeInTheDocument();
    });
    expect(reportsApi.rentalHistory).toHaveBeenCalled();
  });

  it('exposes tab semantics: a tablist container with aria-selected marking the active tab', async () => {
    renderPage();
    await screen.findAllByText('Doe, Jane');

    expect(screen.getByRole('tablist')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Rental History' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Equipment Utilization' })).toHaveAttribute('aria-selected', 'false');
  });

  it('switching tabs calls the matching api function and hides the extra filters', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByText('Doe, Jane');
    expect(screen.getByLabelText('Customer')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Equipment Utilization' }));
    await waitFor(() => expect(reportsApi.equipmentUtilization).toHaveBeenCalled());
    expect(screen.queryByLabelText('Customer')).not.toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Deposit Summary' }));
    await waitFor(() => expect(reportsApi.depositSummary).toHaveBeenCalled());

    await user.click(screen.getByRole('tab', { name: 'Maintenance Cost' }));
    await waitFor(() => expect(reportsApi.maintenanceCost).toHaveBeenCalled());

    await user.click(screen.getByRole('tab', { name: 'Penalty Collection' }));
    await waitFor(() => expect(reportsApi.penaltyCollection).toHaveBeenCalled());
  });

  it('rental-history extra filters reach the api call only after Apply', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByText('Doe, Jane');
    reportsApi.rentalHistory.mockClear();

    await user.selectOptions(screen.getByLabelText('Customer'), '5');
    await user.selectOptions(screen.getByLabelText('Category'), '2');
    await user.selectOptions(screen.getByLabelText('Unit'), '9');

    expect(reportsApi.rentalHistory).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Apply' }));

    await waitFor(() =>
      expect(reportsApi.rentalHistory).toHaveBeenCalledWith(
        expect.objectContaining({ customer: '5', category: '2', unit: '9' }),
      ),
    );
  });

  it('start > end disables Apply, shows an inline message, and fires no fetch', async () => {
    renderPage();
    await screen.findAllByText('Doe, Jane');
    reportsApi.rentalHistory.mockClear();

    const [startInput, endInput] = screen.getAllByDisplayValue(/\d{4}-\d{2}-\d{2}/).slice(0, 2);
    await userEvent.clear(endInput);
    await userEvent.type(endInput, '2020-01-01');

    expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled();
    expect(screen.getByRole('alert', { name: '' }) || screen.getByText(/on or before/i)).toBeInTheDocument();
    expect(reportsApi.rentalHistory).not.toHaveBeenCalled();
    void startInput;
  });

  it('renders a zero-activity utilization row and the deposit-summary rows (per-shape smoke test)', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByText('Doe, Jane');

    await user.click(screen.getByRole('tab', { name: 'Equipment Utilization' }));
    expect(await screen.findByText('ZERO-001')).toBeInTheDocument();
    expect(screen.getAllByText('Cameras').length).toBeGreaterThan(0);

    await user.click(screen.getByRole('tab', { name: 'Deposit Summary' }));
    expect((await screen.findAllByText('Held')).length).toBeGreaterThan(0);
    expect(screen.getByText('Full Refund')).toBeInTheDocument();
  });

  it('renders the penalty rollup/detail shape with a NULL resolution_method as an em dash', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByText('Doe, Jane');

    await user.click(screen.getByRole('tab', { name: 'Penalty Collection' }));
    await screen.findByText('#1');
    const dashes = screen.getAllByText('—');
    expect(dashes.length).toBeGreaterThan(0);
    expect(screen.getByText('Charged to deposit')).toBeInTheDocument();
  });

  it('a rejected fetch shows the error banner while the filter bar stays present', async () => {
    reportsApi.rentalHistory.mockRejectedValue(new Error('boom'));
    renderPage();

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Start date/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^End date/)).toBeInTheDocument();
  });

  it('restores tab and filters from the URL search params on mount', async () => {
    renderPage(['/reports?tab=utilization&start=2026-01-01&end=2026-02-01']);
    await waitFor(() =>
      expect(reportsApi.equipmentUtilization).toHaveBeenCalledWith({ start: '2026-01-01', end: '2026-02-01' }),
    );
    expect(reportsApi.rentalHistory).not.toHaveBeenCalled();
  });

  it('a slow rental-history response that resolves after the user has switched tabs is discarded, not painted', async () => {
    let resolveRentalHistory;
    reportsApi.rentalHistory.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRentalHistory = resolve;
        }),
    );
    reportsApi.equipmentUtilization.mockResolvedValue(UTILIZATION_DATA);

    const user = userEvent.setup();
    renderPage();

    // The default tab's (rental-history) fetch is in flight and never
    // resolves yet — this is the slow request in the race.
    await waitFor(() => expect(reportsApi.rentalHistory).toHaveBeenCalled());

    // The user switches to a fast tab before the slow one lands.
    await user.click(screen.getByRole('tab', { name: 'Equipment Utilization' }));
    expect(await screen.findByText('ZERO-001')).toBeInTheDocument();

    // Now the stale rental-history request finally resolves. Without a
    // staleness guard this overwrites `data` with an array, and
    // UtilizationView crashes destructuring `.perUnit` off it.
    await act(async () => {
      resolveRentalHistory(RENTAL_ROWS);
      await Promise.resolve();
      await Promise.resolve();
    });

    // Still showing the utilization view, untouched by the late payload.
    expect(screen.getByText('ZERO-001')).toBeInTheDocument();
    expect(screen.queryByText('Doe, Jane')).not.toBeInTheDocument();
  });

  it('Download CSV is disabled with no data and triggers a download once rows load', async () => {
    const createObjectURL = vi.fn().mockReturnValue('blob:mock-url');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    const user = userEvent.setup();
    renderPage();

    expect(screen.getByRole('button', { name: 'Download CSV' })).toBeDisabled();

    await screen.findAllByText('Doe, Jane');
    expect(screen.getByRole('button', { name: 'Download CSV' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Download CSV' }));
    expect(createObjectURL).toHaveBeenCalled();
    expect(clickSpy).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalled();

    vi.unstubAllGlobals();
  });

  it('Print report is disabled until data loads, then calls window.print()', async () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});

    const user = userEvent.setup();
    renderPage();

    expect(screen.getByRole('button', { name: 'Print report' })).toBeDisabled();

    await screen.findAllByText('Doe, Jane');
    expect(screen.getByRole('button', { name: 'Print report' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Print report' }));
    expect(printSpy).toHaveBeenCalledTimes(1);

    printSpy.mockRestore();
  });

  it('start and end date inputs carry a max of today, so a future range cannot be picked', async () => {
    renderPage();
    await screen.findAllByText('Doe, Jane');

    expect(screen.getByLabelText(/^Start date/)).toHaveAttribute('max', todayIso());
    expect(screen.getByLabelText(/^End date/)).toHaveAttribute('max', todayIso());
  });
});
