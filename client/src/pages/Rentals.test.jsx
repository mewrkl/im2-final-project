import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Rentals from './Rentals.jsx';
import * as rentalsApi from '../api/rentals.js';

// The page only ever calls listRentals (generic facets) and
// listOverdueRentals (the dedicated Overdue queue, the only source of
// days_overdue) — getRentalsSummary is not imported by Rentals.jsx, so it
// isn't mocked here at all.
vi.mock('../api/rentals.js', () => ({
  listRentals: vi.fn(),
  listOverdueRentals: vi.fn(),
}));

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

// The superset member: Returned, deposit still held.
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

// The escalated member of the superset: Returned, deposit consumed, still
// owes beyond it — appears in BOTH the unsettled slice and balance_owed, but
// gets no section of its own (ADR-0029).
const BALANCE_ROW = {
  rental_id: 4,
  customer_name: 'Leo Cruz',
  rental_date: '2026-06-20',
  expected_return_date: '2026-06-27',
  actual_return_date: '2026-06-27 10:00:00',
  status: 'Returned',
  settlement_state: 'balance_owed',
  item_count: 1,
  total_amount: '4200.00',
  deposit_amount: '1000.00',
};

const COMPLETED_ROW = {
  rental_id: 5,
  customer_name: 'Ben Santos',
  rental_date: '2026-06-01',
  expected_return_date: '2026-06-08',
  actual_return_date: '2026-06-08 09:00:00',
  status: 'Returned',
  settlement_state: 'completed',
  item_count: 1,
  total_amount: '1200.00',
  deposit_amount: '1000.00',
};

