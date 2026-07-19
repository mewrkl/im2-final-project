import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Customers from './Customers.jsx';
import * as customersApi from '../api/customers.js';
import { ApiError } from '../api/client.js';
import { ToastProvider } from '../context/ToastContext.jsx';

vi.mock('../api/customers.js', () => ({
  listCustomers: vi.fn(),
  getCustomersSummary: vi.fn(),
  getCustomer: vi.fn(),
  createCustomer: vi.fn(),
  updateCustomer: vi.fn(),
  setCustomerActive: vi.fn(),
  listCustomerRentals: vi.fn(),
}));

// Inactive is deliberately zero: the summary must still render its card
// (muted), and clicking it must still open the (empty) filtered table.
const SUMMARY = {
  total: 8,
  active: 8,
  inactive: 0,
  new_this_month: 3,
  new_per_month: [
    { month: '2026-06', count: 2 },
    { month: '2026-07', count: 3 },
  ],
};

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

// Mirrors Dashboard.test.jsx's probe idiom: the URL is the page's filter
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

function renderPage(initialEntry = '/customers') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <ToastProvider>
        <Routes>
          <Route path="/customers" element={<Customers />} />
          <Route path="/customers/:id" element={<DetailStub />} />
        </Routes>
        <LocationProbe />
        <BackButton />
      </ToastProvider>
    </MemoryRouter>,
  );
}

// The real server filters by `isActive` AND-combined with `search`. This
// fixture mirrors that so a filtered-table test only sees the rows the real
// API would return.
function mockListCustomers() {
  customersApi.listCustomers.mockImplementation((search, { isActive, page = 1, pageSize = 20 } = {}) => {
    let rows = ROWS;
    if (typeof isActive === 'boolean') {
      rows = rows.filter((r) => Boolean(r.is_active) === isActive);
    }
    if (search) {
      rows = rows.filter((r) => `${r.first_name} ${r.last_name}`.toLowerCase().includes(search.toLowerCase()));
    }
    return Promise.resolve({ rows, total: rows.length, page, pageSize });
  });
}

describe('Customers page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListCustomers();
    customersApi.getCustomersSummary.mockResolvedValue(SUMMARY);
  });

  it('the All state is a summary — 4 cards (Active/Inactive as links, Total/New as non-links), no table, no list fetch', async () => {
    const { container } = renderPage();

    const activeCard = await screen.findByRole('link', { name: /Active/ });
    expect(activeCard).toHaveAttribute('href', '/customers?active=active');
    expect(within(activeCard).getByText('8')).toBeInTheDocument();

    const inactiveCard = screen.getByRole('link', { name: /Inactive/ });
    expect(inactiveCard).toHaveAttribute('href', '/customers?active=inactive');

    // Total customers / New this month are info tiles — count is there, but
    // there is no link wrapping either card's label.
    expect(screen.queryByRole('link', { name: /Total customers/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /New this month/ })).not.toBeInTheDocument();
    expect(screen.getByText('Total customers')).toBeInTheDocument();
    expect(screen.getByText('New this month')).toBeInTheDocument();

    expect(container.querySelector('table')).not.toBeInTheDocument();
    expect(customersApi.listCustomers).not.toHaveBeenCalled();
    expect(customersApi.getCustomersSummary).toHaveBeenCalled();
  });

  it('a zero-count status still shows its card — muted but clickable', async () => {
    renderPage();
    const inactiveCard = await screen.findByRole('link', { name: /Inactive/ });
    expect(inactiveCard).toHaveAttribute('href', '/customers?active=inactive');
    expect(within(inactiveCard).getByText('0')).toHaveClass('text-gray-400');
  });

  it('clicking the Active card switches to the filtered table — only then is the list fetched', async () => {
    const user = userEvent.setup();
    const { container } = renderPage();

    await user.click(await screen.findByRole('link', { name: /Active/ }));

    expect(await screen.findByText('Reyes, Ana')).toBeInTheDocument();
    expect(container.querySelector('table')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/customers?active=active');
    expect(customersApi.listCustomers).toHaveBeenCalledWith('', expect.objectContaining({ isActive: true }));
  });

  it('browser Back from a filtered table returns to the summary', async () => {
    const user = userEvent.setup();
    const { container } = renderPage();

    await user.click(await screen.findByRole('link', { name: /Active/ }));
    await screen.findByText('Reyes, Ana');

    await user.click(screen.getByRole('button', { name: 'back-probe' }));

    expect(await screen.findByRole('link', { name: /Active/ })).toBeInTheDocument();
    expect(container.querySelector('table')).not.toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(/\/customers$/);
  });

  it('a ?active= deep link renders the filtered table directly and never fetches the summary', async () => {
    const { container } = renderPage('/customers?active=inactive');

    expect(await screen.findByText('Aquino, Ramon')).toBeInTheDocument();
    expect(container.querySelector('table')).toBeInTheDocument();
    expect(customersApi.getCustomersSummary).not.toHaveBeenCalled();
    expect(customersApi.listCustomers).toHaveBeenCalledWith('', expect.objectContaining({ isActive: false }));
  });

  it('a ?search= deep link (no active filter) renders the full paginated table directly', async () => {
    const { container } = renderPage('/customers?search=Reyes');

    expect(await screen.findByText('Reyes, Ana')).toBeInTheDocument();
    expect(container.querySelector('table')).toBeInTheDocument();
    expect(customersApi.getCustomersSummary).not.toHaveBeenCalled();
    expect(customersApi.listCustomers).toHaveBeenCalledWith('Reyes', expect.objectContaining({ isActive: undefined }));
  });

  it('a summary fetch failure shows the banner, never a blank page', async () => {
    customersApi.getCustomersSummary.mockRejectedValue(new Error('boom'));
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the summary. Please try again.');
  });

  it('the Edit button opens the edit modal without navigating, and does not require re-entering the gov-ID number', async () => {
    const user = userEvent.setup();
    renderPage('/customers?active=active');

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
    renderPage('/customers?active=active');

    const row = (await screen.findByText('Reyes, Ana')).closest('tr');
    await user.click(within(row).getByRole('button', { name: 'Deactivate' }));

    const dialog = await screen.findByRole('dialog', { name: 'Deactivate customer?' });
    await user.click(within(dialog).getByRole('button', { name: 'Deactivate' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not update this customer.');
    // Dialog stays open on failure so the staffer can retry.
    expect(screen.getByRole('dialog', { name: 'Deactivate customer?' })).toBeInTheDocument();
  });

  it('a successful activate/deactivate closes the dialog and refreshes the table in place', async () => {
    const user = userEvent.setup();
    customersApi.setCustomerActive.mockResolvedValue({ ...ROWS[0], is_active: 0 });
    renderPage('/customers?active=active');

    const row = (await screen.findByText('Reyes, Ana')).closest('tr');
    await user.click(within(row).getByRole('button', { name: 'Deactivate' }));

    const dialog = await screen.findByRole('dialog', { name: 'Deactivate customer?' });
    await user.click(within(dialog).getByRole('button', { name: 'Deactivate' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    // The remount-on-refreshKey idiom triggers a fresh fetch of the same
    // filtered view rather than a local reload.
    await waitFor(() => expect(customersApi.listCustomers).toHaveBeenCalledWith('', expect.objectContaining({ isActive: true })));
  });
});
