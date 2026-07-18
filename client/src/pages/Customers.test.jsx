import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Customers from './Customers.jsx';
import * as customersApi from '../api/customers.js';
import { ApiError } from '../api/client.js';
import { ToastProvider } from '../context/ToastContext.jsx';

vi.mock('../api/customers.js', () => ({
  listCustomers: vi.fn(),
  getCustomer: vi.fn(),
  createCustomer: vi.fn(),
  updateCustomer: vi.fn(),
  setCustomerActive: vi.fn(),
  listCustomerRentals: vi.fn(),
}));

// EnumsContext isn't needed by Customers.jsx (gov-ID types are a client
// constant, not an enum) so Select is used here with explicit `options` only.

const ROWS = [
  {
    customer_id: 1,
    first_name: 'Ana',
    last_name: 'Reyes',
    phone: '09171234501',
    email: 'ana.reyes@gmail.com',
    address: 'Parañaque City',
    gov_id_type: "Driver's License",
    gov_id_last4: '4821',
    is_active: 1,
    created_at: '2026-01-01T00:00:00.000Z',
  },
  {
    customer_id: 6,
    first_name: 'Ramon',
    last_name: 'Aquino',
    phone: '09226789006',
    email: 'ramon.aquino@gmail.com',
    address: 'Iloilo City',
    gov_id_type: null,
    gov_id_last4: null,
    is_active: 0,
    created_at: '2026-01-01T00:00:00.000Z',
  },
];

function DetailStub() {
  return <div>Customer Detail Stub</div>;
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/customers']}>
      <ToastProvider>
        <Routes>
          <Route path="/customers" element={<Customers />} />
          <Route path="/customers/:id" element={<DetailStub />} />
        </Routes>
      </ToastProvider>
    </MemoryRouter>,
  );
}

// The real server filters by `isActive` (plus search); the page issues one
// listCustomers() call per Active/Inactive section in the "All" view. This
// fixture filters by isActive so each section renders only its own rows,
// the way the real API would.
function mockListCustomers() {
  customersApi.listCustomers.mockImplementation((search, { isActive, page = 1, pageSize = 20 } = {}) => {
    const rows = typeof isActive === 'boolean' ? ROWS.filter((r) => Boolean(r.is_active) === isActive) : ROWS;
    return Promise.resolve({ rows, total: rows.length, page, pageSize });
  });
}

describe('Customers page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListCustomers();
  });

  it('renders rows from the mocked API with a masked gov-ID cell and an Inactive badge', async () => {
    renderPage();

    expect(await screen.findByText('Reyes, Ana')).toBeInTheDocument();
    expect(screen.getByText('Aquino, Ramon')).toBeInTheDocument();

    // Masked gov-ID display, never the full number.
    expect(
      screen.getByText((_, node) => node?.textContent === "Driver's License ••••4821", { selector: 'span' }),
    ).toBeInTheDocument();

    // Inactive row shows the badge — scoped to the row, since "Inactive"
    // also matches the new active/inactive filter pill's own label.
    const inactiveRow = screen.getByText('Aquino, Ramon').closest('tr');
    expect(within(inactiveRow).getByText('Inactive')).toBeInTheDocument();
    const activeRow = screen.getByText('Reyes, Ana').closest('tr');
    expect(within(activeRow).getByText('Active')).toBeInTheDocument();
  });

  it('All view shows Active and Inactive as separate preview sections', async () => {
    renderPage();

    expect(await screen.findByText('Reyes, Ana')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Active' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Inactive' })).toBeInTheDocument();
    expect(customersApi.listCustomers).toHaveBeenCalledWith('', expect.objectContaining({ isActive: true }));
    expect(customersApi.listCustomers).toHaveBeenCalledWith('', expect.objectContaining({ isActive: false }));
  });

  it('clicking "View all" on Inactive switches to a single paginated Inactive table', async () => {
    const user = userEvent.setup();
    // Six inactive customers so the 5-row preview overflows and shows "View all".
    const manyInactive = Array.from({ length: 6 }, (_, i) => ({
      customer_id: 100 + i,
      first_name: 'Test',
      last_name: `Overflow${i}`,
      phone: null,
      email: null,
      gov_id_type: null,
      gov_id_last4: null,
      is_active: 0,
      created_at: '2026-01-01T00:00:00.000Z',
    }));
    customersApi.listCustomers.mockImplementation((search, { isActive, page = 1, pageSize = 20 } = {}) => {
      const pool = [...ROWS, ...manyInactive];
      const rows = typeof isActive === 'boolean' ? pool.filter((r) => Boolean(r.is_active) === isActive) : pool;
      return Promise.resolve({ rows: rows.slice(0, pageSize), total: rows.length, page, pageSize });
    });

    renderPage();
    await screen.findByText('Reyes, Ana');

    customersApi.listCustomers.mockClear();
    await user.click(screen.getByRole('button', { name: 'View all →' }));

    expect(await screen.findByText('Overflow0, Test')).toBeInTheDocument();
    expect(screen.queryByText('Reyes, Ana')).not.toBeInTheDocument();
    expect(customersApi.listCustomers).toHaveBeenCalledWith('', expect.objectContaining({ isActive: false }));
  });

  it('a row click navigates to the customer detail page', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByText('Reyes, Ana'));
    expect(await screen.findByText('Customer Detail Stub')).toBeInTheDocument();
  });

  it('the Edit button opens the edit modal without navigating, and does not require re-entering the gov-ID number', async () => {
    const user = userEvent.setup();
    renderPage();

    const row = (await screen.findByText('Reyes, Ana')).closest('tr');
    await user.click(within(row).getByRole('button', { name: 'Edit' }));

    const dialog = await screen.findByRole('dialog', { name: 'Edit Customer' });
    expect(within(dialog).getByText(/Driver's License ••••4821/)).toBeInTheDocument();
    expect(screen.queryByText('Customer Detail Stub')).not.toBeInTheDocument();

    // Submitting without touching the gov-ID fields must succeed (no client-side error).
    customersApi.updateCustomer.mockResolvedValue({ ...ROWS[0], phone: '09170000000' });
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(customersApi.updateCustomer).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ gov_id_type: '', gov_id_number: '' }),
    );
    expect(await screen.findByRole('status')).toHaveTextContent('Changes saved');
  });

  it('shows a visible error in the confirm dialog when the activate/deactivate call fails, and keeps the dialog open', async () => {
    const user = userEvent.setup();
    customersApi.setCustomerActive.mockRejectedValue(new ApiError(500, 'Could not update this customer.'));
    renderPage();

    const row = (await screen.findByText('Reyes, Ana')).closest('tr');
    await user.click(within(row).getByRole('button', { name: 'Deactivate' }));

    const dialog = await screen.findByRole('dialog', { name: 'Deactivate customer?' });
    await user.click(within(dialog).getByRole('button', { name: 'Deactivate' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not update this customer.');
    // Dialog stays open on failure so the staffer can retry.
    expect(screen.getByRole('dialog', { name: 'Deactivate customer?' })).toBeInTheDocument();
  });
});
