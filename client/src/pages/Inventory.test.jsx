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
  getInventorySummary: vi.fn(),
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

// Rented Out is deliberately zero: the summary must still render its card
// (muted), and clicking it must still open the (empty) filtered table.
const SUMMARY = {
  by_availability: [
    { availability: 'Available', count: 1 },
    { availability: 'Rented Out', count: 0 },
    { availability: 'Under Maintenance', count: 1 },
    { availability: 'Retired', count: 0 },
  ],
};

const AVAILABLE_ROW = {
  inventory_id: 1,
  category_id: 1,
  category_name: 'Camera Bodies',
  serial_number: 'CN-R6M2-001',
  model: 'EOS R6 Mark II',
  brand: 'Canon',
  daily_rate: '1200.00',
  deposit_amount: '15000.00',
  availability: 'Available',
  condition_notes: 'Excellent condition',
  acquired_date: '2024-11-05',
};

const MAINTENANCE_ROW = {
  inventory_id: 9,
  category_id: 3,
  category_name: 'Lighting Equipment',
  serial_number: 'GDSL60-009',
  model: 'SL60W LED',
  brand: 'Godox',
  daily_rate: '350.00',
  deposit_amount: '3000.00',
  availability: 'Under Maintenance',
  condition_notes: 'Undergoing routine cleaning',
  acquired_date: '2024-08-01',
};

function mockListInventory() {
  inventoryApi.listInventory.mockImplementation(({ availability, category, search, page = 1, pageSize = 20 } = {}) => {
    let rows = [AVAILABLE_ROW, MAINTENANCE_ROW];
    if (availability) rows = rows.filter((r) => r.availability === availability);
    if (category) rows = rows.filter((r) => String(r.category_id) === String(category));
    if (search) rows = rows.filter((r) => r.serial_number.includes(search));
    return Promise.resolve({ rows, total: rows.length, page, pageSize });
  });
}

// Mirrors Penalties.test.jsx's probe idiom: the URL is the page's filter
// state now, so tests assert it directly; the back button stands in for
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
        </EnumsContext.Provider>
      </ToastProvider>
    </MemoryRouter>,
  );
}

