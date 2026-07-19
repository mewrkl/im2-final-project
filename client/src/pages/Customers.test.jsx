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
  getCustomer: vi.fn(),
  createCustomer: vi.fn(),
  updateCustomer: vi.fn(),
  setCustomerActive: vi.fn(),
  listCustomerRentals: vi.fn(),
}));

// 7 active (so the 5-row preview clips two off and "View all" shows) + 2
// inactive (so the preview shows every inactive row and "View all" does NOT
// show for that section) — the two branches of the "onViewAll only when
// total exceeds rows rendered" rule from the same fixture set.
const ACTIVE_ROWS = [
  { customer_id: 1, first_name: 'Ana', last_name: 'Reyes', phone: '09171234501', email: 'ana.reyes@gmail.com', gov_id_type: "Driver's License", gov_id_last4: '4821', is_active: 1 },
  { customer_id: 2, first_name: 'Ben', last_name: 'Cruz', phone: '09171234502', email: 'ben.cruz@gmail.com', gov_id_type: null, gov_id_last4: null, is_active: 1 },
  { customer_id: 3, first_name: 'Carla', last_name: 'Dizon', phone: '09171234503', email: 'carla.dizon@gmail.com', gov_id_type: null, gov_id_last4: null, is_active: 1 },
  { customer_id: 4, first_name: 'Dan', last_name: 'Enriquez', phone: '09171234504', email: 'dan.enriquez@gmail.com', gov_id_type: null, gov_id_last4: null, is_active: 1 },
  { customer_id: 5, first_name: 'Elena', last_name: 'Flores', phone: '09171234505', email: 'elena.flores@gmail.com', gov_id_type: null, gov_id_last4: null, is_active: 1 },
  { customer_id: 6, first_name: 'Fred', last_name: 'Garcia', phone: '09171234506', email: 'fred.garcia@gmail.com', gov_id_type: null, gov_id_last4: null, is_active: 1 },
  { customer_id: 7, first_name: 'Grace', last_name: 'Herrera', phone: '09171234507', email: 'grace.herrera@gmail.com', gov_id_type: null, gov_id_last4: null, is_active: 1 },
];

const INACTIVE_ROWS = [
  { customer_id: 8, first_name: 'Ramon', last_name: 'Aquino', phone: '09226789006', email: 'ramon.aquino@gmail.com', gov_id_type: null, gov_id_last4: null, is_active: 0 },
  { customer_id: 9, first_name: 'Sofia', last_name: 'Ilagan', phone: '09226789007', email: 'sofia.ilagan@gmail.com', gov_id_type: null, gov_id_last4: null, is_active: 0 },
];

const ALL_ROWS = [...ACTIVE_ROWS, ...INACTIVE_ROWS];

function DetailStub() {
  return <div>Customer Detail Stub</div>;
}

// Mirrors Dashboard.test.jsx's probe idiom: the URL is the page's filter
// state, so tests assert it directly; the back button stands in for the
// browser's Back control (MemoryRouter keeps a real history stack).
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

// Mirrors the real server: isActive AND-combined with search, and genuinely
// paginated (slice by page/pageSize) — both the 5-row grouped previews and
// the full paginated table depend on the mock actually slicing rather than
// just filtering, or "View all" / page-2 coverage would be testing nothing.
function mockListCustomers() {
  customersApi.listCustomers.mockImplementation((search, { isActive, page = 1, pageSize = 20 } = {}) => {
    let rows = ALL_ROWS;
    if (typeof isActive === 'boolean') {
      rows = rows.filter((r) => Boolean(r.is_active) === isActive);
    }
    if (search) {
      rows = rows.filter((r) => `${r.first_name} ${r.last_name}`.toLowerCase().includes(search.toLowerCase()));
    }
    const total = rows.length;
    const start = (page - 1) * pageSize;
    return Promise.resolve({ rows: rows.slice(start, start + pageSize), total, page, pageSize });
  });
}

// Each grouped section's disclosure is an `<h2><button aria-expanded
// aria-controls>…</button></h2>` — the button's own text includes the
// title, count, and summary, so it can't be matched by an exact role name.
// The plain-text filter pill for the same word has no `aria-expanded`
// attribute, which is what disambiguates the two.
function sectionToggle(title) {
  return screen
    .getAllByRole('button')
    .find((btn) => btn.hasAttribute('aria-expanded') && within(btn).queryByText(title));
}

function sectionEl(title) {
  return sectionToggle(title).closest('section');
}

async function openSection(user, title) {
  await user.click(sectionToggle(title));
  return sectionEl(title);
}

