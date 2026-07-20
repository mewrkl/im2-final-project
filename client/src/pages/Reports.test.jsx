import { cloneElement } from 'react';
import { render, screen, within, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Reports, { defaultDateRange } from './Reports.jsx';
import { ToastProvider } from '../context/ToastContext.jsx';
import { todayIso } from '../lib/format.js';
import * as pdfLib from '../lib/pdf.js';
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
  equipmentPerformance: vi.fn(),
  recovery: vi.fn(),
  revenueByPeriod: vi.fn(),
}));

// jsPDF is lazy-imported inside the click handler and does nothing useful in
// jsdom (no real file write), so the module boundary is the seam: these tests
// assert what the page ASKS for, and lib/pdf.test.js covers the building.
vi.mock('../lib/pdf.js', () => ({ downloadReportPdf: vi.fn().mockResolvedValue(undefined) }));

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

// Shaped as the server now merges it: one row carrying both measures plus net.
const EQUIPMENT_DATA = {
  perCategory: [{ category_id: 1, category: 'Cameras', times_rented: 3, revenue: '1200.00', log_count: 1, total_cost: '800.00', net: 400 }],
  perUnit: [
    { inventory_id: 1, serial_number: 'NK-Z6M3-003', model: 'Z6 III', category: 'Cameras', times_rented: 3, revenue: '1200.00', log_count: 1, total_cost: '800.00', net: 400 },
    // Earns nothing and costs nothing — must still render, with zeros rather
    // than blanks, on both halves of the merge.
    { inventory_id: 2, serial_number: 'ZERO-001', model: 'Idle Lens', category: 'Lenses', times_rented: 0, revenue: '0.00', log_count: 0, total_cost: '0.00', net: 0 },
  ],
};

const DEPOSIT_ROWS = [
  { status: 'Held', deposit_count: 2, total_held_amount: '3000.00', total_refunded_amount: '0.00', total_retained_amount: '0.00', total_uncovered_amount: '0.00', still_outstanding_amount: '0.00' },
  { status: 'Full Refund', deposit_count: 1, total_held_amount: '0.00', total_refunded_amount: '1500.00', total_retained_amount: '0.00', total_uncovered_amount: '0.00', still_outstanding_amount: '0.00' },
  // A Forfeited deposit that still left a balance owed — the case the two new
  // columns exist for.
  { status: 'Forfeited', deposit_count: 1, total_held_amount: '5000.00', total_refunded_amount: '0.00', total_retained_amount: '5000.00', total_uncovered_amount: '1500.00', still_outstanding_amount: '1500.00' },
];

// Three penalties across two status/method groups — the rollup the page now
// derives from these rows must come back as two rows, one of them the
// NULL-resolution_method group.
const PENALTY_DETAIL = [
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
  {
    penalty_id: 2,
    rental_id: 11,
    customer_name: 'Roe, Ray',
    days_overdue: 2,
    daily_penalty_rate: '100.00',
    penalty_amount: '200.00',
    status: 'Pending',
    resolution_method: null,
    assessed_at: '2026-06-11 10:00:00',
  },
  {
    penalty_id: 3,
    rental_id: 12,
    customer_name: 'Poe, Pat',
    days_overdue: 1,
    daily_penalty_rate: '100.00',
    penalty_amount: '100.00',
    status: 'Resolved',
    resolution_method: 'Deposit Deduction',
    assessed_at: '2026-06-12 10:00:00',
  },
];

const RECOVERY_DATA = { deposits: DEPOSIT_ROWS, penalties: PENALTY_DETAIL };

// 25 rows — enough to spill past the 10/page default onto a third page.
const MANY_RENTAL_ROWS = Array.from({ length: 25 }, (_, i) => ({
  ...RENTAL_ROWS[0],
  rental_id: i + 1,
  customer_name: `Customer ${i + 1}`,
}));

const MANY_EQUIPMENT_DATA = {
  perCategory: EQUIPMENT_DATA.perCategory,
  perUnit: Array.from({ length: 25 }, (_, i) => ({
    inventory_id: i + 1,
    serial_number: `UNIT-${String(i + 1).padStart(3, '0')}`,
    model: 'Z6 III',
    category: 'Cameras',
    times_rented: i,
    revenue: '100.00',
    log_count: 1,
    total_cost: '40.00',
    net: 60,
  })),
};

