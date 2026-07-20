import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Categories from './Categories.jsx';
import * as categoriesApi from '../api/categories.js';
import { useAuth } from '../context/AuthContext.jsx';
import { ToastProvider } from '../context/ToastContext.jsx';

vi.mock('../api/categories.js', () => ({
  listCategories: vi.fn(),
  createCategory: vi.fn(),
  updateCategory: vi.fn(),
  deleteCategory: vi.fn(),
}));

vi.mock('../context/AuthContext.jsx', () => ({
  useAuth: vi.fn(),
}));

const ROWS = [
  {
    category_id: 1,
    name: 'Camera Bodies',
    description: 'Mirrorless and DSLR camera bodies',
    default_daily_rate: '800.00',
    deposit_percentage: null,
    unit_count: 3,
    created_at: '2026-01-01T00:00:00.000Z',
  },
  {
    category_id: 2,
    name: 'Lenses',
    description: null,
    default_daily_rate: '500.00',
    deposit_percentage: '12.00',
    unit_count: 0,
    created_at: '2026-01-01T00:00:00.000Z',
  },
];

function renderAs(role) {
  useAuth.mockReturnValue({ user: { staff_id: 1, username: 'user', full_name: 'Test User', role } });
  return render(
    <ToastProvider>
      <Categories />
    </ToastProvider>,
  );
}

describe('Categories page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    categoriesApi.listCategories.mockResolvedValue(ROWS);
  });

  it('renders rows from the mocked API with unit counts', async () => {
    renderAs('Staff');

    expect(await screen.findByText('Camera Bodies')).toBeInTheDocument();
    expect(screen.getByText('Lenses')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('0')).toBeInTheDocument();
    // Deposit column: an explicit rate shows as a percent; a null inherits.
    expect(screen.getByText('12%')).toBeInTheDocument();
    expect(screen.getByText('Inherit')).toBeInTheDocument();
  });

  it('submits a category with its deposit rate; blank clears it to null (inherit)', async () => {
    const user = userEvent.setup();
    categoriesApi.createCategory.mockResolvedValue({ ...ROWS[0], category_id: 9 });
    renderAs('Administrator');
    await screen.findByText('Camera Bodies');

    // Create with an explicit rate.
    await user.click(screen.getByRole('button', { name: 'New Category' }));
    await user.type(screen.getByLabelText(/Name/), 'Drones');
    await user.type(screen.getByLabelText(/Deposit rate/), '15');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(categoriesApi.createCategory).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Drones', deposit_percentage: 15 }),
    );

    // Editing Lenses (rate 12) and clearing the field sends null.
    await user.click(screen.getByText('Lenses'));
    const rateField = await screen.findByDisplayValue('12.00');
    await user.clear(rateField);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(categoriesApi.updateCategory).toHaveBeenCalledWith(
      2,
      expect.objectContaining({ deposit_percentage: null }),
    );
  });

  it('hides the Delete action for a Staff-role user', async () => {
    renderAs('Staff');
    await screen.findByText('Camera Bodies');
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
  });

  it('shows the Delete action for an Administrator user', async () => {
    renderAs('Administrator');
    await screen.findByText('Camera Bodies');
    expect(screen.getAllByRole('button', { name: 'Delete' }).length).toBeGreaterThan(0);
  });
});
