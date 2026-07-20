import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getDeposit, getDepositSuggestion, resolveDeposit, settleBalance } from '../api/deposits.js';
import { ApiError } from '../api/client.js';
import { formatMoney, formatDate } from '../lib/format.js';
import { settlementStatusLabel } from '../lib/settlement.js';
import Button from './Button.jsx';
import StatusBadge from './StatusBadge.jsx';
import Spinner from './Spinner.jsx';
import Field from './form/Field.jsx';
import Select from './form/Select.jsx';
import TextInput from './form/TextInput.jsx';
import MoneyInput from './form/MoneyInput.jsx';
import TextArea from './form/TextArea.jsx';
import FormActions from './form/FormActions.jsx';
import { useEnums } from '../context/EnumsContext.jsx';
import { useToast } from '../context/ToastContext.jsx';

// Mirrors the server's rental-state guard (deposits.service.js's
// RESOLVABLE_RENTAL_STATUSES): a Held deposit can only be resolved once its
// rental is closed out — Returned. 'Overdue' is deliberately excluded — a
// customer who never comes back is closed out through the return flow
// (marking the missing units Lost), not by forfeiting against a rental
// that's still nominally "out". Not a DB ENUM — a derived business subset,
// kept local rather than pulled from useEnums() (parallels RentalDetail's
// RETURNABLE_STATUSES).
const RESOLVABLE_RENTAL_STATUSES = ['Returned'];

function Detail({ label, children }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-gray-400">{label}</dt>
      <dd className="mt-0.5 text-sm text-gray-900">{children}</dd>
    </div>
  );
}

// Mirrors the server's chargesTotal + shortfall math (deposits.service.js /
// db/deposits.js's computeUncovered) so the ledger shown here previews
// exactly what resolving would record, not just the A7 suggestion's own
// full-deduction scenario. Returns 0 when nothing would be owed.
function previewUncovered(suggestion, status, refundAmount) {
  if (!suggestion) return 0;
  const chargesTotal = Number(suggestion.penalty_due) + Number(suggestion.damage_charges);
  const depositAmount = Number(suggestion.deposit_amount);
  let refund;
  if (status === 'Full Refund') refund = depositAmount;
  else if (status === 'Forfeited') refund = 0;
  else refund = Number(refundAmount) || 0;
  return Math.max(chargesTotal - (depositAmount - refund), 0);
}

/**
 * Deposit detail + resolve form — inner body only, no modal chrome, so it
 * renders inside DepositResolveModal's `<Modal>` wrapper (shared by
 * Deposits.jsx and RentalDetail.jsx) AND inline on the guided settle page
 * (client/src/pages/RentalSettle.jsx, both for the initial resolve step and
 * — a fresh mount, same component — the post-resolve "settle the balance"
 * step). Self-contained: fetches the deposit + A7 suggestion by id
 * whenever it mounts/opens.
 *
 * Once resolved, a shortfall (uncovered_amount/uncovered_status) is a
 * recorded fact, not a suggestion — this body doubles as where staff mark
 * that balance Paid or Written Off via settleBalance.
 *
 * `onCancel` is generic, not `onClose`: the modal wrapper maps it to
 * closing the dialog, the settle page maps it to "Skip for now". On
 * success this only calls `onResolved` (with the resolved row, so a
 * caller can inspect `uncovered_amount`) — the modal wrapper is the one
 * that additionally closes itself; the settle page instead advances to the
 * next step.
 */
