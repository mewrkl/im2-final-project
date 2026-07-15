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
// listStaff() call per section — Administrators and Staff both pin
// isActive: true, while the inactive disclosure queries isActive: false
// with no role, so it spans both roles. This fixture mirrors that
// filtering (a falsy `role` skips the role filter, as the API does) so
// each section renders only its own rows, the way the real API would.
function mockListStaff(allRows = ROWS) {
  staffApi.listStaff.mockImplementation(({ role, isActive, page = 1, pageSize = 20 } = {}) => {
    let rows = allRows;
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

  it('renders active rows grouped by role, with role and Active badges', async () => {
    renderStaff();

    expect(await screen.findByText('Maria Santos')).toBeInTheDocument();
    expect(screen.getByText('Juan Cruz')).toBeInTheDocument();

    expect(screen.getByRole('heading', { name: 'Administrators' })).toBeInTheDocument();
    // level: 2 disambiguates the "Staff" section heading from the page's
    // own <h1>Staff</h1> title, which also matches by name.
    expect(screen.getByRole('heading', { name: 'Staff', level: 2 })).toBeInTheDocument();
    expect(staffApi.listStaff).toHaveBeenCalledWith(expect.objectContaining({ role: 'Administrator', isActive: true }));
    expect(staffApi.listStaff).toHaveBeenCalledWith(expect.objectContaining({ role: 'Staff', isActive: true }));

    expect(screen.getAllByText('Active').length).toBeGreaterThanOrEqual(2);
  });

  it("hides Deactivate and shows the own-row caption for the signed-in admin's own row", async () => {
    renderStaff();
    await screen.findByText('Maria Santos');

    expect(screen.getByText("You can't change your own access")).toBeInTheDocument();
    // Other rows still expose a toggle action.
    expect(screen.getAllByRole('button', { name: /Deactivate|Reactivate/ }).length).toBeGreaterThan(0);
  });

  it('keeps inactive accounts collapsed by default, but shows their count on the toggle', async () => {
    renderStaff();
    await screen.findByText('Maria Santos');

    // The count is fetched unconditionally, so it is accurate before the
    // section has ever been expanded — that is the whole point of the badge.
    const toggle = screen.getByRole('button', { name: /Inactive staff/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(within(toggle).getByText('1')).toBeInTheDocument();
    expect(staffApi.listStaff).toHaveBeenCalledWith(expect.objectContaining({ isActive: false }));

    // Collapsed means the row itself is not rendered anywhere yet.
    expect(screen.queryByText('Rosa Dela Cruz')).not.toBeInTheDocument();
  });

  it('expanding the inactive disclosure reveals the inactive accounts, and collapsing hides them again', async () => {
    const user = userEvent.setup();
    renderStaff();
    await screen.findByText('Maria Santos');

    const toggle = screen.getByRole('button', { name: /Inactive staff/ });
    await user.click(toggle);

    const rosa = await screen.findByText('Rosa Dela Cruz');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(within(rosa.closest('tr')).getByText('Inactive')).toBeInTheDocument();
    // Active sections are unaffected — they still show only active rows.
    expect(screen.getByText('Maria Santos')).toBeInTheDocument();
    expect(screen.getByText('Juan Cruz')).toBeInTheDocument();

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Rosa Dela Cruz')).not.toBeInTheDocument();
  });

  it('spans both roles in one inactive section, so a deactivated admin lands there too', async () => {
    const user = userEvent.setup();
    // A second inactive account, this one an Administrator. Scoped to this
    // test rather than pushed onto the shared ROWS fixture, which would
    // leak into every test that ran after it.
    mockListStaff([
      ...ROWS,
      {
        staff_id: 4,
        username: 'oldboss',
        full_name: 'Elena Reyes',
        role: 'Administrator',
        is_active: 0,
        created_at: '2026-01-01T00:00:00.000Z',
      },
    ]);

    renderStaff();
    await screen.findByText('Maria Santos');

    const toggle = screen.getByRole('button', { name: /Inactive staff/ });
    expect(within(toggle).getByText('2')).toBeInTheDocument();

    await user.click(toggle);
    // The inactive query carries no role filter, so both roles appear
    // together; the Role column is what tells them apart.
    expect(await screen.findByText('Elena Reyes')).toBeInTheDocument();
    expect(screen.getByText('Rosa Dela Cruz')).toBeInTheDocument();
    // The deactivated admin must not leak into the active Administrators section.
    expect(staffApi.listStaff).not.toHaveBeenCalledWith(
      expect.objectContaining({ role: 'Administrator', isActive: false }),
    );
  });
});