const MANY_RECOVERY_DATA = {
  deposits: DEPOSIT_ROWS,
  penalties: Array.from({ length: 25 }, (_, i) => ({
    ...PENALTY_DETAIL[0],
    penalty_id: i + 1,
    rental_id: 500 + i,
  })),
};

// Two periods-with-data out of a wider applied range — the chart zero-fills
// the rest of the range, the table lists only these two.
const REVENUE_ROWS = [
  { period: '2026-06-01', revenue: '1400.00' },
  { period: '2026-06-03', revenue: '2600.00' },
];

// ToastProvider is required, not decorative: the page calls useToast to report
// whether the PDF was written, and that hook throws outside a provider.
function renderPage(initialEntries = ['/reports']) {
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={initialEntries}>
        <Reports />
      </MemoryRouter>
    </ToastProvider>,
  );
}

// The chart is print:hidden and stands in on paper as a plain table — that
// fallback is the only place the zero-FILLED series is rendered, so it is the
// only place the zero-fill can be asserted. It formats money with
// formatMoney ("₱5,000.00", one text node), whereas the data table below uses
// MoneyCell, which splits the symbol and digits into separate spans. Matching
// "5,000.00" therefore finds the data table only; the fallback needs the ₱.
function chartFallbackTable() {
  return [...document.querySelectorAll('table')].find((t) => t.className.includes('print:table'));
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
    reportsApi.equipmentPerformance.mockResolvedValue(EQUIPMENT_DATA);
    reportsApi.recovery.mockResolvedValue(RECOVERY_DATA);
    reportsApi.revenueByPeriod.mockResolvedValue(REVENUE_ROWS);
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

  it('renders all 4 tabs and defaults to Rental History', async () => {
    renderPage();
    await screen.findAllByText('Doe, Jane');
    ['Rental History', 'Equipment Performance', 'Penalties', 'Revenue'].forEach((label) => {
      expect(screen.getByRole('tab', { name: label })).toBeInTheDocument();
    });
    // Deposits folded into Rental History — no standalone Deposits tab.
    expect(screen.queryByRole('tab', { name: 'Deposits' })).not.toBeInTheDocument();
    expect(reportsApi.rentalHistory).toHaveBeenCalled();
  });

  it('exposes tab semantics: a tablist container with aria-selected marking the active tab', async () => {
    renderPage();
    await screen.findAllByText('Doe, Jane');

    expect(screen.getByRole('tablist')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Rental History' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Equipment Performance' })).toHaveAttribute('aria-selected', 'false');
  });

  it('switching tabs calls the matching api function and hides the extra filters', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByText('Doe, Jane');
    expect(screen.getByLabelText('Customer')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Equipment Performance' }));
    await waitFor(() => expect(reportsApi.equipmentPerformance).toHaveBeenCalled());
    expect(screen.queryByLabelText('Customer')).not.toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Penalties' }));
    await waitFor(() => expect(reportsApi.recovery).toHaveBeenCalled());

    await user.click(screen.getByRole('tab', { name: 'Revenue' }));
    await waitFor(() => expect(reportsApi.revenueByPeriod).toHaveBeenCalled());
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

  it('the deposit-status filter reaches the rental-history api after Apply, and is Rental-History-only', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByText('Doe, Jane');
    reportsApi.rentalHistory.mockClear();

    // Deposits fold into this tab as a status filter (Held / Forfeited / …).
    await user.selectOptions(screen.getByLabelText('Deposit'), 'Forfeited');
    expect(reportsApi.rentalHistory).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() =>
      expect(reportsApi.rentalHistory).toHaveBeenCalledWith(expect.objectContaining({ deposit: 'Forfeited' })),
    );

    // The filter is specific to rental history, like Customer/Category/Unit.
    await user.click(screen.getByRole('tab', { name: 'Penalties' }));
    expect(screen.queryByLabelText('Deposit')).not.toBeInTheDocument();
  });

  it('restores a deposit-status filter from the URL', async () => {
    renderPage(['/reports?tab=rental-history&start=2026-01-01&end=2026-02-01&deposit=Held']);
    await waitFor(() => expect(reportsApi.rentalHistory).toHaveBeenCalledWith(expect.objectContaining({ deposit: 'Held' })));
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

  it('a rejected fetch shows the error banner while the filter bar stays present', async () => {
    reportsApi.rentalHistory.mockRejectedValue(new Error('boom'));
    renderPage();

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Start date/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^End date/)).toBeInTheDocument();
  });

  it('restores tab and filters from the URL search params on mount', async () => {
    renderPage(['/reports?tab=equipment&start=2026-01-01&end=2026-02-01']);
    await waitFor(() =>
      expect(reportsApi.equipmentPerformance).toHaveBeenCalledWith({ start: '2026-01-01', end: '2026-02-01' }),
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

    const user = userEvent.setup();
    renderPage();

    // The default tab's (rental-history) fetch is in flight and never
    // resolves yet — this is the slow request in the race.
    await waitFor(() => expect(reportsApi.rentalHistory).toHaveBeenCalled());

    // The user switches to a fast tab before the slow one lands.
    await user.click(screen.getByRole('tab', { name: 'Equipment Performance' }));
    expect(await screen.findByText('ZERO-001')).toBeInTheDocument();

    // Now the stale rental-history request finally resolves. Without a
    // staleness guard this overwrites `data` with an array, and
    // EquipmentPerformanceView crashes destructuring `.perUnit` off it.
    await act(async () => {
      resolveRentalHistory(RENTAL_ROWS);
      await Promise.resolve();
      await Promise.resolve();
    });

    // Still showing the equipment view, untouched by the late payload.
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

  it('Print opens the browser dialog and builds no file', async () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});

    const user = userEvent.setup();
    renderPage();

    expect(screen.getByRole('button', { name: 'Print' })).toBeDisabled();

    await screen.findAllByText('Doe, Jane');
    expect(screen.getByRole('button', { name: 'Print' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Print' }));
    expect(printSpy).toHaveBeenCalledTimes(1);
    expect(pdfLib.downloadReportPdf).not.toHaveBeenCalled();

    printSpy.mockRestore();
  });

  it('Save as PDF writes a file and never touches the print dialog', async () => {
    // The two buttons are separate paths, not two routes to one outcome:
    // Print renders the page, this builds a document from the rows. No
    // browser can save a PDF silently via window.print(), so reaching for it
    // here would put the dialog back in the user's way.
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});

    const user = userEvent.setup();
    renderPage();

    expect(screen.getByRole('button', { name: 'Save as PDF' })).toBeDisabled();

    await screen.findAllByText('Doe, Jane');
    expect(screen.getByRole('button', { name: 'Save as PDF' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Save as PDF' }));

    await waitFor(() => expect(pdfLib.downloadReportPdf).toHaveBeenCalledTimes(1));
    expect(printSpy).not.toHaveBeenCalled();

    const arg = pdfLib.downloadReportPdf.mock.calls[0][0];
    // SHOP_REPORT_DATE — the shop name (GGF Rentals) leads as an upper-cased
    // identifying prefix so every export sorts under the shop.
    expect(arg.filename).toBe(`GGF_RENTALS_Rental_History_${todayIso()}.pdf`);
    expect(arg.masthead.shopName).toBe('GGF Rentals');
    expect(arg.masthead.reportLabel).toBe('Rental History');
    expect(arg.sections[0].rows).toEqual(RENTAL_ROWS);

    printSpy.mockRestore();
  });

  it('confirms the save, and says so plainly when it fails', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByText('Doe, Jane');

    await user.click(screen.getByRole('button', { name: 'Save as PDF' }));
    expect(await screen.findByText('Report saved as PDF.')).toBeInTheDocument();

    // A lazy chunk that fails to load, or a document too big to allocate,
    // must not look identical to a browser that silently blocked the file.
    pdfLib.downloadReportPdf.mockRejectedValueOnce(new Error('chunk load failed'));
    await user.click(screen.getByRole('button', { name: 'Save as PDF' }));
    expect(await screen.findByText(/Could not generate the PDF/i)).toBeInTheDocument();
  });

  it('the PDF carries every row, not the page currently on screen', async () => {
    const manyRows = Array.from({ length: 25 }, (_, i) => ({ ...RENTAL_ROWS[0], rental_id: i + 1 }));
    reportsApi.rentalHistory.mockResolvedValue(manyRows);

    const user = userEvent.setup();
    renderPage();
    await screen.findAllByText('Doe, Jane');

    await user.click(screen.getByRole('button', { name: 'Save as PDF' }));
    await waitFor(() => expect(pdfLib.downloadReportPdf).toHaveBeenCalled());

    // Pagination is a reading aid; a report complete only when you happen to
    // be on the last page is silently short every other time.
    expect(pdfLib.downloadReportPdf.mock.calls[0][0].sections[0].rows).toHaveLength(25);
  });

  it('the Penalties tab PDF carries the derived rollup and the detail, on its own date basis', async () => {
    const user = userEvent.setup();
    renderPage(['/reports?tab=penalties&start=2026-01-01&end=2026-02-01']);
    await screen.findByText('Poe, Pat');

    await user.click(screen.getByRole('button', { name: 'Save as PDF' }));
    await waitFor(() => expect(pdfLib.downloadReportPdf).toHaveBeenCalled());

    const { sections, masthead } = pdfLib.downloadReportPdf.mock.calls[0][0];
    expect(sections.map((s) => s.title)).toEqual(['Penalties by status & resolution', 'Penalty detail']);
    // The rollup section is the derived one — three detail rows in two groups.
    expect(sections[0].rows).toHaveLength(2);
    expect(sections[1].rows).toHaveLength(3);
    expect(masthead.scopeSummary).toMatch(/Penalties by date assessed/);
  });

  it('start and end date inputs carry a max of today, so a future range cannot be picked', async () => {
    renderPage();
    await screen.findAllByText('Doe, Jane');

    expect(screen.getByLabelText(/^Start date/)).toHaveAttribute('max', todayIso());
    expect(screen.getByLabelText(/^End date/)).toHaveAttribute('max', todayIso());
  });
});

describe('legacy tab keys from the six-tab layout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    reportsApi.rentalHistory.mockResolvedValue(RENTAL_ROWS);
    reportsApi.equipmentPerformance.mockResolvedValue(EQUIPMENT_DATA);
    reportsApi.recovery.mockResolvedValue(RECOVERY_DATA);
    reportsApi.revenueByPeriod.mockResolvedValue(REVENUE_ROWS);
    customersApi.listCustomers.mockResolvedValue({ rows: [], total: 0, page: 1, pageSize: 100 });
    categoriesApi.listCategories.mockResolvedValue([]);
    inventoryApi.listInventory.mockResolvedValue({ rows: [], total: 0, page: 1, pageSize: 100 });
    settingsApi.getSettings.mockResolvedValue({ shop_name: 'GGF Rentals' });
  });

  // A bookmark to a retired tab must land on the tab that absorbed it. The
  // failure mode this guards is silent: an unmapped key falls through to the
  // first tab, which renders perfectly well while answering a different
  // question than the one the link was saved for.
  it.each([
    ['utilization', 'Equipment Performance'],
    ['maintenance', 'Equipment Performance'],
    // Deposits folded into Rental History; the old combined 'recovery' bookmark
    // keeps its surviving half, Penalties.
    ['recovery', 'Penalties'],
  ])('?tab=%s opens %s, not the default tab', async (legacyKey, expectedTab) => {
    renderPage([`/reports?tab=${legacyKey}&start=2026-01-01&end=2026-02-01`]);
    await waitFor(() => expect(screen.getByRole('tab', { name: expectedTab })).toHaveAttribute('aria-selected', 'true'));
    expect(reportsApi.rentalHistory).not.toHaveBeenCalled();
  });

  it('an unrecognised tab key still falls back to the first tab', async () => {
    renderPage(['/reports?tab=nonsense&start=2026-01-01&end=2026-02-01']);
    await waitFor(() => expect(reportsApi.rentalHistory).toHaveBeenCalled());
    expect(screen.getByRole('tab', { name: 'Rental History' })).toHaveAttribute('aria-selected', 'true');
  });
});

