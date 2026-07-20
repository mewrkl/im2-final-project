import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import DepositResolveModal from './DepositResolveModal.jsx';
import * as depositsApi from '../api/deposits.js';
import { ApiError } from '../api/client.js';
import { EnumsContext } from '../context/EnumsContext.jsx';
import { ToastProvider } from '../context/ToastContext.jsx';

vi.mock('../api/deposits.js', () => ({
  getDeposit: vi.fn(),
  getDepositSuggestion: vi.fn(),
  resolveDeposit: vi.fn(),
  settleBalance: vi.fn(),
}));

const ENUMS = {
  depositStatus: ['Held', 'Full Refund', 'Partial Refund', 'Forfeited'],
  depositMethod: ['Cash', 'GCash'],
};

// A Held deposit whose rental carries a penalty — chargesTotal > 0, so a
// Full Refund would 422 server-side.
const HELD_WITH_CHARGES = {
  deposit_id: 7,
  rental_id: 7,
  customer_name: 'Liza Domingo',
  rental_status: 'Returned',
  settlement_state: 'unsettled',
  amount: '23000.00',
  status: 'Held',
  refund_amount: null,
  collection_method: 'Cash',
  refund_method: null,
  resolved_at: null,
  notes: null,
  uncovered_amount: null,
  uncovered_status: null,
};

const SUGGESTION_WITH_CHARGES = {
  deposit_amount: '23000.00',
  penalty_due: '1500.00',
  damage_charges: '0.00',
  suggested_refund: '21500.00',
  uncovered: '0.00',
};

// A resolved deposit that still has an Outstanding shortfall — the shape
// that shows the settle (Mark paid / Write off) actions.
const RESOLVED_WITH_BALANCE = {
  deposit_id: 8,
  rental_id: 8,
  customer_name: 'Rico Alonzo',
  rental_status: 'Returned',
  settlement_state: 'balance_owed',
  amount: '5000.00',
  status: 'Forfeited',
  refund_amount: '0.00',
  collection_method: 'Cash',
  refund_method: null,
  resolved_at: '2026-07-10 10:00:00',
  notes: null,
  uncovered_amount: '3200.00',
  uncovered_status: 'Outstanding',
};

const SUGGESTION_FOR_RESOLVED = {
  deposit_amount: '5000.00',
  penalty_due: '0.00',
  damage_charges: '8200.00',
  suggested_refund: '0.00',
  uncovered: '3200.00',
};

// A Held deposit with zero charges — Full Refund is selectable and the
// resolve form is what's under test, not the charges-blocking rule (covered
// above).
const HELD_NO_CHARGES = {
  ...HELD_WITH_CHARGES,
  deposit_id: 9,
  rental_id: 9,
};

const SUGGESTION_NO_CHARGES = {
  deposit_amount: '23000.00',
  penalty_due: '0.00',
  damage_charges: '0.00',
  suggested_refund: '23000.00',
  uncovered: '0.00',
};

function renderModal(props) {
  return render(
    <MemoryRouter>
      <ToastProvider>
        <EnumsContext.Provider value={ENUMS}>
          <DepositResolveModal open onClose={() => {}} {...props} />
        </EnumsContext.Provider>
      </ToastProvider>
    </MemoryRouter>,
  );
}

describe('DepositResolveModal — a Lost unit that has not been priced', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    depositsApi.getDeposit.mockResolvedValue({ ...HELD_WITH_CHARGES, amount: '3000.00' });
    // The trap: charges read 0.00 *because* the loss has not been priced, so a
    // Full Refund of the whole 3,000.00 looks reasonable — and 422s.
    depositsApi.getDepositSuggestion.mockResolvedValue({
      deposit_amount: '3000.00',
      penalty_due: '0.00',
      damage_charges: '0.00',
      suggested_refund: '3000.00',
      uncovered: '0.00',
      unassessed_lines: [{ rental_item_id: 9, serial_number: 'NK-Z6M3-003', return_condition: 'Lost' }],
    });
  });

  it('replaces the refund form with the missing step, naming the unit', async () => {
    renderModal({ depositId: 7 });

    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('Record the cost first');

    expect(within(dialog).getByText(/NK-Z6M3-003/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('radio', { name: 'Full Refund' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /Resolve/ })).not.toBeInTheDocument();
  });

  it('cannot resolve at all while a loss is unpriced', async () => {
    renderModal({ depositId: 7 });
    await screen.findByText('Record the cost first');
    expect(depositsApi.resolveDeposit).not.toHaveBeenCalled();
  });
});

