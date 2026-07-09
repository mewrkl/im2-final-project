import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Staff from './Staff.jsx';
import * as staffApi from '../api/staff.js';
import { useAuth } from '../context/AuthContext.jsx';
import { EnumsContext } from '../context/EnumsContext.jsx';
import { ToastProvider } from '../context/ToastContext.jsx';

// Renders the router's current path+search so URL round-trip assertions
// (write-back on filter change) can read it without reaching into history
// internals.
function LocationDisplay() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname + location.search}</div>;
}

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

// The real server AND-combines role + isActive; the page issues one
// listStaff() call per role section (Administrators, Staff), each carrying
// the active/inactive pill filter. This fixture mirrors that filtering so
// each section renders only its own rows, the way the real API would.
function mockListStaff() {
  staffApi.listStaff.mockImplementation(({ role, isActive, page = 1, pageSize = 20 } = {}) => {
    let rows = ROWS;
    if (role) rows = rows.filter((r) => r.role === role);
    if (isActive !== undefined) rows = rows.filter((r) => Boolean(r.is_active) === isActive);
    return Promise.resolve({ rows, total: rows.length, page, pageSize });
  });
}

function renderStaff(initialEntries = ['/staff']) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <ToastProvider>
        <EnumsContext.Provider value={MOCK_ENUMS}>
          <Staff />
        </EnumsContext.Provider>
      </ToastProvider>
      <LocationDisplay />
    </MemoryRouter>,
  );
}

describe('Staff page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListStaff();
    useAuth.mockReturnValue({ user: { staff_id: 1, username: 'admin', full_name: 'Maria Santos', role: 'Administrator' } });
  });

  it('renders mocked rows grouped by role, with role and active/inactive badges', async () => {
    renderStaff();

    expect(await screen.findByText('Maria Santos')).toBeInTheDocument();
    expect(screen.getByText('Juan Cruz')).toBeInTheDocument();
    expect(screen.getByText('Rosa Dela Cruz')).toBeInTheDocument();

    expect(screen.getByRole('heading', { name: 'Administrators' })).toBeInTheDocument();
    // level: 2 disambiguates the "Staff" section heading from the page's
    // own <h1>Staff</h1> title, which also matches by name.
    expect(screen.getByRole('heading', { name: 'Staff', level: 2 })).toBeInTheDocument();
    expect(staffApi.listStaff).toHaveBeenCalledWith(expect.objectContaining({ role: 'Administrator' }));
    expect(staffApi.listStaff).toHaveBeenCalledWith(expect.objectContaining({ role: 'Staff' }));

    expect(screen.getAllByText('Active').length).toBeGreaterThanOrEqual(2);
    // "Inactive" also matches the filter pill button — assert on the badge
    // specifically via its row context.
    const rosaRow = screen.getByText('Rosa Dela Cruz').closest('tr');
    expect(within(rosaRow).getByText('Inactive')).toBeInTheDocument();
  });

  it("hides Deactivate and shows the own-row caption for the signed-in admin's own row", async () => {
    renderStaff();
    await screen.findByText('Maria Santos');

    expect(screen.getByText("You can't change your own access")).toBeInTheDocument();
    // Other rows still expose a toggle action.
    expect(screen.getAllByRole('button', { name: /Deactivate|Reactivate/ }).length).toBeGreaterThan(0);
  });

  it('the active/inactive pill filter re-queries both role sections', async () => {
    const user = userEvent.setup();
    renderStaff();
    await screen.findByText('Maria Santos');

    staffApi.listStaff.mockClear();
    await user.click(screen.getByRole('button', { name: 'Inactive' }));

    expect(await screen.findByText('Rosa Dela Cruz')).toBeInTheDocument();
    expect(screen.queryByText('Maria Santos')).not.toBeInTheDocument();
    expect(staffApi.listStaff).toHaveBeenCalledWith(expect.objectContaining({ role: 'Administrator', isActive: false }));
    expect(staffApi.listStaff).toHaveBeenCalledWith(expect.objectContaining({ role: 'Staff', isActive: false }));
  });

  it('clicking the Inactive pill writes ?active=inactive to the URL, and All removes it', async () => {
    const user = userEvent.setup();
    renderStaff();
    await screen.findByText('Maria Santos');
    expect(screen.getByTestId('location')).toHaveTextContent('/staff');

    await user.click(screen.getByRole('button', { name: 'Inactive' }));
    expect(await screen.findByTestId('location')).toHaveTextContent('/staff?active=inactive');

    await user.click(screen.getByRole('button', { name: 'All' }));
    expect(await screen.findByTestId('location')).toHaveTextContent('/staff');
    expect(screen.getByTestId('location')).not.toHaveTextContent('active=');
  });

  it('loading with ?active=inactive preselects the Inactive pill and filters both sections', async () => {
    renderStaff(['/staff?active=inactive']);

    expect(await screen.findByText('Rosa Dela Cruz')).toBeInTheDocument();
    expect(screen.queryByText('Maria Santos')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Inactive' })).toHaveAttribute('aria-pressed', 'true');
    expect(staffApi.listStaff).toHaveBeenCalledWith(expect.objectContaining({ role: 'Administrator', isActive: false }));
    expect(staffApi.listStaff).toHaveBeenCalledWith(expect.objectContaining({ role: 'Staff', isActive: false }));
  });
});
