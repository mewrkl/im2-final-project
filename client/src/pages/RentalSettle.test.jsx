import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import RentalSettle from './RentalSettle.jsx';
import * as rentalsApi from '../api/rentals.js';
import * as damageApi from '../api/damage.js';
import * as penaltiesApi from '../api/penalties.js';
import * as depositsApi from '../api/deposits.js';
import { EnumsContext } from '../context/EnumsContext.jsx';
import { ToastProvider } from '../context/ToastContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';

vi.mock('../context/AuthContext.jsx', () => ({
  useAuth: vi.fn(),
}));

vi.mock('../api/rentals.js', () => ({
  getRental: vi.fn(),
}));
vi.mock('../api/damage.js', () => ({
  listDamage: vi.fn(),
  getDamage: vi.fn(),
  createDamage: vi.fn(),
}));
vi.mock('../api/penalties.js', () => ({
  getPenalty: vi.fn(),
  resolvePenalty: vi.fn(),
}));
vi.mock('../api/deposits.js', () => ({
  getDeposit: vi.fn(),
  getDepositSuggestion: vi.fn(),
  resolveDeposit: vi.fn(),
  settleBalance: vi.fn(),
}));

const MOCK_ENUMS = {
  damageSeverity: ['Minor', 'Moderate', 'Severe', 'Total Loss'],
  depositStatus: ['Held', 'Full Refund', 'Partial Refund', 'Forfeited'],
  depositMethod: ['Cash', 'GCash'],
  penaltyResolutionMethod: ['Deposit Deduction', 'Separate Payment'],
};

// A stub for the route this page's exits/skips land on — asserts against
// real navigation instead of guessing at internal state (mirrors
// RentalDetail.test.jsx's SettleStub / NewRental.test.jsx's DetailStub).
function RentalDetailStub() {
  const { id } = useParams();
  return <div>Rental Detail {id}</div>;
}

function renderSettle(id = '1') {
  useAuth.mockReturnValue({ user: { staff_id: 1, username: 'user', full_name: 'Test User', role: 'Staff' } });
  return render(
    <MemoryRouter initialEntries={[`/rentals/${id}/settle`]}>
      <ToastProvider>
        <EnumsContext.Provider value={MOCK_ENUMS}>
          <Routes>
            <Route path="/rentals/:id/settle" element={<RentalSettle />} />
            <Route path="/rentals/:id" element={<RentalDetailStub />} />
          </Routes>
        </EnumsContext.Provider>
      </ToastProvider>
    </MemoryRouter>,
  );
}

const GOOD_LINE = {
  rental_item_id: 1,
  inventory_id: 1,
  serial_number: 'CN-R6M2-001',
  brand: 'Canon',
  model: 'EOS R6 Mark II',
  category_name: 'Camera Bodies',
  daily_rate: '1200.00',
  line_subtotal: '1200.00',
  checkout_condition: 'Good condition',
  returned_at: '2026-07-10 10:00:00',
  return_condition: 'Good',
};

const DAMAGED_LINE = {
  rental_item_id: 2,
  inventory_id: 2,
  serial_number: 'SG35-006',
  brand: 'Sigma',
  model: '35mm f/1.4 DG HSM Art',
  category_name: 'Lenses',
  daily_rate: '450.00',
  line_subtotal: '450.00',
  checkout_condition: 'Good condition',
  returned_at: '2026-07-13 10:00:00',
  return_condition: 'Damaged',
};

// (a) — a clean, on-time return: one Good line, no penalty, a still-Held
// deposit. Per the settle page's step table this must yield Deposit only.
const ALL_GOOD_ON_TIME = {
  rental_id: 1,
  status: 'Returned',
  items: [GOOD_LINE],
  penalty: null,
  deposit: { deposit_id: 1, rental_id: 1, amount: '15000.00', status: 'Held' },
};

