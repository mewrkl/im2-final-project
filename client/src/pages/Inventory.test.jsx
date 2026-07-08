import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

function renderInventory() {
  return render(
    <ToastProvider>
      <EnumsContext.Provider value={MOCK_ENUMS}>
        <Inventory />
      </EnumsContext.Provider>
    </ToastProvider>,
  );
}

describe('Inventory page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    inventoryApi.listInventory.mockResolvedValue(ROWS);
    categoriesApi.listCategories.mockResolvedValue([
      { category_id: 1, name: 'Camera Bodies', default_daily_rate: '800.00' },
      { category_id: 3, name: 'Lighting Equipment', default_daily_rate: '400.00' },
    ]);
  });

  it('renders mocked rows with the right StatusBadge per availability', async () => {
    renderInventory();

    expect(await screen.findByText('CN-R6M2-001')).toBeInTheDocument();
    expect(screen.getByText('GDSL60-009')).toBeInTheDocument();
    const table = within(screen.getByRole('table'));
    expect(table.getByText('Rented Out')).toBeInTheDocument();
    expect(table.getByText('Under Maintenance')).toBeInTheDocument();
  });

  it('changing the availability filter re-calls the API with the query param', async () => {
    const user = userEvent.setup();
    renderInventory();
    await screen.findByText('CN-R6M2-001');

    inventoryApi.listInventory.mockClear();
    inventoryApi.listInventory.mockResolvedValue(ROWS);

    await user.selectOptions(screen.getByLabelText('Availability'), 'Under Maintenance');

    expect(inventoryApi.listInventory).toHaveBeenCalledWith(
      expect.objectContaining({ availability: 'Under Maintenance' }),
    );
  });
});