function mockLists() {
  rentalsApi.listRentals.mockImplementation(({ status, settlement, search, page = 1, pageSize = 20 } = {}) => {
    let rows = [ACTIVE_ROW, UNSETTLED_ROW, BALANCE_ROW, COMPLETED_ROW];
    if (status) rows = rows.filter((r) => r.status === status);
    if (settlement === 'unsettled') rows = [UNSETTLED_ROW, BALANCE_ROW]; // superset slice
    if (settlement === 'balance_owed') rows = [BALANCE_ROW];
    if (settlement === 'completed') rows = [COMPLETED_ROW];
    if (search) rows = rows.filter((r) => r.customer_name.includes(search));
    return Promise.resolve({ rows, total: rows.length, page, pageSize });
  });
  rentalsApi.listOverdueRentals.mockImplementation(({ search, page = 1, pageSize = 100 } = {}) => {
    let rows = [OVERDUE_ROW];
    if (search) rows = rows.filter((r) => r.customer_name.includes(search));
    return Promise.resolve({ rows, total: rows.length, page, pageSize });
  });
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

describe('Rentals page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLists();
  });

  it('the All view lands as five collapsed bars — counts and summaries fetched, no rows in the DOM', async () => {
    const { container } = renderPage();

    // Counts arrive asynchronously; the bars themselves are on screen at
    // once, closed.
    expect(await within(sectionToggle('Active')).findByText('1')).toBeInTheDocument();
    expect(within(sectionToggle('Overdue')).getByText('1')).toBeInTheDocument();
    expect(within(sectionToggle('Unsettled')).getByText('2')).toBeInTheDocument();
    // Balance owed is a SIBLING of Unsettled, not a subset (ADR-0033
    // reversed ADR-0029): a rental sits in exactly one of these bars, so the
    // five sections now partition the page and their counts may be summed.
    expect(within(sectionToggle('Balance owed')).getByText('1')).toBeInTheDocument();
    expect(within(sectionToggle('Completed')).getByText('1')).toBeInTheDocument();

    expect(screen.getByText('Out with customers right now')).toBeInTheDocument();
    expect(screen.getByText('Past the date they were due back')).toBeInTheDocument();
    expect(screen.getByText('Returned — deposit still held, awaiting settlement')).toBeInTheDocument();
    expect(screen.getByText('Deposit resolved but money still owed')).toBeInTheDocument();
    expect(screen.getByText('Settled and closed, nothing outstanding')).toBeInTheDocument();

    for (const title of ['Active', 'Overdue', 'Unsettled', 'Balance owed', 'Completed']) {
      expect(sectionToggle(title)).toHaveAttribute('aria-expanded', 'false');
    }
    expect(container.querySelectorAll('table').length).toBe(0);
    expect(screen.queryByText('Ana Reyes')).not.toBeInTheDocument();
    expect(screen.queryByText('Mark Villanueva')).not.toBeInTheDocument();

    // Exactly five fetches on landing — the parked single-table hook fires
    // none — each at the 5-row preview size (Active/Overdue used to fetch
    // 100; that's gone).
    expect(rentalsApi.listRentals).toHaveBeenCalledTimes(4);
    expect(rentalsApi.listOverdueRentals).toHaveBeenCalledTimes(1);
    for (const call of rentalsApi.listRentals.mock.calls) {
      expect(call[0]).toEqual(expect.objectContaining({ pageSize: 5 }));
    }
    expect(rentalsApi.listOverdueRentals).toHaveBeenCalledWith(expect.objectContaining({ pageSize: 5 }));
  });

  it('each dot is toned by its filter value, not its display title — completed stays a neutral closed tone', async () => {
    renderPage();
    await within(sectionToggle('Active')).findByText('1');

    const dotOf = (title) => sectionToggle(title).querySelector('span[aria-hidden="true"]');

    expect(dotOf('Active').className).toContain('bg-[#0ca30c]'); // good
    expect(dotOf('Overdue').className).toContain('bg-[#dc2626]'); // urgent
    expect(dotOf('Unsettled').className).toContain('bg-[#fab219]'); // attention
    // 'completed' (the settlement key) maps to 'closed', a plain gray dot —
    // NOT the green that the capitalised maintenance stage 'Completed' uses.
    expect(dotOf('Completed').className).toContain('bg-gray-400');
    expect(dotOf('Completed').className).not.toContain('#0ca30c');
  });

  it('opening Unsettled reveals both superset members and a "View all" sibling to the toggle', async () => {
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Unsettled')).findByText('2');

    const section = await openSection(user, 'Unsettled');
    expect(sectionToggle('Unsettled')).toHaveAttribute('aria-expanded', 'true');

    const table = section.querySelector('table');
    expect(table).toBeInTheDocument();
    expect(within(table).getByText('Grace Lim')).toBeInTheDocument();
    expect(within(table).getByText('Leo Cruz')).toBeInTheDocument();
    expect(within(table).getByText('Unsettled')).toBeInTheDocument();
    expect(within(table).getByText('Balance owed')).toBeInTheDocument();

    const viewAll = within(section).getByRole('button', { name: 'View all →' });
    // Sibling of the toggle, never nested inside it (nested buttons are
    // invalid HTML and swallow clicks in some browsers).
    expect(sectionToggle('Unsettled')).not.toContainElement(viewAll);

    await user.click(viewAll);
    expect(screen.getByTestId('location')).toHaveTextContent('/rentals?settlement=unsettled');
  });

  it('the escalated rental appears in BOTH Unsettled and Balance owed, badged the same in each', async () => {
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Unsettled')).findByText('2');

    // The whole point of giving balance_owed its own bar: it double-counts on
    // purpose, so the settlement queue is visible without opening a pill.
    // Leo Cruz is the escalated row — he is in the superset AND the subset.
    const unsettled = await openSection(user, 'Unsettled');
    expect(within(unsettled.querySelector('table')).getByText('Leo Cruz')).toBeInTheDocument();

    const balanceOwed = await openSection(user, 'Balance owed');
    const table = balanceOwed.querySelector('table');
    expect(within(table).getByText('Leo Cruz')).toBeInTheDocument();
    // Only the escalated row — Grace Lim is unsettled but owes nothing beyond
    // her deposit, so she must NOT be here.
    expect(within(table).queryByText('Grace Lim')).not.toBeInTheDocument();
    // Same word in both bars: the badge comes from settlement_state, not from
    // whichever slice happened to list the row.
    expect(within(table).getByText('Balance owed')).toBeInTheDocument();

    await user.click(within(balanceOwed).getByRole('button', { name: 'View all →' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/rentals?settlement=balance_owed');
  });

  it('"View all" on Active routes to ?status=Active', async () => {
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Active')).findByText('1');

    const section = await openSection(user, 'Active');
    await user.click(within(section).getByRole('button', { name: 'View all →' }));

    expect(screen.getByTestId('location')).toHaveTextContent('/rentals?status=Active');
  });

  it('"View all" on Overdue routes to ?status=Overdue', async () => {
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Overdue')).findByText('1');

    const section = await openSection(user, 'Overdue');
    await user.click(within(section).getByRole('button', { name: 'View all →' }));

    expect(screen.getByTestId('location')).toHaveTextContent('/rentals?status=Overdue');
  });

  it('"View all" on Completed routes to ?settlement=completed', async () => {
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Completed')).findByText('1');

    const section = await openSection(user, 'Completed');
    await user.click(within(section).getByRole('button', { name: 'View all →' }));

    expect(screen.getByTestId('location')).toHaveTextContent('/rentals?settlement=completed');
  });

  it('a section with nothing in it shows its empty message and no "View all" once opened', async () => {
    rentalsApi.listRentals.mockImplementation(({ status, settlement, page = 1, pageSize = 5 } = {}) => {
      if (settlement === 'completed') return Promise.resolve({ rows: [], total: 0, page, pageSize });
      let rows = [ACTIVE_ROW, UNSETTLED_ROW, BALANCE_ROW];
      if (status) rows = rows.filter((r) => r.status === status);
      if (settlement === 'unsettled') rows = [UNSETTLED_ROW, BALANCE_ROW];
      return Promise.resolve({ rows, total: rows.length, page, pageSize });
    });
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Completed')).findByText('0');

    const section = await openSection(user, 'Completed');
    expect(await within(section).findByText('No completed rentals yet.')).toBeInTheDocument();
    expect(within(section).queryByRole('button', { name: 'View all →' })).not.toBeInTheDocument();
  });

  it('sections toggle independently — opening one leaves the others collapsed', async () => {
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Active')).findByText('1');

    await openSection(user, 'Active');
    expect(sectionToggle('Active')).toHaveAttribute('aria-expanded', 'true');
    expect(sectionToggle('Overdue')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Mark Villanueva')).not.toBeInTheDocument();
    expect(screen.getByText('Ana Reyes')).toBeInTheDocument();

    await openSection(user, 'Overdue');
    expect(sectionToggle('Active')).toHaveAttribute('aria-expanded', 'true');
    expect(sectionToggle('Overdue')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Ana Reyes')).toBeInTheDocument();
    expect(screen.getByText('Mark Villanueva')).toBeInTheDocument();
  });

  it('pills: All / Active / Overdue / Unsettled / Balance owed / Completed, All active by default', async () => {
    renderPage();
    await within(sectionToggle('Active')).findByText('1');

    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Active' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Overdue' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unsettled' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Balance owed' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Completed' })).toBeInTheDocument();
  });

  it('clicking the Active pill leaves the grouped bars for a single filtered table', async () => {
    const user = userEvent.setup();
    const { container } = renderPage();
    await within(sectionToggle('Active')).findByText('1');

    await user.click(screen.getByRole('button', { name: 'Active' }));

    expect(screen.getByTestId('location')).toHaveTextContent('/rentals?status=Active');
    expect(await screen.findByRole('heading', { name: 'Active' })).toBeInTheDocument();
    expect(container.querySelectorAll('table').length).toBe(1);
    expect(rentalsApi.listRentals).toHaveBeenCalledWith(expect.objectContaining({ status: 'Active' }));
  });

  it('picking a return condition drops to a single filtered table and passes condition to the api', async () => {
    const user = userEvent.setup();
    const { container } = renderPage();
    await within(sectionToggle('Active')).findByText('1');

    await user.selectOptions(screen.getByLabelText('Return condition'), 'Damaged');

    // Return condition only exists on returned items, so it exits the grouped
    // stack to a flat list rather than filtering the Active/Overdue bars.
    expect(screen.getByTestId('location')).toHaveTextContent('/rentals?condition=Damaged');
    expect(await screen.findByRole('heading', { name: 'Damaged returns' })).toBeInTheDocument();
    expect(container.querySelectorAll('table').length).toBe(1);
    expect(rentalsApi.listRentals).toHaveBeenCalledWith(expect.objectContaining({ condition: 'Damaged' }));
  });

  it('the return-condition filter AND-combines with a settlement pill', async () => {
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Active')).findByText('1');

    await user.click(screen.getByRole('button', { name: 'Completed' }));
    await user.selectOptions(screen.getByLabelText('Return condition'), 'Lost');

    expect(screen.getByTestId('location')).toHaveTextContent('condition=Lost');
    expect(screen.getByTestId('location')).toHaveTextContent('settlement=completed');
    expect(await screen.findByRole('heading', { name: 'Completed · Lost returns' })).toBeInTheDocument();
    expect(rentalsApi.listRentals).toHaveBeenCalledWith(
      expect.objectContaining({ settlement: 'completed', condition: 'Lost' }),
    );
  });

  it('clicking the Balance owed pill filters to just the escalated row', async () => {
    const user = userEvent.setup();
    const { container } = renderPage();
    await within(sectionToggle('Active')).findByText('1');

    await user.click(screen.getByRole('button', { name: 'Balance owed' }));

    expect(screen.getByTestId('location')).toHaveTextContent('/rentals?settlement=balance_owed');
    expect(await screen.findByText('Leo Cruz')).toBeInTheDocument();
    expect(container.querySelectorAll('table').length).toBe(1);
    expect(screen.queryByText('Grace Lim')).not.toBeInTheDocument();
    expect(rentalsApi.listRentals).toHaveBeenCalledWith(
      expect.objectContaining({ settlement: 'balance_owed', status: undefined }),
    );
  });

  it('the Overdue pill still rides the dedicated overdue endpoint and shows day counts', async () => {
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Active')).findByText('1');

    rentalsApi.listRentals.mockClear();
    await user.click(screen.getByRole('button', { name: 'Overdue' }));

    expect(await screen.findByText('Mark Villanueva')).toBeInTheDocument();
    expect(screen.getByText('3d')).toBeInTheDocument();
    expect(rentalsApi.listOverdueRentals).toHaveBeenCalled();
    expect(rentalsApi.listRentals).not.toHaveBeenCalled();
  });

  it('returning to the All pill clears the URL filter and restores the four collapsed bars', async () => {
    const user = userEvent.setup();
    const { container } = renderPage();
    await within(sectionToggle('Active')).findByText('1');

    await user.click(screen.getByRole('button', { name: 'Active' }));
    await screen.findByRole('heading', { name: 'Active' });
    expect(container.querySelectorAll('table').length).toBe(1);

    await user.click(screen.getByRole('button', { name: 'All' }));

    expect(screen.getByTestId('location')).toHaveTextContent('/rentals');
    expect(screen.getByTestId('location')).not.toHaveTextContent('status=');
    await within(sectionToggle('Completed')).findByText('1');
    expect(container.querySelectorAll('table').length).toBe(0);
  });

  it('browser Back from a filtered table returns to the grouped, collapsed All view', async () => {
    const user = userEvent.setup();
    const { container } = renderPage();
    await within(sectionToggle('Active')).findByText('1');

    await user.click(screen.getByRole('button', { name: 'Active' }));
    await screen.findByRole('heading', { name: 'Active' });

    await user.click(screen.getByRole('button', { name: 'back-probe' }));

    await within(sectionToggle('Completed')).findByText('1');
    expect(container.querySelectorAll('table').length).toBe(0);
    expect(screen.getByTestId('location')).toHaveTextContent(/\/rentals$/);
  });

  it('a ?status=Active deep link renders the filtered table directly', async () => {
    const { container } = renderPage('/rentals?status=Active');

    expect(await screen.findByText('Ana Reyes')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Active' })).toBeInTheDocument();
    expect(container.querySelectorAll('table').length).toBe(1);
    expect(rentalsApi.listRentals).toHaveBeenCalledWith(expect.objectContaining({ status: 'Active' }));
    expect(screen.getByRole('button', { name: 'Active' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('a ?settlement=completed deep link renders the Completed table directly', async () => {
    renderPage('/rentals?settlement=completed');

    expect(await screen.findByText('Ben Santos')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Completed' })).toBeInTheDocument();
    expect(rentalsApi.listRentals).toHaveBeenCalledWith(
      expect.objectContaining({ settlement: 'completed', status: undefined }),
    );
  });

  it('a ?search= deep link still lands on the collapsed grouped bars, each fetch carrying the term', async () => {
    renderPage('/rentals?search=Ana');

    expect(await within(sectionToggle('Active')).findByText('1')).toBeInTheDocument();
    expect(within(sectionToggle('Overdue')).getByText('0')).toBeInTheDocument();
    expect(screen.queryByText('Ana Reyes')).not.toBeInTheDocument(); // still collapsed
    expect(rentalsApi.listRentals).toHaveBeenCalledWith(expect.objectContaining({ search: 'Ana' }));
    expect(rentalsApi.listOverdueRentals).toHaveBeenCalledWith(expect.objectContaining({ search: 'Ana' }));
    expect(screen.getByLabelText('Search rentals')).toHaveValue('Ana');
  });

  it('typing a search narrows the section counts in place, without opening any of them', async () => {
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Active')).findByText('1');

    await user.type(screen.getByLabelText('Search rentals'), 'Ana');

    await waitFor(
      () => expect(rentalsApi.listRentals).toHaveBeenCalledWith(expect.objectContaining({ search: 'Ana' })),
      { timeout: 2000 },
    );
    await waitFor(() => expect(within(sectionToggle('Overdue')).getByText('0')).toBeInTheDocument());
    for (const title of ['Active', 'Overdue', 'Unsettled', 'Completed']) {
      expect(sectionToggle(title)).toHaveAttribute('aria-expanded', 'false');
    }

    const section = await openSection(user, 'Active');
    expect(within(section).getByText('Ana Reyes')).toBeInTheDocument();
  });

  it('a failed section reports itself while still collapsed, without blocking its siblings', async () => {
    rentalsApi.listRentals.mockImplementation(({ status, settlement, page = 1, pageSize = 5 } = {}) => {
      if (status === 'Active') return Promise.reject(new Error('boom'));
      let rows = [UNSETTLED_ROW, BALANCE_ROW, COMPLETED_ROW];
      if (settlement === 'unsettled') rows = [UNSETTLED_ROW, BALANCE_ROW];
      if (settlement === 'completed') rows = [COMPLETED_ROW];
      return Promise.resolve({ rows, total: rows.length, page, pageSize });
    });
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Completed')).findByText('1');

    // Visible on the landing, with every section still closed: an operator
    // who never opens Active must not read its bar as "nothing active".
    const activeSection = sectionEl('Active');
    expect(await within(activeSection).findByRole('alert')).toHaveTextContent(
      'Could not load. Please try again.',
    );
    expect(sectionToggle('Active')).toHaveAttribute('aria-expanded', 'false');
    // And the misleading "0" is withheld rather than sitting next to the banner.
    expect(within(sectionToggle('Active')).queryByText('0')).not.toBeInTheDocument();

    // One section's failure is isolated — the others still load and open.
    expect(within(sectionEl('Completed')).queryByRole('alert')).not.toBeInTheDocument();
    const completedSection = await openSection(user, 'Completed');
    expect(within(completedSection).getByText('Ben Santos')).toBeInTheDocument();
  });
});
