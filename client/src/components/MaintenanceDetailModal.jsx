import { useEffect, useState } from 'react';
import { getMaintenance, updateMaintenanceStatus } from '../api/maintenance.js';
import { ApiError } from '../api/client.js';
import { formatMoney, formatDate } from '../lib/format.js';
import Modal from './Modal.jsx';
import Button from './Button.jsx';
import StatusBadge from './StatusBadge.jsx';
import Spinner from './Spinner.jsx';
import Field from './form/Field.jsx';
import MoneyInput from './form/MoneyInput.jsx';

function Detail({ label, children }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-gray-400">{label}</dt>
      <dd className="mt-0.5 text-sm text-gray-900">{children}</dd>
    </div>
  );
}

/**
 * Log detail modal — mirrors DepositResolveModal/PenaltyResolveModal's
 * shape (fetch-on-open, inline error banner). Unlike those queues, a log
 * can carry two independent legal actions at once (Scheduled -> both Start
 * and Complete are legal, since skipping In Progress is allowed), so both
 * render as separate action rows rather than one radio-choice form.
 */
export default function MaintenanceDetailModal({ maintenanceId, open, onClose, onUpdated }) {
  const [log, setLog] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');

  const [finalCost, setFinalCost] = useState('');
  const [startPending, setStartPending] = useState(false);
  const [completePending, setCompletePending] = useState(false);
  const [actionError, setActionError] = useState('');

  useEffect(() => {
    if (!open || !maintenanceId) return undefined;

    setLoading(true);
    setLoadError('');
    setActionError('');
    setFinalCost('');
    setLog(null);

    let cancelled = false;
    getMaintenance(maintenanceId)
      .then((row) => {
        if (cancelled) return;
        setLog(row);
        // Seed the actual-cost box with the quote, as a real VALUE rather than
        // a placeholder. Most jobs land on their estimate, so this is the
        // right answer most of the time and stays editable when it isn't —
        // and a placeholder submitted nothing, which silently dropped
        // damage-spawned repair costs out of the maintenance-cost report.
        if (row.estimated_cost !== null && row.estimated_cost !== undefined) {
          setFinalCost(String(row.estimated_cost));
        }
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err instanceof ApiError ? err.message : 'Could not load this log.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, maintenanceId]);

  const canStart = log && log.status === 'Scheduled';
  const canComplete = log && log.status !== 'Completed';

  async function handleStart() {
    setActionError('');
    setStartPending(true);
    try {
      await updateMaintenanceStatus(maintenanceId, { status: 'In Progress' });
      onUpdated?.();
      onClose?.();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not start this job. Please try again.');
    } finally {
      setStartPending(false);
    }
  }

  async function handleComplete(event) {
    event.preventDefault();
    setActionError('');
    setCompletePending(true);
    try {
      await updateMaintenanceStatus(maintenanceId, {
        status: 'Completed',
        actual_cost: Number(finalCost),
      });
      onUpdated?.();
      onClose?.();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not complete this job. Please try again.');
    } finally {
      setCompletePending(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={log ? `Maintenance #${log.maintenance_id}` : 'Maintenance log'}>
      {loading ? (
        <div className="flex justify-center py-10">
          <Spinner size="lg" />
        </div>
      ) : loadError ? (
        <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
          {loadError}
        </div>
      ) : (
        log && (
          <div className="flex flex-col gap-5">
            <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Detail label="Unit">
                <span className="font-medium text-gray-900">{log.serial_number}</span>{' '}
                <span className="text-gray-500">{log.brand ? `${log.brand} ` : ''}{log.model}</span>
              </Detail>
              <Detail label="Type">{log.maintenance_type}</Detail>
              <Detail label="Status">
                <StatusBadge value={log.status} />
              </Detail>
              <Detail label="Estimated cost">
                {log.estimated_cost !== null && log.estimated_cost !== undefined ? (
                  formatMoney(log.estimated_cost)
                ) : (
                  <span className="text-gray-400">Awaiting quote</span>
                )}
              </Detail>
              <Detail label="Actual cost">
                {log.actual_cost !== null && log.actual_cost !== undefined ? (
                  formatMoney(log.actual_cost)
                ) : (
                  <span className="text-gray-400">—</span>
                )}
              </Detail>
              <Detail label="Performed by">{log.performed_by || <span className="text-gray-400">—</span>}</Detail>
              <Detail label="Created">{formatDate(log.created_at)}</Detail>
              <Detail label="Started">{log.started_at ? formatDate(log.started_at) : <span className="text-gray-400">—</span>}</Detail>
              <Detail label="Completed">{log.completed_at ? formatDate(log.completed_at) : <span className="text-gray-400">—</span>}</Detail>
              {log.description && <Detail label="Description">{log.description}</Detail>}
              {log.assessment_id && (
                <Detail label="Origin">
                  Damage assessment #{log.assessment_id} — {log.assessment_severity}: {log.assessment_description}
                </Detail>
              )}
            </dl>

            {actionError && (
              <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
                {actionError}
              </div>
            )}

            {(canStart || canComplete) && (
              <div className="flex flex-col gap-4 border-t border-gray-100 pt-4">
                <h3 className="text-sm font-semibold text-gray-900">Update status</h3>

                {canStart && (
                  <div className="flex items-center justify-between gap-3 rounded-md bg-gray-50 p-3 ring-1 ring-inset ring-gray-200">
                    <p className="text-sm text-gray-600">Begin work on this unit.</p>
                    <Button type="button" variant="secondary" loading={startPending} onClick={handleStart}>
                      Start
                    </Button>
                  </div>
                )}

                {canComplete && (
                  <form onSubmit={handleComplete} className="flex flex-col gap-3 rounded-md bg-gray-50 p-3 ring-1 ring-inset ring-gray-200">
                    {/* Required: a finished job has a bill, and completing
                        without one would drop the repair out of the
                        maintenance-cost report entirely. Pre-filled with the
                        quote (see the fetch effect) so the common case is one
                        click, and the disabled submit makes the requirement
                        visible before the server has to say so. */}
                    <Field label="Actual cost" required>
                      <MoneyInput
                        value={finalCost}
                        onChange={(e) => setFinalCost(e.target.value)}
                        placeholder="What the work cost"
                        disabled={completePending}
                        required
                      />
                    </Field>
                    <div className="flex justify-end">
                      <Button type="submit" variant="primary" loading={completePending} disabled={finalCost === ''}>
                        Mark completed
                      </Button>
                    </div>
                  </form>
                )}
              </div>
            )}

            <div className="flex justify-end border-t border-gray-100 pt-4">
              <Button variant="secondary" onClick={onClose}>
                Close
              </Button>
            </div>
          </div>
        )
      )}
    </Modal>
  );
}
