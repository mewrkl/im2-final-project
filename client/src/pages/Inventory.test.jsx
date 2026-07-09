import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Inventory from './Inventory.jsx';
import * as inventoryApi from '../api/inventory.js';
import * as categoriesApi from '../api/categories.js';
import { EnumsContext } from '../context/EnumsContext.jsx';
import { ToastProvider } from '../context/ToastContext.jsx';

vi.mock('../api/inventory.js', () => ({
  listInventory: vi.fn(),
  getUnit: vi.fn(),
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

const ROWS = [
  {
    inventory_id: 1,
    category_id: 1,
    category_name: 'Camera Bodies',
    serial_number: 'CN-R6M2-001',
    model: 'EOS R6 Mark II',
    brand: 'Canon',
    daily_rate: '1200.00',
    deposit_amount: '15000.00',
    availability: 'Rented Out',
    condition_notes: 'Excellent condition',
    acquired_date: '2024-11-05',
  },
  {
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
  },
];

// The real server filters by `availability` (plus category/search); the
// page issues one listInventory() call per availability section in the All
// view. This fixture filters by availability so each section renders only
// its own rows, the way the real API would.
function mockListInventory() {
  inventoryApi.listInventory.mockImplementation(({ availability, page = 1, pageSize = 20 } = {}) => {
    const rows = availability ? ROWS.filter((r) => r.availability === availability) : ROWS;
    return Promise.resolve({ rows, total: rows.length, page, pageSize });
  });
}

function renderInventory(initialEntries = ['/inventory']) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <ToastProvider>
        <EnumsContext.Provider value={MOCK_ENUMS}>
          <Inventory />
        </EnumsContext.Provider>
      </ToastProvider>
    </MemoryRouter>,
  );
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

  it('All view shows stacked availability sections with the right StatusBadge per row', async () => {
    renderInventory();

    expect(await screen.findByText('CN-R6M2-001')).toBeInTheDocument();
    expect(screen.getByText('GDSL60-009')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Available' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Rented Out' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Under Maintenance' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Retired' })).toBeInTheDocument();
  });

  it('selecting the Under Maintenance pill shows a single paginated table for that status', async () => {
    const user = userEvent.setup();
    renderInventory();
    await screen.findByText('GDSL60-009');

    inventoryApi.listInventory.mockClear();
    await user.click(screen.getByRole('button', { name: 'Under Maintenance' }));

    expect(await screen.findByText('GDSL60-009')).toBeInTheDocument();
    expect(screen.queryByText('CN-R6M2-001')).not.toBeInTheDocument();
    expect(inventoryApi.listInventory).toHaveBeenCalledWith(expect.objectContaining({ availability: 'Under Maintenance' }));
  });

  it('an ?availability= deep-link pre-selects the filter pill on load', async () => {
    renderInventory(['/inventory?availability=Rented Out']);

    expect(await screen.findByText('CN-R6M2-001')).toBeInTheDocument();
    expect(inventoryApi.listInventory).toHaveBeenCalledWith(expect.objectContaining({ availability: 'Rented Out' }));
    expect(screen.getByRole('button', { name: 'Rented Out', pressed: true })).toBeInTheDocument();
  });
});
