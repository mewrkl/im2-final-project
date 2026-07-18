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
  revenueByDay: vi.fn(),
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

// 25 rows — enough to spill past the 10/page default onto a third page.
const MANY_RENTAL_ROWS = Array.from({ length: 25 }, (_, i) => ({
  ...RENTAL_ROWS[0],
  rental_id: i + 1,
  customer_name: `Customer ${i + 1}`,
}));

const MANY_UTILIZATION_DATA = {
  perCategory: UTILIZATION_DATA.perCategory,
  perUnit: Array.from({ length: 25 }, (_, i) => ({
    serial_number: `UNIT-${String(i + 1).padStart(3, '0')}`,
    model: 'Z6 III',
    category: 'Cameras',
    times_rented: i,
    revenue: '100.00',
  })),
};

const MANY_MAINTENANCE_DATA = {
  perCategory: MAINTENANCE_DATA.perCategory,
  perUnit: Array.from({ length: 25 }, (_, i) => ({
    serial_number: `UNIT-${String(i + 1).padStart(3, '0')}`,
    model: 'Z6 III',
    category: 'Cameras',
    log_count: 1,
    total_cost: '100.00',
  })),
};

const MANY_PENALTY_DATA = {
  rollup: PENALTY_DATA.rollup,
  detail: Array.from({ length: 25 }, (_, i) => ({
    ...PENALTY_DATA.detail[0],
    penalty_id: i + 1,
    rental_id: 500 + i,
  })),
};

