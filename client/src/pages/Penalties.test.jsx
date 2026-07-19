import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Penalties from './Penalties.jsx';
import * as penaltiesApi from '../api/penalties.js';
import { EnumsContext } from '../context/EnumsContext.jsx';
import { ToastProvider } from '../context/ToastContext.jsx';

vi.mock('../api/penalties.js', () => ({
  listPenalties: vi.fn(),
  getPenaltiesSummary: vi.fn(),
  getPenalty: vi.fn(),
  resolvePenalty: vi.fn(),
}));

const ENUMS = {
  penaltyStatus: ['Pending', 'Resolved', 'Waived'],
  penaltyResolutionMethod: ['Deposit Deduction', 'Separate Payment'],
};

// Waived is deliberately zero: the summary must still render its card
// (muted), and clicking it must still open the (empty) filtered table.
const SUMMARY = {
  by_status: [
    { status: 'Pending', count: 1, amount_total: '300.00' },
    { status: 'Resolved', count: 2, amount_total: '1650.00' },
    { status: 'Waived', count: 0, amount_total: '0.00' },
  ],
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

describe('Penalties page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListPenalties();
    penaltiesApi.getPenaltiesSummary.mockResolvedValue(SUMMARY);
    penaltiesApi.getPenalty.mockResolvedValue(PENALTY_9_DETAIL);
  });

  it('the All state is a summary — status cards with counts, no table, and no list fetch', async () => {
    const { container } = renderPage();

    const pendingCard = await screen.findByRole('link', { name: /Pending/ });
    expect(pendingCard).toHaveAttribute('href', '/penalties?status=Pending');
    expect(within(pendingCard).getByText('1')).toBeInTheDocument();
    expect(within(pendingCard).getByText('₱300.00 awaiting settlement')).toBeInTheDocument();

    expect(screen.getByRole('link', { name: /Resolved/ })).toHaveAttribute('href', '/penalties?status=Resolved');

    expect(container.querySelector('table')).not.toBeInTheDocument();
    expect(penaltiesApi.listPenalties).not.toHaveBeenCalled();
    expect(penaltiesApi.getPenaltiesSummary).toHaveBeenCalled();
  });

  it('a zero-count status still shows its card — muted but clickable', async () => {
    renderPage();
    const waivedCard = await screen.findByRole('link', { name: /Waived/ });
    expect(waivedCard).toHaveAttribute('href', '/penalties?status=Waived');
    expect(within(waivedCard).getByText('0')).toHaveClass('text-gray-400');
  });

  it('clicking a stat card switches to the filtered table — only then is the list fetched', async () => {
    const user = userEvent.setup();
    const { container } = renderPage();

    await user.click(await screen.findByRole('link', { name: /Pending/ }));

    expect(await screen.findByText('Paolo Garcia')).toBeInTheDocument();
    expect(container.querySelector('table')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/penalties?status=Pending');
    expect(penaltiesApi.listPenalties).toHaveBeenCalledWith(expect.objectContaining({ status: 'Pending' }));
  });

  it('browser Back from a filtered table returns to the summary', async () => {
    const user = userEvent.setup();
    const { container } = renderPage();

    await user.click(await screen.findByRole('link', { name: /Pending/ }));
    await screen.findByText('Paolo Garcia');

    await user.click(screen.getByRole('button', { name: 'back-probe' }));

    expect(await screen.findByRole('link', { name: /Resolved/ })).toBeInTheDocument();
    expect(container.querySelector('table')).not.toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(/\/penalties$/);
  });

  it('the All pill from a filtered table returns to the summary too', async () => {
    const user = userEvent.setup();
    const { container } = renderPage('/penalties?status=Resolved');
    await screen.findByText('Nina Cruz');

    await user.click(screen.getByRole('button', { name: 'All' }));

    expect(await screen.findByRole('link', { name: /Pending/ })).toBeInTheDocument();
    expect(container.querySelector('table')).not.toBeInTheDocument();
  });

  it('a ?status= deep link renders the filtered table directly and never fetches the summary', async () => {
    const { container } = renderPage('/penalties?status=Resolved');

    expect(await screen.findByText('Nina Cruz')).toBeInTheDocument();
    expect(container.querySelector('table')).toBeInTheDocument();
    expect(penaltiesApi.getPenaltiesSummary).not.toHaveBeenCalled();
    expect(penaltiesApi.listPenalties).toHaveBeenCalledWith(expect.objectContaining({ status: 'Resolved' }));
  });

  it('a summary fetch failure shows the banner, never a blank page', async () => {
    penaltiesApi.getPenaltiesSummary.mockRejectedValue(new Error('boom'));
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the summary. Please try again.');
  });

  it('Waive path requires a confirm step and then sends no resolution_method', async () => {
    const user = userEvent.setup();
    penaltiesApi.resolvePenalty.mockResolvedValue({ ...PENALTY_9_DETAIL, status: 'Waived' });
    renderPage('/penalties?status=Pending');
    await user.click(await screen.findByText('Paolo Garcia'));

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Waive' }));
    await user.click(within(dialog).getByRole('button', { name: 'Waive penalty' }));

    // Clicking Waive penalty swaps in a confirm pane instead of submitting.
    expect(penaltiesApi.resolvePenalty).not.toHaveBeenCalled();
    expect(within(dialog).getByText(/written off/)).toBeInTheDocument();

    // Back returns to the form without submitting.
    await user.click(within(dialog).getByRole('button', { name: 'Back' }));
    expect(penaltiesApi.resolvePenalty).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Waive penalty' }));
    await user.click(within(dialog).getByRole('button', { name: 'Confirm waiver' }));

    await waitFor(() => expect(penaltiesApi.resolvePenalty).toHaveBeenCalledWith(9, { status: 'Waived' }));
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
