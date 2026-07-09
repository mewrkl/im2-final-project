import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getDeposit, getDepositSuggestion, resolveDeposit } from '../api/deposits.js';
import { ApiError } from '../api/client.js';
import { formatMoney, formatDate } from '../lib/format.js';
import Modal from './Modal.jsx';
import Button from './Button.jsx';
import StatusBadge from './StatusBadge.jsx';
import Spinner from './Spinner.jsx';
import Field from './form/Field.jsx';
import Select from './form/Select.jsx';
import MoneyInput from './form/MoneyInput.jsx';
import TextArea from './form/TextArea.jsx';
import FormActions from './form/FormActions.jsx';
import { useEnums } from '../context/EnumsContext.jsx';
import { useToast } from '../context/ToastContext.jsx';

// Mirrors the server's rental-state guard (deposits.service.js):
// a Held deposit can only be resolved once its rental is no longer "still
// out on time". Not a DB ENUM — a derived business subset, kept local
// rather than pulled from useEnums() (parallels RentalDetail's
// RETURNABLE_STATUSES).
const RESOLVABLE_RENTAL_STATUSES = ['Returned', 'Overdue', 'Cancelled'];

function Detail({ label, children }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-gray-400">{label}</dt>
      <dd className="mt-0.5 text-sm text-gray-900">{children}</dd>
    </div>
  );
}

/**
 * Deposit detail + resolve modal — shared by
 * Deposits.jsx (the queue's row-click detail) and RentalDetail.jsx (the
 * card's inline "Resolve deposit" button), so the return -> resolve flow
 * happens on one screen. Self-contained: fetches the deposit + A7
 * suggestion by id whenever it opens.
 */
export default function DepositResolveModal({ depositId, open, onClose, onResolved }) {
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
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  // Forfeited is irreversible (the customer gets nothing back) — a swap-in
  // confirm pane sits between the form and the actual submit for that one
  // outcome only. Every other resolution stays one-click.
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (!open || !depositId) return;

    setLoading(true);
    setLoadError('');
    setFormError('');
    setStatus('Full Refund');
    setMethod('');
    setNotes('');
    setDeposit(null);
    setSuggestion(null);
    setConfirming(false);

    let cancelled = false;
    Promise.all([getDeposit(depositId), getDepositSuggestion(depositId)])
      .then(([depositRow, suggestionRow]) => {
        if (cancelled) return;
        setDeposit(depositRow);
        setSuggestion(suggestionRow);
        setRefundAmount(suggestionRow.suggested_refund);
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

  async function doResolve() {
    setFormError('');
    setSubmitting(true);
    try {
      const body = { status };
      if (status === 'Partial Refund') {
        body.refund_amount = refundAmount;
      }
      if (method) {
        body.method = method;
      }
      if (notes.trim()) {
        body.notes = notes.trim();
      }
      await resolveDeposit(depositId, body);
      showToast(`Deposit marked ${status}`);
      onResolved?.();
      onClose?.();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Could not resolve this deposit. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  function submit(event) {
    event.preventDefault();
    if (status === 'Forfeited') {
      setFormError('');
      setConfirming(true);
      return;
    }
    doResolve();
  }

  return (
    <Modal open={open} onClose={onClose} title={deposit ? `Deposit #${deposit.deposit_id}` : 'Deposit'}>
      {loading ? (
        <div className="flex justify-center py-10">
          <Spinner size="lg" />
        </div>
      ) : loadError ? (
        <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
          {loadError}
        </div>
      ) : (
        deposit && (
          <div className="flex flex-col gap-5">
            <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Detail label="Rental">
                <Link to={`/rentals/${deposit.rental_id}`} className="font-medium text-accent-600 hover:text-accent-700">
                  #{deposit.rental_id}
                </Link>{' '}
                <StatusBadge value={deposit.rental_status} />
              </Detail>
              <Detail label="Customer">{deposit.customer_name}</Detail>
              <Detail label="Amount held">{formatMoney(deposit.amount)}</Detail>
              <Detail label="Status">
                <StatusBadge value={deposit.status} />
              </Detail>
              {deposit.status !== 'Held' && (
                <>
                  <Detail label="Refunded">{formatMoney(deposit.refund_amount)}</Detail>
                  <Detail label="Method">{deposit.method || <span className="text-gray-400">—</span>}</Detail>
                  <Detail label="Resolved at">{formatDate(deposit.resolved_at)}</Detail>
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
                    {Number(suggestion.uncovered) > 0 && (
                      <p className="mt-2 rounded-md bg-amber-50 px-2 py-1.5 text-xs text-amber-700 ring-1 ring-inset ring-amber-600/20">
                        {formatMoney(suggestion.uncovered)} is not covered by the deposit — consider Forfeited.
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
                    {resolveTargets.map((target) => (
                      <label
                        key={target}
                        className="flex cursor-pointer items-center gap-2 rounded-md border border-gray-200 px-3 py-2 text-sm has-[:checked]:border-accent-500 has-[:checked]:bg-accent-50"
                      >
                        <input
                          type="radio"
                          name="deposit-resolve-status"
                          value={target}
                          checked={status === target}
                          onChange={() => setStatus(target)}
                          className="h-4 w-4 border-gray-300 text-accent-600 focus-visible:outline-2 focus-visible:outline-accent-500"
                        />
                        {target}
                      </label>
                    ))}
                  </div>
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

                <Field label="Notes">
                  <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" />
                </Field>

                <FormActions onCancel={onClose} pending={submitting} submitLabel="Resolve deposit" />
              </form>
            ) : (
              <div className="flex justify-end border-t border-gray-100 pt-4">
                <Button variant="secondary" onClick={onClose}>
                  Close
                </Button>
              </div>
            )}
          </div>
        )
      )}
    </Modal>
  );
}
