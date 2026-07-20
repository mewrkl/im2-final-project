import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Penalties from './Penalties.jsx';
import * as penaltiesApi from '../api/penalties.js';
import { EnumsContext } from '../context/EnumsContext.jsx';
import { ToastProvider } from '../context/ToastContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';

// PenaltyResolveBody reads the session to decide whether Waive is offered
// (waiving is Administrator-only). Mocked rather than wrapped in a real
// AuthProvider so each test can choose the acting role — same idiom as
// RentalSettle.test.jsx.
vi.mock('../context/AuthContext.jsx', () => ({
  useAuth: vi.fn(),
}));

vi.mock('../api/penalties.js', () => ({
  listPenalties: vi.fn(),
  getPenalty: vi.fn(),
  resolvePenalty: vi.fn(),
}));

const ENUMS = {
  penaltyStatus: ['Pending', 'Resolved', 'Waived'],
  penaltyResolutionMethod: ['Deposit Deduction', 'Separate Payment'],
};

const PENDING_ROW = {
  penalty_id: 9,
  rental_id: 5,
  customer_name: 'Paolo Garcia',
  days_overdue: 2,
  daily_penalty_rate: '150.00',
  penalty_amount: '300.00',
  status: 'Pending',
  resolution_method: null,
  assessed_at: '2026-07-01 09:00:00',
};

const RESOLVED_ROW = {
  penalty_id: 10,
  rental_id: 6,
  customer_name: 'Nina Cruz',
  days_overdue: 1,
  daily_penalty_rate: '150.00',
  penalty_amount: '150.00',
  status: 'Resolved',
  resolution_method: 'Deposit Deduction',
  assessed_at: '2026-06-15 09:00:00',
};

const PENALTY_9_DETAIL = {
  penalty_id: 9,
  rental_id: 5,
  customer_name: 'Paolo Garcia',
  days_overdue: 2,
  daily_penalty_rate: '150.00',
  penalty_amount: '300.00',
  status: 'Pending',
  resolution_method: null,
  assessed_at: '2026-07-01 09:00:00',
  rental_date: '2026-06-10 09:00:00',
  expected_return_date: '2026-06-13',
  actual_return_date: '2026-06-13 16:00:00',
};

// Waived is deliberately empty in this base fixture so the "View all" link
// on a zero-count terminal section can be asserted absent, mirroring the
// real page's `section.total > 0` gate.
function mockListPenalties() {
  penaltiesApi.listPenalties.mockImplementation(({ status, page = 1, pageSize = 20 } = {}) => {
    const all = [PENDING_ROW, RESOLVED_ROW];
    const rows = status ? all.filter((r) => r.status === status) : all;
    return Promise.resolve({ rows, total: rows.length, page, pageSize });
  });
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

function renderPage(initialEntry = '/penalties') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <ToastProvider>
        <EnumsContext.Provider value={ENUMS}>
          <Routes>
            <Route path="/penalties" element={<Penalties />} />
          </Routes>
          <LocationProbe />
          <BackButton />
        </EnumsContext.Provider>
      </ToastProvider>
    </MemoryRouter>,
  );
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

