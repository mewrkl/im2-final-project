import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Inventory from './Inventory.jsx';
import * as inventoryApi from '../api/inventory.js';
import * as categoriesApi from '../api/categories.js';
import { EnumsContext } from '../context/EnumsContext.jsx';
import { ToastProvider } from '../context/ToastContext.jsx';

vi.mock('../api/inventory.js', () => ({
  listInventory: vi.fn(),
  getUnit: vi.fn(),
  getInventoryBySerial: vi.fn(),
  createUnit: vi.fn(),
  updateUnit: vi.fn(),
  setUnitAvailability: vi.fn(),
  getUnitHistory: vi.fn(),
}));

vi.mock('../api/categories.js', () => ({
  listCategories: vi.fn(),
  createCategory: vi.fn(),
  updateCategory: vi.fn(),
  deleteCategory: vi.fn(),
}));

const MOCK_ENUMS = {
  availability: ['Available', 'Rented Out', 'Under Maintenance', 'Retired'],
  manualAvailabilityTargets: ['Under Maintenance', 'Retired'],
};

function makeUnit(id, availability, overrides = {}) {
  return {
    inventory_id: id,
    category_id: 1,
    category_name: 'Camera Bodies',
    serial_number: `CN-R6M2-00${id}`,
    model: 'EOS R6 Mark II',
    brand: 'Canon',
    daily_rate: '1200.00',
    deposit_amount: '15000.00',
    availability,
    condition_notes: 'Excellent condition',
    acquired_date: '2024-11-05',
    ...overrides,
  };
}

// Six Available units — one more than a preview section's 5-row cap — so
// the "View all →" affordance has something to prove; the other three
// availability values get exactly one unit each (no View all expected).
const AVAILABLE_ROWS = Array.from({ length: 6 }, (_, i) => makeUnit(i + 1, 'Available'));
const RENTED_ROW = makeUnit(101, 'Rented Out');
const MAINTENANCE_ROW = makeUnit(9, 'Under Maintenance', {
  category_id: 3,
  category_name: 'Lighting Equipment',
  serial_number: 'GDSL60-009',
  model: 'SL60W LED',
  brand: 'Godox',
  daily_rate: '350.00',
  deposit_amount: '3000.00',
  condition_notes: 'Undergoing routine cleaning',
  acquired_date: '2024-08-01',
});
const RETIRED_ROW = makeUnit(102, 'Retired', { category_id: 3, category_name: 'Lighting Equipment' });

const ALL_ROWS = [...AVAILABLE_ROWS, RENTED_ROW, MAINTENANCE_ROW, RETIRED_ROW];

function paginate(rows, page, pageSize) {
  const start = (page - 1) * pageSize;
  return rows.slice(start, start + pageSize);
}

// Mirrors the real API: filters the full pool by availability/category/
// search, THEN paginates — so a preview section's pageSize:5 request really
// gets capped at 5 rows even though 6 exist, the way the server would.
function mockListInventory() {
  inventoryApi.listInventory.mockImplementation(({ availability, category, search, page = 1, pageSize = 20 } = {}) => {
    let rows = ALL_ROWS;
    if (availability) rows = rows.filter((r) => r.availability === availability);
    if (category) rows = rows.filter((r) => String(r.category_id) === String(category));
    if (search) rows = rows.filter((r) => r.serial_number.includes(search));
    const total = rows.length;
    return Promise.resolve({ rows: paginate(rows, page, pageSize), total, page, pageSize });
  });
}

// Same probe idiom as the other grouped list pages: the URL is the page's
// filter state, so tests assert it directly; the back button stands in for
// the browser's Back control (MemoryRouter keeps a real history stack).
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

// Stands in for a USB/QR scanner delivering a serial while the app is
// already sitting on /inventory — a searchParams update, not a remount —
// which is exactly the case the search-input sync effect exists for.
function ScanButton({ serial }) {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate(`/inventory?search=${serial}`)}>
      scan-probe
    </button>
  );
}