describe('Customers page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    mockListCustomers();
  });

  it('the All view lands as two collapsed bars — counts and summaries fetched, no rows in the DOM', async () => {
    const { container } = renderPage();

    // Counts arrive asynchronously; the bars themselves are on screen at
    // once, closed.
    expect(await within(sectionToggle('Active')).findByText('7')).toBeInTheDocument();
    expect(within(sectionToggle('Inactive')).getByText('2')).toBeInTheDocument();

    expect(screen.getByText('Eligible to rent — can be booked into a new rental today')).toBeInTheDocument();
    expect(screen.getByText('Deactivated — blocked from new rentals until reactivated')).toBeInTheDocument();

    expect(sectionToggle('Active')).toHaveAttribute('aria-expanded', 'false');
    expect(sectionToggle('Inactive')).toHaveAttribute('aria-expanded', 'false');
    expect(container.querySelectorAll('table').length).toBe(0);
    expect(screen.queryByText('Reyes, Ana')).not.toBeInTheDocument();
    expect(screen.queryByText('Aquino, Ramon')).not.toBeInTheDocument();
  });

  it('the All view opens to two grouped 5-row previews with count badges, not a flat table', async () => {
    const user = userEvent.setup();
    renderPage();

    const activeSection = await openSection(user, 'Active');
    await within(activeSection).findByText('Reyes, Ana');
    expect(within(sectionToggle('Active')).getByText('7')).toBeInTheDocument();
    // 7 active rows, 5-row preview: the first five show, the clipped two don't.
    expect(within(activeSection).getByText('Cruz, Ben')).toBeInTheDocument();
    expect(within(activeSection).getByText('Flores, Elena')).toBeInTheDocument();
    expect(within(activeSection).queryByText('Garcia, Fred')).not.toBeInTheDocument();
    expect(within(activeSection).queryByText('Herrera, Grace')).not.toBeInTheDocument();

    const inactiveSection = await openSection(user, 'Inactive');
    expect(within(sectionToggle('Inactive')).getByText('2')).toBeInTheDocument();
    expect(within(inactiveSection).getByText('Aquino, Ramon')).toBeInTheDocument();
    expect(within(inactiveSection).getByText('Ilagan, Sofia')).toBeInTheDocument();

    // Active's 7 > 5-shown gets a "View all", Inactive's 2 == 2-shown doesn't.
    expect(within(activeSection).getByRole('button', { name: 'View all →' })).toBeInTheDocument();
    expect(within(inactiveSection).queryByRole('button', { name: 'View all →' })).not.toBeInTheDocument();

    expect(screen.queryByLabelText('Rows per page')).not.toBeInTheDocument();
  });

  it('clicking "View all →" on Active switches to the filtered table and updates the URL', async () => {
    const user = userEvent.setup();
    renderPage();

    const activeSection = await openSection(user, 'Active');
    await within(activeSection).findByText('Reyes, Ana');
    await user.click(within(activeSection).getByRole('button', { name: 'View all →' }));

    expect(screen.getByTestId('location')).toHaveTextContent('/customers?active=active');
    // Now a single "Active" table, fetched with the real (non-preview) page size.
    await screen.findByText('Herrera, Grace');
    expect(screen.queryByRole('heading', { name: 'Inactive' })).not.toBeInTheDocument();
    expect(customersApi.listCustomers).toHaveBeenCalledWith('', expect.objectContaining({ isActive: true, page: 1, pageSize: 10 }));
  });

  it('a ?active= deep link renders the single filtered table directly, with pagination controls', async () => {
    renderPage('/customers?active=inactive');

    await screen.findByText('Aquino, Ramon');
    expect(screen.getByText('Ilagan, Sofia')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Active' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Rows per page')).toBeInTheDocument();
    expect(customersApi.listCustomers).toHaveBeenCalledWith('', expect.objectContaining({ isActive: false }));
  });

  it('browser Back from a filtered table returns to the grouped, collapsed All view', async () => {
    const user = userEvent.setup();
    const { container } = renderPage();

    const activeSection = await openSection(user, 'Active');
    await within(activeSection).findByText('Reyes, Ana');
    await user.click(within(activeSection).getByRole('button', { name: 'View all →' }));
    await screen.findByText('Herrera, Grace');

    await user.click(screen.getByRole('button', { name: 'back-probe' }));

    await within(sectionToggle('Inactive')).findByText('2');
    expect(container.querySelectorAll('table').length).toBe(0);
    expect(screen.getByTestId('location')).toHaveTextContent(/\/customers$/);
  });

  it('a ?search= deep link narrows BOTH grouped sections rather than collapsing to a flat table', async () => {
    const user = userEvent.setup();
    renderPage('/customers?search=Cruz');

    const activeSection = await openSection(user, 'Active');
    await within(activeSection).findByText('Cruz, Ben');
    expect(within(sectionToggle('Active')).getByText('1')).toBeInTheDocument();
    expect(within(activeSection).queryByText('Reyes, Ana')).not.toBeInTheDocument();

    expect(within(sectionToggle('Inactive')).getByText('0')).toBeInTheDocument();
    expect(screen.queryByLabelText('Rows per page')).not.toBeInTheDocument();
  });

  it('typing a search from the All view narrows the previews after the debounce, writing ?search= with replace', async () => {
    const user = userEvent.setup();
    renderPage();

    const activeSection = await openSection(user, 'Active');
    await within(activeSection).findByText('Reyes, Ana');
    await user.type(screen.getByLabelText('Search customers'), 'Cruz');

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('?search=Cruz'), { timeout: 2000 });
    expect(within(sectionEl('Active')).getByText('Cruz, Ben')).toBeInTheDocument();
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
    customersApi.updateCustomer.mockResolvedValue({ ...ACTIVE_ROWS[0], phone: '09170000000' });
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
    customersApi.setCustomerActive.mockResolvedValue({ ...ACTIVE_ROWS[0], is_active: 0 });
    renderPage('/customers?active=active');

    const row = (await screen.findByText('Reyes, Ana')).closest('tr');
    await user.click(within(row).getByRole('button', { name: 'Deactivate' }));

    const dialog = await screen.findByRole('dialog', { name: 'Deactivate customer?' });
    await user.click(within(dialog).getByRole('button', { name: 'Deactivate' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    // The refreshKey bump triggers a fresh fetch of the same filtered view.
    await waitFor(() => expect(customersApi.listCustomers).toHaveBeenCalledWith('', expect.objectContaining({ isActive: true })));
  });
});