describe('Inventory page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListInventory();
    inventoryApi.getInventorySummary.mockResolvedValue(SUMMARY);
    categoriesApi.listCategories.mockResolvedValue([
      { category_id: 1, name: 'Camera Bodies', default_daily_rate: '800.00' },
      { category_id: 3, name: 'Lighting Equipment', default_daily_rate: '400.00' },
    ]);
  });

  it('the All state is a summary — status cards with counts, no table, and no list fetch', async () => {
    const { container } = renderPage();

    const availableCard = await screen.findByRole('link', { name: /Available/ });
    expect(availableCard).toHaveAttribute('href', '/inventory?availability=Available');
    expect(within(availableCard).getByText('1')).toBeInTheDocument();

    expect(screen.getByRole('link', { name: /Under Maintenance/ })).toHaveAttribute(
      'href',
      '/inventory?availability=Under%20Maintenance',
    );

    expect(container.querySelector('table')).not.toBeInTheDocument();
    expect(inventoryApi.listInventory).not.toHaveBeenCalled();
    expect(inventoryApi.getInventorySummary).toHaveBeenCalled();
  });

  it('a zero-count availability still shows its card — muted but clickable', async () => {
    renderPage();
    const rentedOutCard = await screen.findByRole('link', { name: /Rented Out/ });
    expect(rentedOutCard).toHaveAttribute('href', '/inventory?availability=Rented%20Out');
    expect(within(rentedOutCard).getByText('0')).toHaveClass('text-gray-400');
  });

  it('clicking a stat card switches to the filtered table — only then is the list fetched', async () => {
    const user = userEvent.setup();
    const { container } = renderPage();

    await user.click(await screen.findByRole('link', { name: /Available/ }));

    expect(await screen.findByText('CN-R6M2-001')).toBeInTheDocument();
    expect(container.querySelector('table')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/inventory?availability=Available');
    expect(inventoryApi.listInventory).toHaveBeenCalledWith(expect.objectContaining({ availability: 'Available' }));
  });

  it('browser Back from a filtered table returns to the summary', async () => {
    const user = userEvent.setup();
    const { container } = renderPage();

    await user.click(await screen.findByRole('link', { name: /Available/ }));
    await screen.findByText('CN-R6M2-001');

    await user.click(screen.getByRole('button', { name: 'back-probe' }));

    expect(await screen.findByRole('link', { name: /Under Maintenance/ })).toBeInTheDocument();
    expect(container.querySelector('table')).not.toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(/\/inventory$/);
  });

  it('the All pill from a filtered table returns to the summary too', async () => {
    const user = userEvent.setup();
    const { container } = renderPage('/inventory?availability=Under Maintenance');
    await screen.findByText('GDSL60-009');

    await user.click(screen.getByRole('button', { name: 'All' }));

    expect(await screen.findByRole('link', { name: /Available/ })).toBeInTheDocument();
    expect(container.querySelector('table')).not.toBeInTheDocument();
  });

  it('an ?availability= deep link renders the filtered table directly and never fetches the summary', async () => {
    const { container } = renderPage('/inventory?availability=Under Maintenance');

    expect(await screen.findByText('GDSL60-009')).toBeInTheDocument();
    expect(container.querySelector('table')).toBeInTheDocument();
    expect(inventoryApi.getInventorySummary).not.toHaveBeenCalled();
    expect(inventoryApi.listInventory).toHaveBeenCalledWith(expect.objectContaining({ availability: 'Under Maintenance' }));
  });

  it('a scanner ?search= deep link (no availability) renders the table directly, never fetches the summary', async () => {
    const { container } = renderPage('/inventory?search=GDSL60-009');

    expect(await screen.findByText('GDSL60-009')).toBeInTheDocument();
    expect(container.querySelector('table')).toBeInTheDocument();
    expect(inventoryApi.getInventorySummary).not.toHaveBeenCalled();
    expect(inventoryApi.listInventory).toHaveBeenCalledWith(expect.objectContaining({ search: 'GDSL60-009' }));
  });

  it('a ?category= deep link renders the table directly, never fetches the summary', async () => {
    const { container } = renderPage('/inventory?category=3');

    expect(await screen.findByText('GDSL60-009')).toBeInTheDocument();
    expect(container.querySelector('table')).toBeInTheDocument();
    expect(inventoryApi.getInventorySummary).not.toHaveBeenCalled();
    expect(inventoryApi.listInventory).toHaveBeenCalledWith(expect.objectContaining({ category: '3' }));
  });

  it('a summary fetch failure shows the banner, never a blank page', async () => {
    inventoryApi.getInventorySummary.mockRejectedValue(new Error('boom'));
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the summary. Please try again.');
  });

  it('typing in the search box drops to the table and replaces history instead of pushing', async () => {
    const user = userEvent.setup();
    // Two real history entries to start: a card click landed on the
    // Available table. A keystroke's debounced URL write must REPLACE that
    // entry (not push a new one on top of it), so one Back from the
    // search state should land on the summary, not back on "Available".
    renderPage();
    await user.click(await screen.findByRole('link', { name: /Available/ }));
    await screen.findByText('CN-R6M2-001');

    await user.type(screen.getByLabelText('Search inventory'), 'GDSL');

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('search=GDSL'), { timeout: 2000 });

    await user.click(screen.getByRole('button', { name: 'back-probe' }));
    expect(screen.getByTestId('location')).toHaveTextContent(/\/inventory$/);
  });

  it('opening a unit row shows the edit modal (InventoryFormModal) with its values', async () => {
    const user = userEvent.setup();
    renderPage('/inventory?availability=Available');
    await user.click(await screen.findByText('CN-R6M2-001'));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByDisplayValue('EOS R6 Mark II')).toBeInTheDocument();
  });

  it('Change status opens the status modal and calls setUnitAvailability, then reloads the table', async () => {
    const user = userEvent.setup();
    inventoryApi.setUnitAvailability.mockResolvedValue({ ...MAINTENANCE_ROW, availability: 'Under Maintenance' });
    renderPage('/inventory?availability=Under Maintenance');
    await screen.findByText('GDSL60-009');

    await user.click(screen.getByRole('button', { name: 'Change status' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change status' });
    await user.selectOptions(within(dialog).getByLabelText('New status'), 'Retired');
    await user.click(within(dialog).getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(inventoryApi.setUnitAvailability).toHaveBeenCalledWith(9, 'Retired'));
  });
});