function renderPage(initialEntry = '/inventory') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <ToastProvider>
        <EnumsContext.Provider value={MOCK_ENUMS}>
          <Routes>
            <Route path="/inventory" element={<Inventory />} />
          </Routes>
          <LocationProbe />
          <BackButton />
          <ScanButton serial="GDSL60-009" />
        </EnumsContext.Provider>
      </ToastProvider>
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

describe('Inventory page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListInventory();
    categoriesApi.listCategories.mockResolvedValue([
      { category_id: 1, name: 'Camera Bodies', default_daily_rate: '800.00' },
      { category_id: 3, name: 'Lighting Equipment', default_daily_rate: '400.00' },
    ]);
  });

  it('the All view lands as four collapsed bars — counts and summaries fetched, no rows in the DOM', async () => {
    const { container } = renderPage();

    expect(await within(sectionToggle('Available')).findByText('6')).toBeInTheDocument();
    expect(within(sectionToggle('Rented Out')).getByText('1')).toBeInTheDocument();
    expect(within(sectionToggle('Under Maintenance')).getByText('1')).toBeInTheDocument();
    expect(within(sectionToggle('Retired')).getByText('1')).toBeInTheDocument();

    expect(screen.getByText('Free to book, sitting in the fleet')).toBeInTheDocument();
    expect(screen.getByText('Checked out on an active rental')).toBeInTheDocument();
    expect(screen.getByText('Held for service, not bookable')).toBeInTheDocument();
    expect(screen.getByText('Decommissioned — end of its service life')).toBeInTheDocument();

    for (const title of ['Available', 'Rented Out', 'Under Maintenance', 'Retired']) {
      expect(sectionToggle(title)).toHaveAttribute('aria-expanded', 'false');
    }
    expect(container.querySelectorAll('table').length).toBe(0);
    expect(screen.queryByText('GDSL60-009')).not.toBeInTheDocument();

    // Exactly the four preview sections' own hooks. The flat-table hook is
    // still mounted but parked (`enabled: !showAll`), so it does NOT fire a
    // fifth, unfiltered full-list fetch for rows nobody is looking at.
    expect(inventoryApi.listInventory).toHaveBeenCalledTimes(4);
    expect(inventoryApi.listInventory).toHaveBeenCalledWith(
      expect.objectContaining({ availability: 'Available', page: 1, pageSize: 5 }),
    );
  });

  it('opening a section reveals its preview rows, capped at 5 even when 6 exist', async () => {
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Available')).findByText('6');

    const availableSection = await openSection(user, 'Available');
    expect(sectionToggle('Available')).toHaveAttribute('aria-expanded', 'true');
    expect(within(availableSection).getAllByText(/CN-R6M2-00\d/)).toHaveLength(5);

    const rentedSection = await openSection(user, 'Rented Out');
    expect(within(rentedSection).getByText(RENTED_ROW.serial_number)).toBeInTheDocument();
    // The other two stay closed — opening one leaves its siblings alone.
    expect(sectionToggle('Under Maintenance')).toHaveAttribute('aria-expanded', 'false');
  });

  it('"View all →" only appears on the section whose total exceeds its preview rows', async () => {
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Available')).findByText('6');

    const availableSection = await openSection(user, 'Available');
    const rentedSection = await openSection(user, 'Rented Out');

    expect(within(availableSection).getByRole('button', { name: 'View all →' })).toBeInTheDocument();
    expect(within(rentedSection).queryByRole('button', { name: 'View all →' })).not.toBeInTheDocument();
  });

  it('clicking "View all →" switches to the single paginated table for that status', async () => {
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Available')).findByText('6');

    const availableSection = await openSection(user, 'Available');
    await user.click(within(availableSection).getByRole('button', { name: 'View all →' }));

    expect(screen.getByTestId('location')).toHaveTextContent('/inventory?availability=Available');
    // Only one section now: the grouped bars for the other three statuses
    // are gone, replaced by a single flat, paginated table.
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 2, name: 'Available' })).toBeInTheDocument();
    expect(await screen.findAllByText(/CN-R6M2-00\d/)).toHaveLength(6);
  });

  it('an ?availability= deep link renders a single flat, paginated table (not the four grouped sections)', async () => {
    renderPage('/inventory?availability=Under Maintenance');

    expect(await screen.findByText('GDSL60-009')).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1);
    expect(inventoryApi.listInventory).toHaveBeenCalledWith(expect.objectContaining({ availability: 'Under Maintenance' }));
  });

  it('a ?category= deep link narrows the grouped sections instead of collapsing to a flat table', async () => {
    const user = userEvent.setup();
    renderPage('/inventory?category=3');

    // Still all four bars — Maintenance and Retired keep their category-3
    // unit, Available and Rented Out (category 1) empty out.
    expect(await screen.findAllByRole('heading', { level: 2 })).toHaveLength(4);
    const maintenanceSection = await openSection(user, 'Under Maintenance');
    expect(within(maintenanceSection).getByText('GDSL60-009')).toBeInTheDocument();

    const availableSection = await openSection(user, 'Available');
    expect(within(availableSection).getByText('No units are currently Available.')).toBeInTheDocument();
    expect(inventoryApi.listInventory).toHaveBeenCalledWith(expect.objectContaining({ category: '3' }));
  });

  it('a ?search= deep link narrows the grouped sections instead of collapsing to a flat table', async () => {
    const user = userEvent.setup();
    renderPage('/inventory?search=GDSL60-009');

    expect(await screen.findAllByRole('heading', { level: 2 })).toHaveLength(4);
    const maintenanceSection = await openSection(user, 'Under Maintenance');
    expect(within(maintenanceSection).getByText('GDSL60-009')).toBeInTheDocument();

    const availableSection = await openSection(user, 'Available');
    expect(within(availableSection).getByText('No units are currently Available.')).toBeInTheDocument();
    expect(inventoryApi.listInventory).toHaveBeenCalledWith(expect.objectContaining({ search: 'GDSL60-009' }));
  });

  it('a scanner deep-link search arriving while already mounted populates the search box via the sync effect', async () => {
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Under Maintenance')).findByText('1');

    // Not a remount — a searchParams update on the already-mounted page,
    // same as a USB scanner firing while the operator sits on /inventory.
    await user.click(screen.getByRole('button', { name: 'scan-probe' }));

    await waitFor(() => expect(screen.getByLabelText('Search inventory')).toHaveValue('GDSL60-009'));
    expect(screen.getByTestId('location')).toHaveTextContent('/inventory?search=GDSL60-009');
  });

  it('typing in the search box narrows the grouped sections and replaces history instead of pushing', async () => {
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Under Maintenance')).findByText('1');

    // A real, pushed navigation first (the category Select), so there's an
    // earlier entry distinct from the one the debounced search is about to
    // touch — otherwise a replace on the very first history entry is
    // indistinguishable from a no-op.
    await user.selectOptions(screen.getByLabelText('Category'), 'Lighting Equipment');
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('category=3'));

    await user.type(screen.getByLabelText('Search inventory'), 'GDSL');

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('search=GDSL'), { timeout: 2000 });
    // The category filter from the pushed entry survived the replace.
    expect(screen.getByTestId('location')).toHaveTextContent('category=3');
    // Still grouped — a bare search never collapses to the flat table.
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(4);

    await user.click(screen.getByRole('button', { name: 'back-probe' }));
    // A replaced entry means one Back from the search state skips the
    // category-only entry entirely and lands on the bare /inventory the
    // page started on.
    expect(screen.getByTestId('location')).toHaveTextContent(/\/inventory$/);
  });

  it('the category Select narrows the grouped sections via the URL', async () => {
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Under Maintenance')).findByText('1');

    await user.selectOptions(screen.getByLabelText('Category'), 'Lighting Equipment');

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('category=3'));
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(4);
  });

  it('Clear filters resets both search and category', async () => {
    const user = userEvent.setup();
    renderPage('/inventory?search=GDSL&category=3');
    await within(sectionToggle('Under Maintenance')).findByText('1');

    await user.click(screen.getByRole('button', { name: 'Clear filters' }));

    expect(screen.getByTestId('location')).toHaveTextContent(/\/inventory$/);
    expect(screen.getByLabelText('Search inventory')).toHaveValue('');
  });

  it('a row click opens the edit modal (InventoryFormModal) with its values, from the grouped view', async () => {
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Under Maintenance')).findByText('1');

    const maintenanceSection = await openSection(user, 'Under Maintenance');
    await user.click(within(maintenanceSection).getByText('GDSL60-009'));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByDisplayValue('SL60W LED')).toBeInTheDocument();
  });

  it('Change status blocks a Rented Out unit with an explanatory message and only a Close action', async () => {
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Rented Out')).findByText('1');

    const rentedSection = await openSection(user, 'Rented Out');
    await user.click(within(rentedSection).getByRole('button', { name: 'Change status' }));

    const dialog = await screen.findByRole('dialog', { name: 'Change status' });
    expect(within(dialog).getByText(/currently rented out/i)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Confirm' })).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText('New status')).not.toBeInTheDocument();
    // Clicking the row's own "Change status" button must not also open the
    // edit modal underneath (event.stopPropagation on the row click).
    expect(screen.queryByDisplayValue(RENTED_ROW.model)).not.toBeInTheDocument();
  });

  it('Change status blocks a Retired unit with its own explanatory message', async () => {
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Retired')).findByText('1');

    const retiredSection = await openSection(user, 'Retired');
    await user.click(within(retiredSection).getByRole('button', { name: 'Change status' }));

    const dialog = await screen.findByRole('dialog', { name: 'Change status' });
    expect(within(dialog).getByText(/retired and cannot be reactivated/i)).toBeInTheDocument();
  });

  it('Change status on an editable unit offers the target Select plus a link to book maintenance instead', async () => {
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Under Maintenance')).findByText('1');

    const maintenanceSection = await openSection(user, 'Under Maintenance');
    await user.click(within(maintenanceSection).getByRole('button', { name: 'Change status' }));

    const dialog = await screen.findByRole('dialog', { name: 'Change status' });
    expect(within(dialog).getByLabelText('New status')).toBeInTheDocument();
    const maintenanceLink = within(dialog).getByRole('link', { name: 'Book maintenance instead' });
    expect(maintenanceLink).toHaveAttribute('href', `/maintenance?inventory=${MAINTENANCE_ROW.inventory_id}`);
  });

  it('confirming a status change calls setUnitAvailability and bumps refreshKey so the sections refetch', async () => {
    const user = userEvent.setup();
    inventoryApi.setUnitAvailability.mockResolvedValue({ ...MAINTENANCE_ROW, availability: 'Retired' });
    renderPage();
    await within(sectionToggle('Under Maintenance')).findByText('1');
    inventoryApi.listInventory.mockClear();

    const maintenanceSection = await openSection(user, 'Under Maintenance');
    await user.click(within(maintenanceSection).getByRole('button', { name: 'Change status' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change status' });
    await user.selectOptions(within(dialog).getByLabelText('New status'), 'Retired');
    await user.click(within(dialog).getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(inventoryApi.setUnitAvailability).toHaveBeenCalledWith(9, 'Retired'));
    // All four preview sections re-fetch off the bumped refreshKey; the
    // parked flat-table hook stays quiet, so it's 4 again rather than 5.
    await waitFor(() => expect(inventoryApi.listInventory).toHaveBeenCalledTimes(4));
  });

  it('a unit under maintenance links to its log, and that link does not open the edit modal', async () => {
    // The fleet should be trackable from Inventory alone: the row says a unit
    // is out of service, the log says why and for how long.
    const user = userEvent.setup();
    renderPage();
    const maintenanceSection = await openSection(user, 'Under Maintenance');
    await within(maintenanceSection).findByText('GDSL60-009');

    const link = within(maintenanceSection).getByRole('link', { name: /view log/i });
    expect(link).toHaveAttribute('href', '/maintenance?inventory=9');

    // Only units actually under maintenance get one.
    const availableSection = await openSection(user, 'Available');
    await within(availableSection).findByText('CN-R6M2-001');
    expect(within(availableSection).queryByRole('link', { name: /view log/i })).not.toBeInTheDocument();

    // Inventory rows already own their click (it opens the edit modal), so the
    // link has to stopPropagation or it would navigate AND open a dialog.
    await user.click(link);
    expect(screen.getByTestId('location')).toHaveTextContent('/maintenance?inventory=9');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