describe('Penalties page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Default to an administrator — most cases here drive the resolve/waive
    // form, and waiving is admin-only. Staff-role behaviour has its own test.
    useAuth.mockReturnValue({ user: { staff_id: 1, full_name: 'Maria Santos', role: 'Administrator' } });
    mockListPenalties();
    penaltiesApi.getPenalty.mockResolvedValue(PENALTY_9_DETAIL);
  });

  it('the All view lands as three collapsed bars — counts and summaries fetched, no rows in the DOM', async () => {
    const { container } = renderPage();

    expect(await within(sectionToggle('Pending')).findByText('1')).toBeInTheDocument();
    expect(within(sectionToggle('Resolved')).getByText('1')).toBeInTheDocument();
    expect(within(sectionToggle('Waived')).getByText('0')).toBeInTheDocument();

    expect(screen.getByText('Awaiting settlement — not yet resolved or waived')).toBeInTheDocument();
    expect(screen.getByText('Closed by payment — deposit deduction or a separate charge')).toBeInTheDocument();
    expect(screen.getByText('Closed without payment — written off with a reason on file')).toBeInTheDocument();

    for (const title of ['Pending', 'Resolved', 'Waived']) {
      expect(sectionToggle(title)).toHaveAttribute('aria-expanded', 'false');
    }
    expect(container.querySelectorAll('table').length).toBe(0);
    expect(screen.queryByText('Paolo Garcia')).not.toBeInTheDocument();
    expect(screen.queryByText('Nina Cruz')).not.toBeInTheDocument();

    expect(penaltiesApi.listPenalties).toHaveBeenCalledWith(expect.objectContaining({ status: 'Pending', page: 1, pageSize: 5 }));
    expect(penaltiesApi.listPenalties).toHaveBeenCalledWith(expect.objectContaining({ status: 'Resolved', page: 1, pageSize: 5 }));
    expect(penaltiesApi.listPenalties).toHaveBeenCalledWith(expect.objectContaining({ status: 'Waived', page: 1, pageSize: 5 }));
    // getPenaltiesSummary no longer exists on the api module at all — the
    // mock factory above omits it, so there is nothing left to assert not
    // having been called; the grouped sections are the only data source now.
  });

  it('a terminal section with rows offers "View all"; an empty one does not', async () => {
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Resolved')).findByText('1');

    const resolvedSection = await openSection(user, 'Resolved');
    expect(within(resolvedSection).getByRole('button', { name: 'View all →' })).toBeInTheDocument();

    const waivedSection = await openSection(user, 'Waived');
    expect(within(waivedSection).queryByRole('button', { name: 'View all →' })).not.toBeInTheDocument();
  });

  it('Pending offers "View all" whenever it has rows, like the terminal previews (not gated on truncation)', async () => {
    penaltiesApi.listPenalties.mockImplementation(({ status, page = 1, pageSize = 20 } = {}) => {
      if (status === 'Pending') {
        // A single Pending row, nothing truncated — it must STILL offer "View
        // all" so the queue reads the same as the Resolved/Waived previews
        // rather than dumping its whole list inline.
        return Promise.resolve({ rows: [PENDING_ROW], total: 1, page, pageSize });
      }
      const all = [RESOLVED_ROW];
      const rows = status ? all.filter((r) => r.status === status) : all;
      return Promise.resolve({ rows, total: rows.length, page, pageSize });
    });
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Pending')).findByText('1');

    const pendingSection = await openSection(user, 'Pending');
    expect(within(pendingSection).getByRole('button', { name: 'View all →' })).toBeInTheDocument();
  });

  it('clicking "View all" on a terminal section switches to its single paginated table via the URL', async () => {
    const user = userEvent.setup();
    const { container } = renderPage();
    await within(sectionToggle('Resolved')).findByText('1');

    const resolvedSection = await openSection(user, 'Resolved');
    await user.click(within(resolvedSection).getByRole('button', { name: 'View all →' }));

    expect(await screen.findByText('Nina Cruz')).toBeInTheDocument();
    expect(screen.queryByText('Paolo Garcia')).not.toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/penalties?status=Resolved');
    expect(container.querySelectorAll('table')).toHaveLength(1);
  });

  it('a ?status= deep link renders the single filtered table directly, with rows-per-page controls', async () => {
    const { container } = renderPage('/penalties?status=Resolved');

    expect(await screen.findByText('Nina Cruz')).toBeInTheDocument();
    expect(container.querySelector('table')).toBeInTheDocument();
    expect(penaltiesApi.listPenalties).toHaveBeenCalledWith(expect.objectContaining({ status: 'Resolved' }));
    expect(screen.getByLabelText('Rows per page')).toBeInTheDocument();
  });

  it('browser Back from a filtered table returns to the grouped, collapsed view', async () => {
    const user = userEvent.setup();
    const { container } = renderPage();
    await within(sectionToggle('Resolved')).findByText('1');

    const resolvedSection = await openSection(user, 'Resolved');
    await user.click(within(resolvedSection).getByRole('button', { name: 'View all →' }));
    await screen.findByText('Nina Cruz');

    await user.click(screen.getByRole('button', { name: 'back-probe' }));

    await within(sectionToggle('Pending')).findByText('1');
    expect(container.querySelectorAll('table')).toHaveLength(0);
    expect(screen.getByTestId('location')).toHaveTextContent(/\/penalties$/);
  });

  it('the All pill from a filtered table returns to the grouped view too', async () => {
    const user = userEvent.setup();
    renderPage('/penalties?status=Resolved');
    await screen.findByText('Nina Cruz');

    await user.click(screen.getByRole('button', { name: 'All' }));

    expect(await within(sectionToggle('Pending')).findByText('1')).toBeInTheDocument();
    expect(sectionToggle('Waived')).toBeInTheDocument();
  });

  it('the resolution_method, days-late, daily-rate and amount columns render as expected', async () => {
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Resolved')).findByText('1');

    const resolvedSection = await openSection(user, 'Resolved');
    const resolvedRow = within(resolvedSection).getByText('Nina Cruz').closest('tr');
    expect(within(resolvedRow).getByText('Deposit Deduction')).toBeInTheDocument();
    expect(within(resolvedRow).getByText('1')).toBeInTheDocument(); // days late
    expect(within(resolvedRow).getAllByText('150.00')).toHaveLength(2); // daily rate and amount both 150

    const pendingSection = await openSection(user, 'Pending');
    const pendingRow = within(pendingSection).getByText('Paolo Garcia').closest('tr');
    expect(within(pendingRow).getByText('—')).toBeInTheDocument(); // no resolution_method yet
    expect(within(pendingRow).getByText('300.00')).toBeInTheDocument(); // amount
  });

  it('resolving a Pending row from the grouped view reloads that section (refreshKey bump)', async () => {
    const user = userEvent.setup();
    penaltiesApi.resolvePenalty.mockResolvedValue({ ...PENALTY_9_DETAIL, status: 'Resolved' });
    renderPage();
    await within(sectionToggle('Pending')).findByText('1');

    const pendingSection = await openSection(user, 'Pending');
    await user.click(within(pendingSection).getByText('Paolo Garcia'));

    const dialog = await screen.findByRole('dialog');
    const methodSelect = within(dialog).getByLabelText(/Resolution method/);
    await user.selectOptions(methodSelect, 'Deposit Deduction');

    penaltiesApi.listPenalties.mockClear();
    await user.click(within(dialog).getByRole('button', { name: 'Resolve penalty' }));

    await waitFor(() => expect(penaltiesApi.resolvePenalty).toHaveBeenCalled());
    // The modal closing bumps refreshKey, which re-runs every grouped
    // section's own fetch (not just the single-view `reload()`).
    await waitFor(() => expect(penaltiesApi.listPenalties).toHaveBeenCalledWith(expect.objectContaining({ status: 'Pending' })));
    expect(penaltiesApi.listPenalties).toHaveBeenCalledWith(expect.objectContaining({ status: 'Resolved' }));
    expect(penaltiesApi.listPenalties).toHaveBeenCalledWith(expect.objectContaining({ status: 'Waived' }));
  });

  it('Waive path requires a confirm step and then sends no resolution_method', async () => {
    const user = userEvent.setup();
    penaltiesApi.resolvePenalty.mockResolvedValue({ ...PENALTY_9_DETAIL, status: 'Waived' });
    renderPage('/penalties?status=Pending');
    await user.click(await screen.findByText('Paolo Garcia'));

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Waive' }));

    // A reason is required before the confirm pane is even reached — the
    // justification belongs with the decision, not after staff commit to it.
    await user.click(within(dialog).getByRole('button', { name: 'Waive penalty' }));
    expect(within(dialog).getByText(/Give a reason for waiving/i)).toBeInTheDocument();
    expect(within(dialog).queryByText(/written off/)).not.toBeInTheDocument();

    await user.type(within(dialog).getByLabelText(/Reason for waiving/), 'Storm closure');
    await user.click(within(dialog).getByRole('button', { name: 'Waive penalty' }));

    // Clicking Waive penalty swaps in a confirm pane instead of submitting.
    expect(penaltiesApi.resolvePenalty).not.toHaveBeenCalled();
    expect(within(dialog).getByText(/written off/)).toBeInTheDocument();

    // Back returns to the form without submitting.
    await user.click(within(dialog).getByRole('button', { name: 'Back' }));
    expect(penaltiesApi.resolvePenalty).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Waive penalty' }));
    await user.click(within(dialog).getByRole('button', { name: 'Confirm waiver' }));

    await waitFor(() =>
      expect(penaltiesApi.resolvePenalty).toHaveBeenCalledWith(9, { status: 'Waived', waive_reason: 'Storm closure' })
    );
  });

  it('a Staff session cannot reach the Waive action at all', async () => {
    // Cosmetic mirror of the service gate. Disabled rather than hidden: a
    // control that silently vanishes reads as a bug, and staff need to know
    // the option exists so they can escalate.
    const user = userEvent.setup();
    useAuth.mockReturnValue({ user: { staff_id: 2, full_name: 'Juan Cruz', role: 'Staff' } });
    renderPage('/penalties?status=Pending');
    await user.click(await screen.findByText('Paolo Garcia'));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Waive' })).toBeDisabled();
    expect(within(dialog).getByText(/requires an administrator/i)).toBeInTheDocument();

    // Collecting is still staff work — the gate must not over-reach.
    expect(within(dialog).getByLabelText(/Resolution method/)).toBeEnabled();
  });

  it('Resolve path requires picking a resolution method', async () => {
    const user = userEvent.setup();
    renderPage('/penalties?status=Pending');
    await user.click(await screen.findByText('Paolo Garcia'));

    const dialog = await screen.findByRole('dialog');
    // Resolve is the default action; the method select starts empty and is required.
    const methodSelect = within(dialog).getByLabelText(/Resolution method/);
    expect(methodSelect).toHaveValue('');
    expect(methodSelect).toBeRequired();

    await user.selectOptions(methodSelect, 'Deposit Deduction');
    await user.click(within(dialog).getByRole('button', { name: 'Resolve penalty' }));

    await waitFor(() =>
      expect(penaltiesApi.resolvePenalty).toHaveBeenCalledWith(9, {
        status: 'Resolved',
        resolution_method: 'Deposit Deduction',
      }),
    );
  });
});