describe('DepositResolveModal — Full Refund blocked by outstanding charges', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    depositsApi.getDeposit.mockResolvedValue(HELD_WITH_CHARGES);
    depositsApi.getDepositSuggestion.mockResolvedValue(SUGGESTION_WITH_CHARGES);
  });

  it('disables the Full Refund option and defaults to Partial Refund, with the reason explained', async () => {
    renderModal({ depositId: 7 });

    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('Suggested refund');

    const fullRefundRadio = within(dialog).getByRole('radio', { name: 'Full Refund' });
    expect(fullRefundRadio).toBeDisabled();
    expect(within(dialog).getByRole('radio', { name: 'Partial Refund' })).toBeChecked();
    expect(within(dialog).getByText(/Full Refund is unavailable/)).toBeInTheDocument();
  });

  it('never calls resolveDeposit with Full Refund when charges are outstanding', async () => {
    const user = userEvent.setup();
    depositsApi.resolveDeposit.mockResolvedValue({ ...HELD_WITH_CHARGES, status: 'Partial Refund' });
    renderModal({ depositId: 7 });

    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('Suggested refund');
    await user.click(within(dialog).getByRole('button', { name: 'Resolve deposit' }));

    await waitFor(() => expect(depositsApi.resolveDeposit).toHaveBeenCalled());
    expect(depositsApi.resolveDeposit.mock.calls[0][1].status).not.toBe('Full Refund');
  });

  it('defaults to Forfeited, not Partial Refund, when the charges swallow the deposit whole', async () => {
    // Regression: the default was Partial Refund whenever any charge existed.
    // At this boundary the suggestion is 0.00, and the server accepts Partial
    // only STRICTLY between 0 and the deposit amount — so the form opened
    // pre-set to a choice it would always reject, on the exact scenario the
    // guided settlement page is built around (charges exceeding the deposit).
    depositsApi.getDepositSuggestion.mockResolvedValue({
      deposit_amount: '23000.00',
      penalty_due: '3000.00',
      damage_charges: '50000.00',
      suggested_refund: '0.00',
      uncovered: '30000.00',
      unassessed_lines: [],
    });
    renderModal({ depositId: 7 });

    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('Suggested refund');

    expect(within(dialog).getByRole('radio', { name: 'Forfeited' })).toBeChecked();
    expect(within(dialog).getByRole('radio', { name: 'Partial Refund' })).not.toBeChecked();
  });
});

