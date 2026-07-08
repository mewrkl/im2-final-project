import { render, screen } from '@testing-library/react';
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
    unit_count: 3,
    created_at: '2026-01-01T00:00:00.000Z',
  },
  {
    category_id: 2,
    name: 'Lenses',
    description: null,
    default_daily_rate: '500.00',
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