// (b) — a Damaged line with no assessment yet, plus a still-Pending
// penalty and a still-Held deposit: must yield Damage, Penalty, Deposit
// (in that order).
const DAMAGED_AND_LATE = {
  rental_id: 1,
  status: 'Returned',
  items: [DAMAGED_LINE],
  penalty: { penalty_id: 9, rental_id: 1, days_overdue: 3, daily_penalty_rate: '150.00', penalty_amount: '450.00', status: 'Pending', resolution_method: null },
  deposit: { deposit_id: 1, rental_id: 1, amount: '15000.00', status: 'Held' },
};

describe('RentalSettle — dynamic step list', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    depositsApi.getDeposit.mockResolvedValue({
      deposit_id: 1,
      rental_id: 1,
      customer_name: 'Ana Reyes',
      rental_status: 'Returned',
      amount: '15000.00',
      status: 'Held',
      refund_amount: null,
      collection_method: 'Cash',
      refund_method: null,
      resolved_at: null,
      notes: null,
      uncovered_amount: null,
      uncovered_status: null,
    });
    depositsApi.getDepositSuggestion.mockResolvedValue({
      deposit_amount: '15000.00',
      penalty_due: '0.00',
      damage_charges: '0.00',
      suggested_refund: '15000.00',
      uncovered: '0.00',
      unassessed_lines: [],
    });
  });

  it('(a) an all-Good, on-time rental yields Deposit only', async () => {
    rentalsApi.getRental.mockResolvedValue(ALL_GOOD_ON_TIME);
    renderSettle();

    expect(await screen.findByText('Resolve the deposit')).toBeInTheDocument();
    expect(screen.queryByText('Assess damage')).not.toBeInTheDocument();
    expect(screen.queryByText('Resolve the late penalty')).not.toBeInTheDocument();

    const stepper = screen.getByRole('list');
    expect(within(stepper).getByText('Deposit')).toBeInTheDocument();
    expect(within(stepper).queryByText('Damage')).not.toBeInTheDocument();
    expect(within(stepper).queryByText('Penalty')).not.toBeInTheDocument();

    // Deposit resolution never gates on the (empty) damage queue here.
    expect(damageApi.listDamage).not.toHaveBeenCalled();
  });

  it('(b) a Damaged, unassessed line plus a Pending penalty yields Damage, Penalty, Deposit in order', async () => {
    rentalsApi.getRental.mockResolvedValue(DAMAGED_AND_LATE);
    damageApi.listDamage.mockResolvedValue([]); // no existing assessment
    penaltiesApi.getPenalty.mockResolvedValue({
      penalty_id: 9,
      rental_id: 1,
      customer_name: 'Ana Reyes',
      days_overdue: 3,
      daily_penalty_rate: '150.00',
      penalty_amount: '450.00',
      status: 'Pending',
      resolution_method: null,
    });
    renderSettle();

    // First step shown is Damage, naming the one outstanding unit.
    expect(await screen.findByText('Assess damage')).toBeInTheDocument();
    // Appears twice (Card description + the form's own line summary) —
    // both are the same "which unit" fact, not a bug.
    expect(screen.getAllByText('SG35-006').length).toBeGreaterThan(0);
    expect(damageApi.listDamage).toHaveBeenCalledWith({ rentalItem: 2 });

    const stepper = screen.getByRole('list');
    expect(within(stepper).getByText('Damage')).toBeInTheDocument();
    expect(within(stepper).getByText('Penalty')).toBeInTheDocument();
    expect(within(stepper).getByText('Deposit')).toBeInTheDocument();

    // Penalty/Deposit bodies aren't mounted yet — Damage is first.
    expect(penaltiesApi.getPenalty).not.toHaveBeenCalled();
    expect(depositsApi.getDeposit).not.toHaveBeenCalled();
  });

  it('(c) skipping the Damage step exits to the rental instead of advancing to Penalty', async () => {
    const user = userEvent.setup();
    rentalsApi.getRental.mockResolvedValue(DAMAGED_AND_LATE);
    damageApi.listDamage.mockResolvedValue([]);
    renderSettle();

    await screen.findByText('Assess damage');
    await user.click(screen.getByRole('button', { name: 'Skip for now' }));

    expect(await screen.findByText('Rental Detail 1')).toBeInTheDocument();
    expect(screen.queryByText('Resolve the late penalty')).not.toBeInTheDocument();
    // Advancing into Penalty would have fetched it — it never should have.
    expect(penaltiesApi.getPenalty).not.toHaveBeenCalled();
  });

  it('(d) skipping the LAST step exits, and never claims the rental is settled', async () => {
    // Regression: skipping used to walk stepIndex past the end of the list,
    // which rendered the terminal "Settlement complete — Nothing is
    // outstanding" card. The deposit is still Held at that point, so the page
    // asserted the exact opposite of the truth, on the one screen whose whole
    // job is to stop things being missed.
    const user = userEvent.setup();
    rentalsApi.getRental.mockResolvedValue(ALL_GOOD_ON_TIME);
    renderSettle();

    await screen.findByText('Resolve the deposit');
    await user.click(screen.getByRole('button', { name: 'Skip for now' }));

    expect(await screen.findByText('Rental Detail 1')).toBeInTheDocument();
    expect(screen.queryByText(/Nothing is outstanding/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Settlement complete/i)).not.toBeInTheDocument();
  });

  it('(e) a deposit already resolved into an outstanding balance yields a Balance step, not "fully settled"', async () => {
    // Regression: 'balance' was only ever appended from the Deposit step's own
    // resolve response, so a shortfall recorded on an earlier visit built an
    // empty step list — and the page told staff the rental was fully settled
    // while the customer still owed 3,000.
    const resolvedWithBalance = {
      deposit_id: 1,
      rental_id: 1,
      customer_name: 'Ana Reyes',
      rental_status: 'Returned',
      amount: '15000.00',
      status: 'Forfeited',
      refund_amount: '0.00',
      collection_method: 'Cash',
      refund_method: null,
      resolved_at: '2026-07-14 11:00:00',
      notes: null,
      uncovered_amount: '3000.00',
      uncovered_status: 'Outstanding',
    };
    rentalsApi.getRental.mockResolvedValue({
      ...ALL_GOOD_ON_TIME,
      deposit: resolvedWithBalance,
    });
    depositsApi.getDeposit.mockResolvedValue(resolvedWithBalance);
    renderSettle();

    expect(await screen.findByText('Settle the outstanding balance')).toBeInTheDocument();
    expect(screen.queryByText(/fully settled/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Nothing is outstanding/i)).not.toBeInTheDocument();

    const stepper = screen.getByRole('list');
    expect(within(stepper).getByText('Balance')).toBeInTheDocument();
  });

  it('(f) a finished rental offers exactly one way back, not two', async () => {
    // Both finished states render NothingOutstanding, which carries its own
    // centred "Back to rental". The page header used to render its own
    // "Back to Rental #N" alongside it: two controls, one destination, a
    // screen apart — which reads as two different places to go.
    const fullyRefunded = {
      deposit_id: 1,
      rental_id: 1,
      customer_name: 'Ana Reyes',
      rental_status: 'Returned',
      amount: '15000.00',
      status: 'Full Refund',
      refund_amount: '15000.00',
      collection_method: 'Cash',
      refund_method: 'Cash',
      resolved_at: '2026-07-14 11:00:00',
      notes: null,
      uncovered_amount: null,
      uncovered_status: null,
    };
    rentalsApi.getRental.mockResolvedValue({ ...ALL_GOOD_ON_TIME, deposit: fullyRefunded });
    depositsApi.getDeposit.mockResolvedValue(fullyRefunded);
    renderSettle();

    expect(await screen.findByText(/fully settled/i)).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /back to rental/i })).toHaveLength(1);
  });

  it('(g) a step still in progress keeps the header link back to the rental', async () => {
    // The other half of (f): the header link is suppressed only where
    // NothingOutstanding already provides one. Mid-wizard it is the only
    // navigation affordance — "Skip for now" is an action, not a way back.
    rentalsApi.getRental.mockResolvedValue(ALL_GOOD_ON_TIME);
    renderSettle();

    await screen.findByText('Resolve the deposit');
    const back = screen.getByRole('link', { name: /back to rental/i });
    expect(back).toHaveAttribute('href', '/rentals/1');
  });
});