export default function DepositResolveBody({ depositId, open, onCancel, onResolved, cancelLabel, showSettleLink = false }) {
  const enums = useEnums();
  const { showToast } = useToast();
  // depositStatus ENUM minus 'Held' (ADR-0004 — 'Held' is the starting
  // state, not a resolve target; server-side mirror in
  // deposits.service.js's RESOLVE_TARGETS). [] while enums are loading.
  const resolveTargets = (enums?.depositStatus ?? []).filter((value) => value !== 'Held');

  const [deposit, setDeposit] = useState(null);
  const [suggestion, setSuggestion] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');

  const [status, setStatus] = useState('Full Refund');
  const [refundAmount, setRefundAmount] = useState('');
  const [method, setMethod] = useState('');
  const [refundReferenceNo, setRefundReferenceNo] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  // Forfeited is irreversible (the customer gets nothing back) — a swap-in
  // confirm pane sits between the form and the actual submit for that one
  // outcome only. Every other resolution stays one-click.
  const [confirming, setConfirming] = useState(false);

  // Balance settlement (post-resolve). "Paid" just records money already
  // collected — one click, like Full/Partial Refund above. "Written Off"
  // forgives it, so it gets the same confirm-pane treatment as Forfeited.
  const [settleSubmitting, setSettleSubmitting] = useState(false);
  const [settleError, setSettleError] = useState('');
  const [writeOffConfirming, setWriteOffConfirming] = useState(false);
  const [balanceMethod, setBalanceMethod] = useState('');
  const [balanceReferenceNo, setBalanceReferenceNo] = useState('');

  useEffect(() => {
    if (!open || !depositId) return;

    setLoading(true);
    setLoadError('');
    setFormError('');
    setStatus('Full Refund');
    setMethod('');
    setRefundReferenceNo('');
    setNotes('');
    setDeposit(null);
    setSuggestion(null);
    setConfirming(false);
    setSettleError('');
    setWriteOffConfirming(false);
    setBalanceMethod('');
    setBalanceReferenceNo('');

    let cancelled = false;
    Promise.all([getDeposit(depositId), getDepositSuggestion(depositId)])
      .then(([depositRow, suggestionRow]) => {
        if (cancelled) return;
        setDeposit(depositRow);
        setSuggestion(suggestionRow);
        setRefundAmount(suggestionRow.suggested_refund);
        // A Full Refund would be rejected (422) whenever charges are
        // outstanding — default to a target that can actually submit instead
        // of landing on one that can't.
        //
        // Which one depends on whether the deposit survives the charges.
        // Partial Refund is only accepted STRICTLY between 0 and the deposit
        // amount; the boundaries belong to Full Refund and Forfeited. So when
        // the charges swallow the deposit whole the suggestion is 0.00, and
        // defaulting to Partial would be rejected for exactly the same reason
        // Full is. Forfeited is the only submittable target there — and it is
        // also the truthful one: nothing is going back.
        const chargesTotal = Number(suggestionRow.penalty_due) + Number(suggestionRow.damage_charges);
        if (chargesTotal > 0) {
          setStatus(Number(suggestionRow.suggested_refund) > 0 ? 'Partial Refund' : 'Forfeited');
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(err instanceof ApiError ? err.message : 'Could not load this deposit.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, depositId]);

  const canResolve =
    deposit && deposit.status === 'Held' && RESOLVABLE_RENTAL_STATUSES.includes(deposit.rental_status);

  const chargesTotal = suggestion ? Number(suggestion.penalty_due) + Number(suggestion.damage_charges) : 0;
  const fullRefundBlocked = chargesTotal > 0;
  const preview = previewUncovered(suggestion, status, refundAmount);

  // Damaged or Lost lines whose cost has not been recorded — every resolve
  // target 422s until they are assessed, so the form is replaced rather than
  // shown.
  const unassessedLines = suggestion?.unassessed_lines ?? [];

  // A resolved deposit with a recorded, still-Outstanding shortfall — the
  // one shape that shows the settle actions.
  const hasOutstandingBalance =
    deposit && deposit.status !== 'Held' && deposit.uncovered_amount !== null && deposit.uncovered_status === 'Outstanding';

  async function doResolve() {
    setFormError('');
    setSubmitting(true);
    try {
      const body = { status };
      if (status === 'Partial Refund') {
        body.refund_amount = refundAmount;
      }
      if (method) {
        body.refund_method = method;
        if (refundReferenceNo.trim()) {
          body.refund_reference_no = refundReferenceNo.trim();
        }
      }
      if (notes.trim()) {
        body.notes = notes.trim();
      }
      const result = await resolveDeposit(depositId, body);
      showToast(`Deposit marked ${status}`);
      onResolved?.(result);
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Could not resolve this deposit. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  function submit(event) {
    event.preventDefault();
    if (status !== 'Forfeited' && method === 'GCash' && !refundReferenceNo.trim()) {
      setFormError('Reference no. is required when the method is GCash.');
      return;
    }
    if (status === 'Forfeited') {
      setFormError('');
      setConfirming(true);
      return;
    }
    doResolve();
  }

  async function doSettle(uncoveredStatus) {
    setSettleError('');
    if (uncoveredStatus === 'Paid') {
      if (!balanceMethod) {
        setSettleError('Select a payment method before marking this balance paid.');
        return;
      }
      if (balanceMethod === 'GCash' && !balanceReferenceNo.trim()) {
        setSettleError('Reference no. is required when the method is GCash.');
        return;
      }
    }
    setSettleSubmitting(true);
    try {
      const body = { uncovered_status: uncoveredStatus };
      if (uncoveredStatus === 'Paid') {
        body.balance_method = balanceMethod;
        if (balanceReferenceNo.trim()) {
          body.balance_reference_no = balanceReferenceNo.trim();
        }
      }
      const result = await settleBalance(depositId, body);
      showToast(uncoveredStatus === 'Paid' ? 'Balance marked paid' : 'Balance written off');
      onResolved?.(result);
    } catch (err) {
      setSettleError(err instanceof ApiError ? err.message : 'Could not update this balance. Please try again.');
    } finally {
      setSettleSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="flex justify-center py-10">
        <Spinner size="lg" />
      </div>
    );
  }

  if (loadError) {
    return (
      <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
        {loadError}
      </div>
    );
  }

  if (!deposit) return null;

  return (
    <div className="flex flex-col gap-5">
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Detail label="Rental">
          <Link to={`/rentals/${deposit.rental_id}`} className="font-medium text-accent-600 hover:text-accent-700">
            #{deposit.rental_id}
          </Link>{' '}
          {/* Derived settlement word (Unsettled while resolving a Held
              deposit), not the bare 'Returned' — one vocabulary everywhere. */}
          <StatusBadge value={settlementStatusLabel(deposit.rental_status, deposit.settlement_state)} />
        </Detail>
        <Detail label="Customer">{deposit.customer_name}</Detail>
        <Detail label="Amount held">{formatMoney(deposit.amount)}</Detail>
        <Detail label="Status">
          <StatusBadge value={deposit.status} />
        </Detail>
        <Detail label="Collected via">
          {deposit.collection_method}
          {deposit.reference_no ? ` · ${deposit.reference_no}` : ''}
        </Detail>
        {deposit.status !== 'Held' && (
          <>
            <Detail label="Refunded">{formatMoney(deposit.refund_amount)}</Detail>
            <Detail label="Refunded via">
              {deposit.refund_method ? (
                <>
                  {deposit.refund_method}
                  {deposit.refund_reference_no ? ` · ${deposit.refund_reference_no}` : ''}
                </>
              ) : (
                <span className="text-gray-400">—</span>
              )}
            </Detail>
            <Detail label="Resolved at">{formatDate(deposit.resolved_at)}</Detail>
            {deposit.uncovered_amount !== null && (
              <Detail label="Balance owed">
                {formatMoney(deposit.uncovered_amount)} <StatusBadge value={deposit.uncovered_status} />
              </Detail>
            )}
            {deposit.uncovered_status === 'Paid' && (
              <Detail label="Balance payment">
                {deposit.balance_method}
                {deposit.balance_reference_no ? ` · ${deposit.balance_reference_no}` : ''}
              </Detail>
            )}
          </>
        )}
        {deposit.notes && <Detail label="Notes">{deposit.notes}</Detail>}
      </dl>

      {canResolve && confirming ? (
        <div className="flex flex-col gap-4 border-t border-gray-100 pt-4">
          <h3 className="text-sm font-semibold text-gray-900">Confirm forfeiture</h3>
          <p className="text-sm text-gray-600">
            The held {formatMoney(deposit.amount)} will be kept by the shop and the customer receives no
            refund. This cannot be undone.
          </p>

          {formError && (
            <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
              {formError}
            </div>
          )}

          <div className="flex justify-end gap-3">
            <Button variant="secondary" onClick={() => setConfirming(false)} disabled={submitting}>
              Back
            </Button>
            <Button variant="danger" loading={submitting} onClick={doResolve}>
              Confirm forfeiture
            </Button>
          </div>
        </div>
      ) : canResolve && unassessedLines.length > 0 ? (
        // Every resolve target is rejected while a Damaged or Lost line
        // has no assessment (deposits.service.js), and the ledger is
        // actively misleading here: charges read 0.00 only because the
        // cost has not been priced yet, so a refund form would invite
        // the one action guaranteed to fail. Send staff to the missing
        // step instead of offering the choice.
        <div className="flex flex-col gap-3 border-t border-gray-100 pt-4">
          <h3 className="text-sm font-semibold text-gray-900">Record the cost first</h3>
          <p className="text-sm text-gray-600">
            {unassessedLines.length === 1
              ? 'A unit on this rental was returned damaged or never came back'
              : 'Units on this rental were returned damaged or never came back'}
            , and what {unassessedLines.length === 1 ? 'it cost has' : 'they cost have'} not been recorded yet —
            so there is nothing to settle this deposit against.
          </p>
          <p className="text-sm text-gray-600">
            Record a damage assessment for{' '}
            <span className="font-medium text-gray-900">
              {unassessedLines.map((line) => `${line.serial_number} (${line.return_condition})`).join(', ')}
            </span>
            , then settle the deposit against the real figure.
          </p>
          {showSettleLink && (
            <Link to={`/rentals/${deposit.rental_id}/settle`} className="self-start">
              <Button variant="secondary">Go to guided settlement</Button>
            </Link>
          )}
        </div>
      ) : canResolve ? (
        <form onSubmit={submit} noValidate className="flex flex-col gap-4 border-t border-gray-100 pt-4">
          <h3 className="text-sm font-semibold text-gray-900">Resolve deposit</h3>

          {suggestion && (
            <div className="rounded-md bg-gray-50 p-4 text-sm ring-1 ring-inset ring-gray-200">
              <div className="flex items-center justify-between text-gray-600">
                <span>Deposit amount</span>
                <span className="font-medium text-gray-900">{formatMoney(suggestion.deposit_amount)}</span>
              </div>
              <div className="mt-1 flex items-center justify-between text-gray-600">
                <span>− Penalty due</span>
                <span>{formatMoney(suggestion.penalty_due)}</span>
              </div>
              <div className="flex items-center justify-between text-gray-600">
                <span>− Damage charges</span>
                <span>{formatMoney(suggestion.damage_charges)}</span>
              </div>
              <div className="mt-2 flex items-center justify-between border-t border-gray-200 pt-2 font-semibold text-gray-900">
                <span>Suggested refund</span>
                <span>{formatMoney(suggestion.suggested_refund)}</span>
              </div>
              {preview > 0 && (
                <p className="mt-2 rounded-md bg-amber-50 px-2 py-1.5 text-xs text-amber-700 ring-1 ring-inset ring-amber-600/20">
                  Resolving as {status} will record a balance of {formatMoney(preview)} the customer still owes
                  — you can mark it paid or write it off afterward.
                </p>
              )}
            </div>
          )}

          {formError && (
            <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
              {formError}
            </div>
          )}

          <Field label="Resolution">
            <div className="flex flex-col gap-2">
              {resolveTargets.map((target) => {
                const disabled = target === 'Full Refund' && fullRefundBlocked;
                return (
                  <label
                    key={target}
                    className={`flex items-center gap-2 rounded-md border border-gray-200 px-3 py-2 text-sm has-[:checked]:border-accent-500 has-[:checked]:bg-accent-50 ${
                      disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
                    }`}
                  >
                    <input
                      type="radio"
                      name="deposit-resolve-status"
                      value={target}
                      checked={status === target}
                      onChange={() => setStatus(target)}
                      disabled={disabled}
                      className="h-4 w-4 border-gray-300 text-accent-600 focus-visible:outline-2 focus-visible:outline-accent-500"
                    />
                    {target}
                  </label>
                );
              })}
            </div>
            {fullRefundBlocked && (
              <p className="text-xs text-gray-500">
                Full Refund is unavailable — this rental carries {formatMoney(suggestion.penalty_due)} in
                penalty and {formatMoney(suggestion.damage_charges)} in damage charges. Use Partial Refund or
                Forfeited.
              </p>
            )}
          </Field>

          <Field label="Refund amount">
            <MoneyInput
              disabled={status !== 'Partial Refund'}
              value={status === 'Partial Refund' ? refundAmount : status === 'Forfeited' ? '0.00' : deposit.amount}
              onChange={(e) => setRefundAmount(e.target.value)}
              required={status === 'Partial Refund'}
            />
          </Field>

          <Field label="Method" required={status !== 'Forfeited'}>
            <Select
              enumKey="depositMethod"
              placeholder={status === 'Forfeited' ? 'No payment' : 'Select a method'}
              disabled={status === 'Forfeited'}
              value={method}
              onChange={(e) => setMethod(e.target.value)}
              required={status !== 'Forfeited'}
            />
          </Field>

          {status !== 'Forfeited' && (
            <Field label="Reference no." required={method === 'GCash'}>
              <TextInput
                maxLength={50}
                placeholder={method === 'GCash' ? 'GCash reference number' : 'Optional'}
                value={refundReferenceNo}
                onChange={(e) => setRefundReferenceNo(e.target.value)}
              />
            </Field>
          )}

          <Field label="Notes">
            <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" />
          </Field>

          <FormActions onCancel={onCancel} pending={submitting} submitLabel="Resolve deposit" cancelLabel={cancelLabel} />
        </form>
      ) : hasOutstandingBalance && writeOffConfirming ? (
        <div className="flex flex-col gap-4 border-t border-gray-100 pt-4">
          <h3 className="text-sm font-semibold text-gray-900">Confirm write-off</h3>
          <p className="text-sm text-gray-600">
            The outstanding {formatMoney(deposit.uncovered_amount)} balance will be forgiven — the shop
            records it as uncollectable rather than owed. This cannot be undone.
          </p>

          {settleError && (
            <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
              {settleError}
            </div>
          )}

          <div className="flex justify-end gap-3">
            <Button variant="secondary" onClick={() => setWriteOffConfirming(false)} disabled={settleSubmitting}>
              Back
            </Button>
            <Button variant="danger" loading={settleSubmitting} onClick={() => doSettle('Written Off')}>
              Confirm write-off
            </Button>
          </div>
        </div>
      ) : hasOutstandingBalance ? (
        <div className="flex flex-col gap-4 border-t border-gray-100 pt-4">
          <h3 className="text-sm font-semibold text-gray-900">Outstanding balance</h3>
          <p className="text-sm text-gray-600">
            The customer still owes {formatMoney(deposit.uncovered_amount)} beyond the deposit. Record what
            happens to it.
          </p>

          {settleError && (
            <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
              {settleError}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Payment method" required>
              <Select
                enumKey="depositMethod"
                placeholder="Select a method"
                value={balanceMethod}
                onChange={(e) => setBalanceMethod(e.target.value)}
              />
            </Field>
            <Field label="Reference no." required={balanceMethod === 'GCash'}>
              <TextInput
                maxLength={50}
                placeholder={balanceMethod === 'GCash' ? 'GCash reference number' : 'Optional'}
                value={balanceReferenceNo}
                onChange={(e) => setBalanceReferenceNo(e.target.value)}
              />
            </Field>
          </div>

          <div className="flex justify-end gap-3">
            <Button variant="secondary" onClick={onCancel} disabled={settleSubmitting}>
              Close
            </Button>
            <Button variant="secondary" onClick={() => setWriteOffConfirming(true)} disabled={settleSubmitting}>
              Write off
            </Button>
            <Button variant="primary" loading={settleSubmitting} onClick={() => doSettle('Paid')}>
              Mark paid
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex justify-end border-t border-gray-100 pt-4">
          <Button variant="secondary" onClick={onCancel}>
            Close
          </Button>
        </div>
      )}
    </div>
  );
}
