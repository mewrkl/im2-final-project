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

describe('Customers page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    customersApi.listCustomers.mockResolvedValue({ rows: ROWS, total: ROWS.length, page: 1, pageSize: 20 });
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