describe('DepositResolveModal — settling an outstanding balance', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    depositsApi.getDeposit.mockResolvedValue(RESOLVED_WITH_BALANCE);
    depositsApi.getDepositSuggestion.mockResolvedValue(SUGGESTION_FOR_RESOLVED);
  });

  it('shows the recorded balance and status once resolved', async () => {
    renderModal({ depositId: 8 });

    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Outstanding balance')).toBeInTheDocument();
    expect(within(dialog).getByText(/still owes/)).toBeInTheDocument();
    expect(within(dialog).getByText('₱3,200.00')).toBeInTheDocument();
  });

  it('"Mark paid" requires a method before calling settleBalance', async () => {
    const user = userEvent.setup();
    renderModal({ depositId: 8 });

    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('Outstanding balance');
    await user.click(within(dialog).getByRole('button', { name: 'Mark paid' }));

    expect(depositsApi.settleBalance).not.toHaveBeenCalled();
    expect(within(dialog).getByText(/Select a payment method/)).toBeInTheDocument();
  });

  it('"Mark paid" + Cash calls settleBalance with the method, no reference required', async () => {
    const user = userEvent.setup();
    const onResolved = vi.fn();
    depositsApi.settleBalance.mockResolvedValue({ ...RESOLVED_WITH_BALANCE, uncovered_status: 'Paid', balance_method: 'Cash' });
    renderModal({ depositId: 8, onResolved });

    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('Outstanding balance');
    await user.selectOptions(within(dialog).getByLabelText(/Payment method/), 'Cash');
    await user.click(within(dialog).getByRole('button', { name: 'Mark paid' }));

    await waitFor(() =>
      expect(depositsApi.settleBalance).toHaveBeenCalledWith(8, { uncovered_status: 'Paid', balance_method: 'Cash' }),
    );
    expect(onResolved).toHaveBeenCalled();
  });

  it('"Mark paid" + GCash without a reference is blocked client-side', async () => {
    const user = userEvent.setup();
    renderModal({ depositId: 8 });

    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('Outstanding balance');
    await user.selectOptions(within(dialog).getByLabelText(/Payment method/), 'GCash');
    await user.click(within(dialog).getByRole('button', { name: 'Mark paid' }));

    expect(depositsApi.settleBalance).not.toHaveBeenCalled();
    expect(within(dialog).getByText(/Reference no\. is required/)).toBeInTheDocument();
  });

  it('"Mark paid" + GCash + reference calls settleBalance with both fields', async () => {
    const user = userEvent.setup();
    const onResolved = vi.fn();
    depositsApi.settleBalance.mockResolvedValue({
      ...RESOLVED_WITH_BALANCE,
      uncovered_status: 'Paid',
      balance_method: 'GCash',
      balance_reference_no: 'GCASH-999',
    });
    renderModal({ depositId: 8, onResolved });

    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('Outstanding balance');
    await user.selectOptions(within(dialog).getByLabelText(/Payment method/), 'GCash');
    await user.type(within(dialog).getByLabelText(/Reference no\./), 'GCASH-999');
    await user.click(within(dialog).getByRole('button', { name: 'Mark paid' }));

    await waitFor(() =>
      expect(depositsApi.settleBalance).toHaveBeenCalledWith(8, {
        uncovered_status: 'Paid',
        balance_method: 'GCash',
        balance_reference_no: 'GCASH-999',
      }),
    );
    expect(onResolved).toHaveBeenCalled();
  });

  it('"Write off" requires a confirm step naming the forgiven amount before settleBalance is called', async () => {
    const user = userEvent.setup();
    const onResolved = vi.fn();
    depositsApi.settleBalance.mockResolvedValue({ ...RESOLVED_WITH_BALANCE, uncovered_status: 'Written Off' });
    renderModal({ depositId: 8, onResolved });

    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('Outstanding balance');
    await user.click(within(dialog).getByRole('button', { name: 'Write off' }));

    expect(depositsApi.settleBalance).not.toHaveBeenCalled();
    expect(within(dialog).getByText(/forgiven/)).toBeInTheDocument();
    expect(within(dialog).getAllByText(/3,200.00/).length).toBeGreaterThan(0);

    await user.click(within(dialog).getByRole('button', { name: 'Back' }));
    expect(within(dialog).queryByText(/forgiven/)).not.toBeInTheDocument();
    expect(depositsApi.settleBalance).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Write off' }));
    await user.click(within(dialog).getByRole('button', { name: 'Confirm write-off' }));

    await waitFor(() =>
      expect(depositsApi.settleBalance).toHaveBeenCalledWith(8, { uncovered_status: 'Written Off' }),
    );
    expect(onResolved).toHaveBeenCalled();
  });

  it('a settle failure surfaces inline, never silently', async () => {
    const user = userEvent.setup();
    depositsApi.settleBalance.mockRejectedValue(new ApiError(409, 'This balance is already Paid'));
    renderModal({ depositId: 8 });

    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('Outstanding balance');
    await user.selectOptions(within(dialog).getByLabelText(/Payment method/), 'Cash');
    await user.click(within(dialog).getByRole('button', { name: 'Mark paid' }));

    expect(await within(dialog).findByText('This balance is already Paid')).toBeInTheDocument();
  });
});

