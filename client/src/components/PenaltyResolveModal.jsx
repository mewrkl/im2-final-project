import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getPenalty, resolvePenalty } from '../api/penalties.js';
import { ApiError } from '../api/client.js';
import { formatMoney, formatDate } from '../lib/format.js';
import Modal from './Modal.jsx';
import Button from './Button.jsx';
import StatusBadge from './StatusBadge.jsx';
import Spinner from './Spinner.jsx';
import Field from './form/Field.jsx';
import Select from './form/Select.jsx';
import FormActions from './form/FormActions.jsx';
import { useToast } from '../context/ToastContext.jsx';

function Detail({ label, children }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-gray-400">{label}</dt>
      <dd className="mt-0.5 text-sm text-gray-900">{children}</dd>
    </div>
  );
}

/**
 * Penalty detail + resolve modal — shared by
 * Penalties.jsx and RentalDetail.jsx. D2's method-vs-status split stays two
 * separate actions (Resolve, which requires a method; Waive, which forbids
 * one) rather than one flat three-choice dropdown.
 */
export default function PenaltyResolveModal({ penaltyId, open, onClose, onResolved }) {
  const { showToast } = useToast();
  const [penalty, setPenalty] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');

  // action is 'resolve' | 'waive' — decided by which button staff picks;
  // the resolution_method field only exists (and is only sent) for 'resolve'.
  const [action, setAction] = useState('resolve');
  const [resolutionMethod, setResolutionMethod] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  // Waiving is irreversible (the penalty is written off, not just resolved)
  // — a swap-in confirm pane sits between the form and the actual submit
  // for that one outcome only. Resolve stays one-click.
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (!open || !penaltyId) return;

    setLoading(true);
    setLoadError('');
    setFormError('');
    setAction('resolve');
    setResolutionMethod('');
    setPenalty(null);
    setConfirming(false);

    let cancelled = false;
    getPenalty(penaltyId)
      .then((row) => {
        if (!cancelled) setPenalty(row);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err instanceof ApiError ? err.message : 'Could not load this penalty.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, penaltyId]);

  const canResolve = penalty && penalty.status === 'Pending';

  async function doResolve() {
    setFormError('');
    setSubmitting(true);
    try {
      const body =
        action === 'resolve'
          ? { status: 'Resolved', resolution_method: resolutionMethod }
          : { status: 'Waived' };
      await resolvePenalty(penaltyId, body);
      showToast(action === 'resolve' ? 'Penalty resolved' : 'Penalty waived');
      onResolved?.();
      onClose?.();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Could not resolve this penalty. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  function submit(event) {
    event.preventDefault();
    if (action === 'waive') {
      setFormError('');
      setConfirming(true);
      return;
    }
    doResolve();
  }

  return (
    <Modal open={open} onClose={onClose} title={penalty ? `Penalty #${penalty.penalty_id}` : 'Penalty'}>
      {loading ? (
        <div className="flex justify-center py-10">
          <Spinner size="lg" />
        </div>
      ) : loadError ? (
        <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
          {loadError}
        </div>
      ) : (
        penalty && (
          <div className="flex flex-col gap-5">
            <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Detail label="Rental">
                <Link to={`/rentals/${penalty.rental_id}`} className="font-medium text-accent-600 hover:text-accent-700">
                  #{penalty.rental_id}
                </Link>
              </Detail>
              <Detail label="Customer">{penalty.customer_name}</Detail>
              <Detail label="Days overdue">{penalty.days_overdue}</Detail>
              <Detail label="Daily rate">{formatMoney(penalty.daily_penalty_rate)}</Detail>
              <Detail label="Penalty amount">{formatMoney(penalty.penalty_amount)}</Detail>
              <Detail label="Status">
                <StatusBadge value={penalty.status} />
              </Detail>
              {penalty.status !== 'Pending' && (
                <>
                  <Detail label="Resolution method">
                    {penalty.resolution_method || <span className="text-gray-400">—</span>}
                  </Detail>
                  <Detail label="Assessed at">{formatDate(penalty.assessed_at)}</Detail>
                </>
              )}
            </dl>

            {canResolve && confirming ? (
              <div className="flex flex-col gap-4 border-t border-gray-100 pt-4">
                <h3 className="text-sm font-semibold text-gray-900">Confirm waiver</h3>
                <p className="text-sm text-gray-600">
                  The {formatMoney(penalty.penalty_amount)} penalty will be written off and cannot be re-assessed.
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
                    Confirm waiver
                  </Button>
                </div>
              </div>
            ) : canResolve ? (
              <form onSubmit={submit} noValidate className="flex flex-col gap-4 border-t border-gray-100 pt-4">
                <h3 className="text-sm font-semibold text-gray-900">Resolve penalty</h3>

                {formError && (
                  <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
                    {formError}
                  </div>
                )}

                <div className="inline-flex w-fit rounded-md border border-gray-200 bg-white p-1 shadow-card">
                  <button
                    type="button"
                    onClick={() => setAction('resolve')}
                    className={`rounded px-4 py-1.5 text-sm font-medium transition-colors ${
                      action === 'resolve' ? 'bg-accent-600 text-white shadow-card' : 'text-gray-600 hover:text-gray-900'
                    }`}
                  >
                    Resolve
                  </button>
                  <button
                    type="button"
                    onClick={() => setAction('waive')}
                    className={`rounded px-4 py-1.5 text-sm font-medium transition-colors ${
                      action === 'waive' ? 'bg-accent-600 text-white shadow-card' : 'text-gray-600 hover:text-gray-900'
                    }`}
                  >
                    Waive
                  </button>
                </div>

                {action === 'resolve' ? (
                  <Field label="Resolution method" required>
                    <Select
                      enumKey="penaltyResolutionMethod"
                      placeholder="Select a method"
                      value={resolutionMethod}
                      onChange={(e) => setResolutionMethod(e.target.value)}
                      required
                    />
                  </Field>
                ) : (
                  <p className="text-sm text-gray-500">The penalty will be waived — no resolution method is recorded.</p>
                )}

                <FormActions
                  onCancel={onClose}
                  pending={submitting}
                  submitLabel={action === 'resolve' ? 'Resolve penalty' : 'Waive penalty'}
                />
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