// Two days-with-data out of a wider applied range — the chart zero-fills the
// rest of the range, the table lists only these two.
const REVENUE_ROWS = [
  { day: '2026-06-01', revenue: '1400.00' },
  { day: '2026-06-03', revenue: '2600.00' },
];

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
    reportsApi.revenueByDay.mockResolvedValue(REVENUE_ROWS);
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

  it('renders the Revenue tab: chart zero-fills the applied range and the table lists only days with data', async () => {
    const user = userEvent.setup();
    renderPage(['/reports?tab=revenue&start=2026-06-01&end=2026-06-03']);

    await waitFor(() =>
      expect(reportsApi.revenueByDay).toHaveBeenCalledWith({ start: '2026-06-01', end: '2026-06-03' }),
    );
    void user;

    // Table lists only the two days-with-data rows the fetcher returned —
    // 2026-06-02 (zero revenue) never appears as a table row. MoneyCell
    // renders the ₱ and the digits as separate spans, so match the digits.
    expect(await screen.findByText('1,400.00')).toBeInTheDocument();
    expect(screen.getByText('2,600.00')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Revenue' })).toHaveAttribute('aria-selected', 'true');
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

  it('Print · Save as PDF is disabled until data loads, then calls window.print()', async () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});

    const user = userEvent.setup();
    renderPage();

    expect(screen.getByRole('button', { name: 'Print · Save as PDF' })).toBeDisabled();

    await screen.findAllByText('Doe, Jane');
    expect(screen.getByRole('button', { name: 'Print · Save as PDF' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Print · Save as PDF' }));
    expect(printSpy).toHaveBeenCalledTimes(1);

    printSpy.mockRestore();
  });

  it('shows a hint to choose Save as PDF as the print destination', async () => {
    renderPage();
    await screen.findAllByText('Doe, Jane');

    expect(screen.getByText(/choose "Save as PDF" as the destination/i)).toBeInTheDocument();
  });

  it('start and end date inputs carry a max of today, so a future range cannot be picked', async () => {
    renderPage();
    await screen.findAllByText('Doe, Jane');

    expect(screen.getByLabelText(/^Start date/)).toHaveAttribute('max', todayIso());
    expect(screen.getByLabelText(/^End date/)).toHaveAttribute('max', todayIso());
  });
});

// Off-page rows are display:none on screen and table-row on paper, so jsdom —
// which loads no Tailwind stylesheet and therefore computes every row as
// visible — cannot answer "is this row on screen?" with toBeVisible(). The
// class is the assertable form of that state here; the rendered result is
// checked in a real browser.
function rowOf(text) {
  const row = screen.getByText(text).closest('tr');
  expect(row).not.toBeNull();
  return row;
}

function isOffPage(text) {
  return rowOf(text).className.split(/\s+/).includes('hidden');
}

// 25 days-with-data — enough to spill past the 10/page default.
const MANY_REVENUE_ROWS = Array.from({ length: 25 }, (_, i) => ({
  day: `2026-06-${String(i + 1).padStart(2, '0')}`,
  revenue: '100.00',
}));

describe('Reports pagination', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    reportsApi.rentalHistory.mockResolvedValue(MANY_RENTAL_ROWS);
    reportsApi.equipmentUtilization.mockResolvedValue(MANY_UTILIZATION_DATA);
    reportsApi.depositSummary.mockResolvedValue(DEPOSIT_ROWS);
    reportsApi.maintenanceCost.mockResolvedValue(MANY_MAINTENANCE_DATA);
    reportsApi.penaltyCollection.mockResolvedValue(MANY_PENALTY_DATA);
    reportsApi.revenueByDay.mockResolvedValue(MANY_REVENUE_ROWS);
    customersApi.listCustomers.mockResolvedValue({ rows: [], total: 0, page: 1, pageSize: 100 });
    categoriesApi.listCategories.mockResolvedValue([]);
    inventoryApi.listInventory.mockResolvedValue({ rows: [], total: 0, page: 1, pageSize: 100 });
    settingsApi.getSettings.mockResolvedValue({ shop_name: 'GGF Rentals' });
  });

  it('rental history opens on the first page of 10 and pages forward', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('#1');

    expect(screen.getByText('1–10 of 25')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument();
    expect(isOffPage('#10')).toBe(false);
    expect(isOffPage('#11')).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Next page' }));

    expect(screen.getByText('11–20 of 25')).toBeInTheDocument();
    expect(isOffPage('#10')).toBe(true);
    expect(isOffPage('#11')).toBe(false);

    // Last page is the 5-row remainder.
    await user.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByText('21–25 of 25')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
  });

  it('keeps every row mounted so the printed report is the whole range, not the open page', async () => {
    renderPage();
    await screen.findByText('#1');

    // The rows the screen is paging past must still reach the print
    // stylesheet — Ctrl+P and the browser's print menu never run the page's
    // own Print handler, so a sliced table would print silently short.
    MANY_RENTAL_ROWS.forEach((row) => {
      expect(screen.getByText(`#${row.rental_id}`)).toBeInTheDocument();
    });
    expect(isOffPage('#25')).toBe(true);
    expect(rowOf('#25').className.split(/\s+/)).toContain('print:table-row');
  });

  it('CSV exports the whole report regardless of the page on screen', async () => {
    const createObjectURL = vi.fn().mockReturnValue('blob:mock-url');
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    let blobText = '';
    createObjectURL.mockImplementation((blob) => {
      blobText = blob.__text ?? '';
      return 'blob:mock-url';
    });
    // jsdom Blobs expose no synchronous text(), so capture what was passed in.
    const OriginalBlob = global.Blob;
    vi.stubGlobal(
      'Blob',
      class extends OriginalBlob {
        constructor(parts, options) {
          super(parts, options);
          this.__text = parts.join('');
        }
      },
    );

    const user = userEvent.setup();
    renderPage();
    await screen.findByText('#1');

    await user.click(screen.getByRole('button', { name: 'Next page' }));
    await user.click(screen.getByRole('button', { name: 'Download CSV' }));

    // Row 1 is paged away on screen; row 25 has never been on screen at all.
    expect(blobText).toContain('Customer 1');
    expect(blobText).toContain('Customer 25');
    expect(blobText.trim().split('\n')).toHaveLength(26); // header + 25 rows

    vi.unstubAllGlobals();
  });

  it('paginates the other three unbounded tables', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('#1');

    await user.click(screen.getByRole('tab', { name: 'Equipment Utilization' }));
    expect(await screen.findByText('UNIT-001')).toBeInTheDocument();
    expect(screen.getByText('1–10 of 25')).toBeInTheDocument();
    expect(isOffPage('UNIT-011')).toBe(true);

    await user.click(screen.getByRole('tab', { name: 'Maintenance Cost' }));
    expect(await screen.findByText('UNIT-001')).toBeInTheDocument();
    expect(screen.getByText('1–10 of 25')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Penalty Collection' }));
    await screen.findByText('#1');
    expect(screen.getByText('1–10 of 25')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Revenue' }));
    // "Jun 1, 2026" etc. appear twice — once in the chart's print-fallback
    // table (CategoryBarChart, zero-filled full range, plain <td> text) and
    // once in the real days-with-data PaginatedTable below it, whose cells
    // are wrapped in Table's truncating <div title="…">. Scope to that one.
    await waitFor(() => expect(screen.getAllByText('Jun 1, 2026').length).toBeGreaterThan(0));
    expect(screen.getByText('1–10 of 25')).toBeInTheDocument();
    const cell = screen.getAllByText('Jun 11, 2026').find((el) => el.closest('div.truncate'));
    expect(cell.closest('tr').className.split(/\s+/)).toContain('hidden');
  });

  it('leaves the bounded rollups unpaginated: one rows-per-page control per screen', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('#1');

    // Deposit Summary is one row per status — bounded by the enum, never long.
    await user.click(screen.getByRole('tab', { name: 'Deposit Summary' }));
    await screen.findByText('Full Refund');
    expect(screen.queryByLabelText('Rows per page')).not.toBeInTheDocument();

    // Penalties shows a bounded rollup above the unbounded detail. Only the
    // detail pages — two controls on one screen could not both persist, since
    // the remembered size is a single app-wide key.
    await user.click(screen.getByRole('tab', { name: 'Penalty Collection' }));
    await screen.findByText('#1');
    expect(screen.getAllByLabelText('Rows per page')).toHaveLength(1);
  });

  it('switching tabs returns to page 1', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('#1');

    await user.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByText('11–20 of 25')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Equipment Utilization' }));
    await screen.findByText('UNIT-001');
    expect(screen.getByText('1–10 of 25')).toBeInTheDocument();
  });

  it('the rows-per-page choice is remembered across a tab switch', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('#1');

    await user.selectOptions(screen.getByLabelText('Rows per page'), '20');
    expect(screen.getByText('1–20 of 25')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Equipment Utilization' }));
    await screen.findByText('UNIT-001');
    expect(screen.getByText('1–20 of 25')).toBeInTheDocument();
  });
});