describe('Equipment Performance (merged utilization + maintenance)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    reportsApi.rentalHistory.mockResolvedValue(RENTAL_ROWS);
    reportsApi.equipmentPerformance.mockResolvedValue(EQUIPMENT_DATA);
    reportsApi.recovery.mockResolvedValue(RECOVERY_DATA);
    reportsApi.revenueByPeriod.mockResolvedValue(REVENUE_ROWS);
    customersApi.listCustomers.mockResolvedValue({ rows: [], total: 0, page: 1, pageSize: 100 });
    categoriesApi.listCategories.mockResolvedValue([]);
    inventoryApi.listInventory.mockResolvedValue({ rows: [], total: 0, page: 1, pageSize: 100 });
    settingsApi.getSettings.mockResolvedValue({ shop_name: 'GGF Rentals' });
  });

  it('shows revenue, upkeep and net on one row, and a zero-activity unit as zeros', async () => {
    renderPage(['/reports?tab=equipment&start=2026-01-01&end=2026-02-01']);

    expect(await screen.findByText('NK-Z6M3-003')).toBeInTheDocument();
    expect(screen.getByText('ZERO-001')).toBeInTheDocument();
    // 1,200 revenue - 800 upkeep = 400 net, all three on the same row.
    expect(screen.getAllByText('1,200.00').length).toBeGreaterThan(0);
    expect(screen.getAllByText('800.00').length).toBeGreaterThan(0);
    expect(screen.getAllByText('400.00').length).toBeGreaterThan(0);
  });

  it('names the date basis of each measure rather than leaving one range to imply a shared one', async () => {
    renderPage(['/reports?tab=equipment&start=2026-01-01&end=2026-02-01']);
    await screen.findByText('NK-Z6M3-003');

    // The two measures are windowed on different columns; a reader comparing
    // them is entitled to know that without reading the SQL. Headers stay short
    // ('Revenue' / 'Maintenance'); the note under the table carries the basis in
    // full and spells out how Net is derived.
    const note = screen.getByText(/rentals that started in the selected date range/i);
    expect(note).toHaveTextContent(/maintenance counts repairs completed in it/i);
    expect(note).toHaveTextContent(/Net = Revenue − Maintenance/i);
  });

  it('the print-only chart fallback carries a column per series, not just the first', async () => {
    renderPage(['/reports?tab=equipment&start=2026-01-01&end=2026-02-01']);
    await screen.findByText('NK-Z6M3-003');

    // Ctrl+P never runs the page's own print handler and the chart itself is
    // print:hidden, so this table IS the printed record of the chart. A
    // one-column fallback behind a two-series chart prints a report that
    // silently omits every maintenance figure. The 'Revenue'/'Maintenance'
    // headers now match the per-unit table too, so anchor on the print-only
    // table by its class rather than an unscoped header lookup.
    const table = screen.getAllByRole('table').find((t) => t.className.includes('print:table'));
    expect(table).toBeTruthy();
    expect(within(table).getByRole('columnheader', { name: 'Maintenance' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Revenue' })).toBeInTheDocument();
  });

  it('the Category filter narrows the unit table to one category after Apply', async () => {
    categoriesApi.listCategories.mockResolvedValue([
      { category_id: 2, name: 'Cameras' },
      { category_id: 3, name: 'Lenses' },
    ]);
    const user = userEvent.setup();
    renderPage(['/reports?tab=equipment&start=2026-01-01&end=2026-02-01']);

    // Both units are listed before filtering (Cameras + Lenses).
    expect(await screen.findByText('NK-Z6M3-003')).toBeInTheDocument();
    expect(screen.getByText('ZERO-001')).toBeInTheDocument();

    // Wait for the category options to load, then pick Cameras and apply.
    await screen.findByRole('option', { name: 'Cameras' });
    await user.selectOptions(screen.getByLabelText('Category'), '2');
    await user.click(screen.getByRole('button', { name: 'Apply' }));

    // Only the Cameras unit survives; the Lenses unit (ZERO-001) is filtered out.
    await waitFor(() => expect(screen.queryByText('ZERO-001')).not.toBeInTheDocument());
    expect(screen.getByText('NK-Z6M3-003')).toBeInTheDocument();
  });
});

describe('Penalties tab (deposits folded into Rental History)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    reportsApi.rentalHistory.mockResolvedValue(RENTAL_ROWS);
    reportsApi.equipmentPerformance.mockResolvedValue(EQUIPMENT_DATA);
    reportsApi.recovery.mockResolvedValue(RECOVERY_DATA);
    reportsApi.revenueByPeriod.mockResolvedValue(REVENUE_ROWS);
    customersApi.listCustomers.mockResolvedValue({ rows: [], total: 0, page: 1, pageSize: 100 });
    categoriesApi.listCategories.mockResolvedValue([]);
    inventoryApi.listInventory.mockResolvedValue({ rows: [], total: 0, page: 1, pageSize: 100 });
    settingsApi.getSettings.mockResolvedValue({ shop_name: 'GGF Rentals' });
  });

  it('the Penalties tab shows only the penalties section, on its own date basis', async () => {
    renderPage(['/reports?tab=penalties&start=2026-01-01&end=2026-02-01']);
    await screen.findByText('Poe, Pat');

    expect(screen.getByText(/Late penalties assessed in this range/i)).toBeInTheDocument();
    // The deposit rollup no longer lives here (nor anywhere in Reports).
    expect(screen.queryByText(/Deposits on rentals that started in this range/i)).not.toBeInTheDocument();
    expect(screen.queryByText('Full Refund')).not.toBeInTheDocument();
  });

  it('derives the by-status-and-method rollup from the detail rows', async () => {
    renderPage(['/reports?tab=penalties&start=2026-01-01&end=2026-02-01']);
    await screen.findByText('Poe, Pat');

    // Two Pending/NULL penalties of 200 each collapse into one rollup row of
    // count 2 / 400.00; the single Resolved one stays at 1 / 100.00. The
    // rollup used to be a second SQL query — these numbers are the proof the
    // client reproduces it rather than approximating it.
    const rollupHeader = screen.getByText('By status & resolution');
    const rollupTable = rollupHeader.parentElement.querySelector('table');
    expect(within(rollupTable).getByText('400.00')).toBeInTheDocument();
    expect(within(rollupTable).getByText('100.00')).toBeInTheDocument();
    // A NULL resolution_method is a real group (assessed, unresolved), not a
    // row to drop — it renders as an em dash rather than disappearing.
    expect(within(rollupTable).getAllByText('—').length).toBe(1);
    expect(within(rollupTable).getByText('Deposit Deduction')).toBeInTheDocument();
  });

  it('totals the penalty tiles off the detail rows', async () => {
    renderPage(['/reports?tab=penalties&start=2026-01-01&end=2026-02-01']);
    await screen.findByText('Poe, Pat');

    expect(screen.getByText('Total penalties')).toBeInTheDocument();
    // 200 + 200 + 100 across the three detail rows.
    expect(screen.getByText('₱500.00')).toBeInTheDocument();
  });

  it('keeps the per-penalty detail table — the list page has no date filter or export', async () => {
    renderPage(['/reports?tab=penalties&start=2026-01-01&end=2026-02-01']);
    await screen.findByText('Poe, Pat');

    expect(screen.getByText('Detail')).toBeInTheDocument();
    expect(screen.getByText('#1')).toBeInTheDocument();
    expect(screen.getByText('Poe, Pat')).toBeInTheDocument();
  });

  it('the Penalty status filter narrows the detail rows to one status after Apply', async () => {
    const user = userEvent.setup();
    renderPage(['/reports?tab=penalties&start=2026-01-01&end=2026-02-01']);
    await screen.findByText('Poe, Pat');

    // All three penalties present before filtering (two Pending, one Resolved).
    expect(screen.getByText('Doe, Jane')).toBeInTheDocument();
    expect(screen.getByText('Roe, Ray')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Penalty status'), 'Resolved');
    await user.click(screen.getByRole('button', { name: 'Apply' }));

    // Only the single Resolved penalty (Poe, Pat) remains; the two Pending
    // rows drop, and the tiles/rollup — derived from the same detail — follow.
    await waitFor(() => expect(screen.queryByText('Doe, Jane')).not.toBeInTheDocument());
    expect(screen.queryByText('Roe, Ray')).not.toBeInTheDocument();
    expect(screen.getByText('Poe, Pat')).toBeInTheDocument();
  });
});

