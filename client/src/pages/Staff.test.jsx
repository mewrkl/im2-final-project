import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Staff from './Staff.jsx';
import * as staffApi from '../api/staff.js';
import { useAuth } from '../context/AuthContext.jsx';
import { EnumsContext } from '../context/EnumsContext.jsx';
import { ToastProvider } from '../context/ToastContext.jsx';

vi.mock('../api/staff.js', () => ({
  listStaff: vi.fn(),
  createStaff: vi.fn(),
  getStaff: vi.fn(),
  updateStaff: vi.fn(),
  setStaffActive: vi.fn(),
}));

vi.mock('../context/AuthContext.jsx', () => ({
  useAuth: vi.fn(),
}));

const MOCK_ENUMS = {
  staffRole: ['Staff', 'Administrator'],
};

const ROWS = [
  {
    staff_id: 1,
    username: 'admin',
    full_name: 'Maria Santos',
    role: 'Administrator',
    is_active: 1,
    created_at: '2026-01-01T00:00:00.000Z',
  },
  {
    staff_id: 2,
    username: 'jcruz',
    full_name: 'Juan Cruz',
    role: 'Staff',
    is_active: 1,
    created_at: '2026-01-01T00:00:00.000Z',
  },
  {
    staff_id: 3,
    username: 'rdela',
    full_name: 'Rosa Dela Cruz',
    role: 'Staff',
    is_active: 0,
    created_at: '2026-01-01T00:00:00.000Z',
  },
];

function renderStaff() {
  return render(
    <ToastProvider>
      <EnumsContext.Provider value={MOCK_ENUMS}>
        <Staff />
      </EnumsContext.Provider>
    </ToastProvider>,
  );
}

describe('Staff page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    staffApi.listStaff.mockResolvedValue(ROWS);
    useAuth.mockReturnValue({ user: { staff_id: 1, username: 'admin', full_name: 'Maria Santos', role: 'Administrator' } });
  });

  it('renders mocked rows with role and active/inactive badges', async () => {
    renderStaff();

    expect(await screen.findByText('Maria Santos')).toBeInTheDocument();
    expect(screen.getByText('Juan Cruz')).toBeInTheDocument();
    expect(screen.getByText('Rosa Dela Cruz')).toBeInTheDocument();

    expect(screen.getByText('Administrator')).toBeInTheDocument();
    expect(screen.getAllByText('Staff').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Active').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Inactive')).toBeInTheDocument();
  });

  it("hides Deactivate and shows the own-row caption for the signed-in admin's own row", async () => {
    renderStaff();
    await screen.findByText('Maria Santos');

    expect(screen.getByText("You can't change your own access")).toBeInTheDocument();
    // Other rows still expose a toggle action.
    expect(screen.getAllByRole('button', { name: /Deactivate|Reactivate/ }).length).toBeGreaterThan(0);
  });
});