describe('DepositResolveModal — resolve form refund_method / refund_reference_no (ADR-0020)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    depositsApi.getDeposit.mockResolvedValue(HELD_NO_CHARGES);
    depositsApi.getDepositSuggestion.mockResolvedValue(SUGGESTION_NO_CHARGES);
  });

  it('Full Refund + GCash without a reference is blocked client-side, resolveDeposit never called', async () => {
    const user = userEvent.setup();
    renderModal({ depositId: 9 });

    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('Suggested refund');
    await user.click(within(dialog).getByRole('radio', { name: 'Full Refund' }));
    await user.selectOptions(within(dialog).getByLabelText(/^Method/), 'GCash');
    await user.click(within(dialog).getByRole('button', { name: 'Resolve deposit' }));

    expect(depositsApi.resolveDeposit).not.toHaveBeenCalled();
    expect(within(dialog).getByText(/Reference no\. is required/)).toBeInTheDocument();
  });

  it('Full Refund + GCash + reference calls resolveDeposit with both fields', async () => {
    const user = userEvent.setup();
    depositsApi.resolveDeposit.mockResolvedValue({ ...HELD_NO_CHARGES, status: 'Full Refund', refund_method: 'GCash' });
    renderModal({ depositId: 9 });

    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('Suggested refund');
    await user.click(within(dialog).getByRole('radio', { name: 'Full Refund' }));
    await user.selectOptions(within(dialog).getByLabelText(/^Method/), 'GCash');
    await user.type(within(dialog).getByLabelText(/Reference no\./), 'GCASH-REFUND-CLIENT-1');
    await user.click(within(dialog).getByRole('button', { name: 'Resolve deposit' }));

    await waitFor(() =>
      expect(depositsApi.resolveDeposit).toHaveBeenCalledWith(9, {
        status: 'Full Refund',
        refund_method: 'GCash',
        refund_reference_no: 'GCASH-REFUND-CLIENT-1',
      }),
    );
  });

  it('Full Refund + Cash calls resolveDeposit with refund_method only, no reference key', async () => {
    const user = userEvent.setup();
    depositsApi.resolveDeposit.mockResolvedValue({ ...HELD_NO_CHARGES, status: 'Full Refund', refund_method: 'Cash' });
    renderModal({ depositId: 9 });

    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('Suggested refund');
    await user.click(within(dialog).getByRole('radio', { name: 'Full Refund' }));
    await user.selectOptions(within(dialog).getByLabelText(/^Method/), 'Cash');
    await user.click(within(dialog).getByRole('button', { name: 'Resolve deposit' }));

    await waitFor(() =>
      expect(depositsApi.resolveDeposit).toHaveBeenCalledWith(9, { status: 'Full Refund', refund_method: 'Cash' }),
    );
  });

  it('a resolved deposit shows Collected via and Refunded via labeled distinctly', async () => {
    depositsApi.getDeposit.mockResolvedValue({
      ...HELD_NO_CHARGES,
      status: 'Full Refund',
      refund_amount: '23000.00',
      collection_method: 'Cash',
      refund_method: 'GCash',
      refund_reference_no: 'GCASH-REFUND-SHOWN-1',
      resolved_at: '2026-07-10 10:00:00',
    });
    renderModal({ depositId: 9 });

    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('Collected via');
    expect(within(dialog).getByText('Refunded via')).toBeInTheDocument();
    expect(within(dialog).getByText(/GCASH-REFUND-SHOWN-1/)).toBeInTheDocument();
  });
});