describe('Revenue granularity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    reportsApi.rentalHistory.mockResolvedValue(RENTAL_ROWS);
    reportsApi.equipmentPerformance.mockResolvedValue(EQUIPMENT_DATA);
    reportsApi.recovery.mockResolvedValue(RECOVERY_DATA);
    reportsApi.revenueByPeriod.mockResolvedValue(REVENUE_ROWS);
    customersApi.listCustomers.mockResolvedValue({ rows: [], total: 0, page: 1, pageSize: 100 });
    categoriesApi.listCategories.mockResolvedValue([]);
    inventoryApi.listInventory.mockResolvedValue({ rows: [], total: 0, page: 1, pageSize: 100 });
    settingsApi.getSettings.mockResolvedValue({ shop_name: 'GGF Rentals' });
  });

  it('defaults to day and zero-fills the applied range while the table lists only periods with data', async () => {
    renderPage(['/reports?tab=revenue&start=2026-06-01&end=2026-06-03']);

    await waitFor(() =>
      expect(reportsApi.revenueByPeriod).toHaveBeenCalledWith({ start: '2026-06-01', end: '2026-06-03', granularity: 'day' }),
    );

    // MoneyCell renders the ₱ and the digits as separate spans, so match digits.
    expect(await screen.findByText('1,400.00')).toBeInTheDocument();
    expect(screen.getByText('2,600.00')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Revenue' })).toHaveAttribute('aria-selected', 'true');
  });

  it('sums the periods-with-data into a Total row beneath the table', async () => {
    renderPage(['/reports?tab=revenue&start=2026-06-01&end=2026-06-03']);
    await screen.findByText('1,400.00');

    // 1,400 + 2,600 across the two returned periods; the chart's zero-filled
    // buckets add nothing. Rendered with formatMoney (₱, one text node), unlike
    // the MoneyCell rows above it.
    expect(screen.getByText('Total')).toBeInTheDocument();
    expect(screen.getByText('₱4,000.00')).toBeInTheDocument();
  });

  it('the granularity select is applied behind Apply, like every other filter', async () => {
    const user = userEvent.setup();
    renderPage(['/reports?tab=revenue&start=2026-06-01&end=2026-06-30']);
    await screen.findByText('1,400.00');
    reportsApi.revenueByPeriod.mockClear();

    await user.selectOptions(screen.getByLabelText('Group by'), 'month');
    expect(reportsApi.revenueByPeriod).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() =>
      expect(reportsApi.revenueByPeriod).toHaveBeenCalledWith({ start: '2026-06-01', end: '2026-06-30', granularity: 'month' }),
    );
  });

  it('restores a granularity from the URL and rejects an unknown one', async () => {
    renderPage(['/reports?tab=revenue&start=2026-06-01&end=2026-06-30&granularity=week']);
    await waitFor(() =>
      expect(reportsApi.revenueByPeriod).toHaveBeenCalledWith({ start: '2026-06-01', end: '2026-06-30', granularity: 'week' }),
    );

    vi.clearAllMocks();
    reportsApi.revenueByPeriod.mockResolvedValue(REVENUE_ROWS);
    // A hand-edited URL must not send a value the server will 400 on.
    renderPage(['/reports?tab=revenue&start=2026-06-01&end=2026-06-30&granularity=fortnight']);
    await waitFor(() =>
      expect(reportsApi.revenueByPeriod).toHaveBeenCalledWith({ start: '2026-06-01', end: '2026-06-30', granularity: 'day' }),
    );
  });

  it('the granularity select appears only on the Revenue tab', async () => {
    const user = userEvent.setup();
    renderPage(['/reports?tab=revenue&start=2026-06-01&end=2026-06-30']);
    await screen.findByText('1,400.00');
    expect(screen.getByLabelText('Group by')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Equipment Performance' }));
    await screen.findByText('ZERO-001');
    expect(screen.queryByLabelText('Group by')).not.toBeInTheDocument();
  });

  it('a bucket stamped BEFORE the range start still reaches the chart', async () => {
    // THE SNAP TEST. At month granularity a range starting Jun 15 gets back a
    // bucket stamped Jun 1 — correctly bounded by the query's WHERE, but
    // outside the requested range. A zero-fill cursor that starts at Jun 15
    // generates no Jun 1 slot, so this bucket finds no home and its revenue
    // vanishes from the chart: no gap, no error, just money missing from the
    // picture. The value must appear TWICE — once in the chart's print
    // fallback (zero-filled series) and once in the data table below it.
    reportsApi.revenueByPeriod.mockResolvedValue([
      { period: '2026-06-01', revenue: '5000.00' },
      { period: '2026-07-01', revenue: '7000.00' },
    ]);
    renderPage(['/reports?tab=revenue&start=2026-06-15&end=2026-07-31&granularity=month']);

    // Present in the data table (raw server rows) whether or not snapping works.
    await screen.findByText('5,000.00');

    // Present in the chart only if the cursor snapped back to Jun 1. Without
    // the snap the filled series runs Jun 15 / Jul 15, neither of which
    // matches a returned bucket, and both bars render ₱0.00.
    const chart = chartFallbackTable();
    expect(within(chart).getByText('₱5,000.00')).toBeInTheDocument();
    expect(within(chart).getByText('₱7,000.00')).toBeInTheDocument();
    expect(within(chart).queryByText('₱0.00')).not.toBeInTheDocument();
    expect(within(chart).getByText('Jun 2026')).toBeInTheDocument();
  });

  it('labels each granularity in its own terms, in the table header and the chart title', async () => {
    reportsApi.revenueByPeriod.mockResolvedValue([{ period: '2026-01-01', revenue: '9000.00' }]);
    renderPage(['/reports?tab=revenue&start=2026-01-01&end=2026-12-31&granularity=year']);

    await screen.findByText('9,000.00');
    expect(screen.getByText('Yearly revenue')).toBeInTheDocument();
    // Both the data table and the chart's print fallback head this column, so
    // both must agree — a stale header on either one mislabels the report.
    expect(screen.getAllByRole('columnheader', { name: 'Year' })).toHaveLength(2);
    expect(screen.getAllByText('2026').length).toBeGreaterThan(0);
  });

  it('warns that the edge buckets are partial, but only when they can be', async () => {
    const user = userEvent.setup();
    renderPage(['/reports?tab=revenue&start=2026-06-01&end=2026-06-30&granularity=month']);
    await screen.findByText('1,400.00');
    expect(screen.getByText(/first and last periods cover only the part/i)).toBeInTheDocument();

    // A day bucket is never partial, so the caveat would be noise.
    await user.selectOptions(screen.getByLabelText('Group by'), 'day');
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(screen.queryByText(/first and last periods cover only the part/i)).not.toBeInTheDocument());
  });

  it('the CSV header follows the granularity on screen', async () => {
    const createObjectURL = vi.fn().mockReturnValue('blob:mock-url');
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    let blobText = '';
    createObjectURL.mockImplementation((blob) => {
      blobText = blob.__text ?? '';
      return 'blob:mock-url';
    });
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
    // The export columns share one array with the rendered table, so a header
    // left as a module constant would ship a file labelled "Day" full of months.
    reportsApi.revenueByPeriod.mockResolvedValue([{ period: '2026-06-01', revenue: '5000.00' }]);
    renderPage(['/reports?tab=revenue&start=2026-06-01&end=2026-07-31&granularity=month']);
    await screen.findByText('5,000.00');

    await user.click(screen.getByRole('button', { name: 'Download CSV' }));
    expect(blobText.split('\n')[0]).toContain('Month');
    expect(blobText.split('\n')[0]).not.toContain('Day');

    vi.unstubAllGlobals();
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

// 25 periods-with-data — enough to spill past the 10/page default.
const MANY_REVENUE_ROWS = Array.from({ length: 25 }, (_, i) => ({
  period: `2026-06-${String(i + 1).padStart(2, '0')}`,
  revenue: '100.00',
}));

describe('Reports pagination', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    reportsApi.rentalHistory.mockResolvedValue(MANY_RENTAL_ROWS);
    reportsApi.equipmentPerformance.mockResolvedValue(MANY_EQUIPMENT_DATA);
    reportsApi.recovery.mockResolvedValue(MANY_RECOVERY_DATA);
    reportsApi.revenueByPeriod.mockResolvedValue(MANY_REVENUE_ROWS);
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

  it('paginates the other unbounded tables', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('#1');

    await user.click(screen.getByRole('tab', { name: 'Equipment Performance' }));
    expect(await screen.findByText('UNIT-001')).toBeInTheDocument();
    expect(screen.getByText('1–10 of 25')).toBeInTheDocument();
    expect(isOffPage('UNIT-011')).toBe(true);

    await user.click(screen.getByRole('tab', { name: 'Penalties' }));
    await screen.findByText('#1');
    expect(screen.getByText('1–10 of 25')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Revenue' }));
    // "Jun 1, 2026" etc. appear twice — once in the chart's print-fallback
    // table (CategoryChart, zero-filled full range, plain <td> text) and
    // once in the real periods-with-data PaginatedTable below it, whose cells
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

    // The Penalties tab shows a bounded rollup (by status+method) above the
    // unbounded penalty detail. Only the detail pages — several controls on one
    // screen could not all persist, since the remembered size is a single
    // app-wide key.
    await user.click(screen.getByRole('tab', { name: 'Penalties' }));
    await screen.findByText('#1');
    expect(screen.getAllByLabelText('Rows per page')).toHaveLength(1);
  });

  it('switching tabs returns to page 1', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('#1');

    await user.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByText('11–20 of 25')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Equipment Performance' }));
    await screen.findByText('UNIT-001');
    expect(screen.getByText('1–10 of 25')).toBeInTheDocument();
  });

  it('the rows-per-page choice is remembered across a tab switch', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('#1');

    await user.selectOptions(screen.getByLabelText('Rows per page'), '20');
    expect(screen.getByText('1–20 of 25')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Equipment Performance' }));
    await screen.findByText('UNIT-001');
    expect(screen.getByText('1–20 of 25')).toBeInTheDocument();
  });
});
