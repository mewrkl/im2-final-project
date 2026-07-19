import { useEffect, useState } from 'react';
import { getMaintenance, updateMaintenanceStatus } from '../api/maintenance.js';
import { ApiError } from '../api/client.js';
import { formatMoney, formatDate } from '../lib/format.js';
import { stageCaption } from '../lib/maintenanceStages.js';
import { useEnums } from '../context/EnumsContext.jsx';
import Modal from './Modal.jsx';
import Button from './Button.jsx';
import StatusBadge from './StatusBadge.jsx';
import Spinner from './Spinner.jsx';
import StageTracker from './StageTracker.jsx';
import Field from './form/Field.jsx';
import Select from './form/Select.jsx';
import TextInput from './form/TextInput.jsx';
import MoneyInput from './form/MoneyInput.jsx';

const CANCELLED = 'Cancelled';
const COMPLETED = 'Completed';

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
 * shape (fetch-on-open, inline error banner), plus the stage tracker.
 *
 * The actions are DERIVED from where the log currently is, not hard-coded:
 * any stage ahead of the current one is a legal move (skipping is allowed),
 * so the modal offers the next stage as the primary action and the rest as a
 * picker, rather than the old fixed Start/Complete pair that could only ever
 * describe a three-stage pipeline.
 */
export default function MaintenanceDetailModal({ maintenanceId, open, onClose, onUpdated }) {
  const enums = useEnums();
  const [log, setLog] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');

  const [finalCost, setFinalCost] = useState('');
  const [advanceTarget, setAdvanceTarget] = useState('');
  const [cancelNote, setCancelNote] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);
  const [advancePending, setAdvancePending] = useState(false);
  const [completePending, setCompletePending] = useState(false);
  const [cancelPending, setCancelPending] = useState(false);
  const [actionError, setActionError] = useState('');

  useEffect(() => {
    if (!open || !maintenanceId) return undefined;

    setLoading(true);
    setLoadError('');
    setActionError('');
    setFinalCost('');
    setAdvanceTarget('');
    setCancelNote('');
    setCancelOpen(false);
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

  // Mirrors the server's canTransition() (shared/maintenanceStages.js): every
  // stage strictly ahead on the pipeline is reachable, because skipping is
  // legal. Both terminal stages offer nothing — the work is over.
  const stages = enums?.maintenanceStage ?? [];
  const currentIndex = log ? stages.indexOf(log.status) : -1;
  const isTerminal = !log || log.status === COMPLETED || log.status === CANCELLED;
  const forwardStages = isTerminal || currentIndex === -1 ? [] : stages.slice(currentIndex + 1);
  // The last pipeline stage is Completed, which has its own form (it needs a
  // cost), so the plain "move to" picker never offers it.
  const intermediateStages = forwardStages.filter((stage) => stage !== COMPLETED);
  const nextStage = intermediateStages[0];
  const canComplete = !isTerminal;
  const canCancel = !isTerminal;

  async function runAction(body, setPending, fallbackMessage) {
    setActionError('');
    setPending(true);
    try {
      await updateMaintenanceStatus(maintenanceId, body);
      onUpdated?.();
      onClose?.();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : fallbackMessage);
    } finally {
      setPending(false);
    }
  }

  function handleAdvance(event) {
    event.preventDefault();
    return runAction(
      { status: advanceTarget || nextStage },
      setAdvancePending,
      'Could not move this job. Please try again.'
    );
  }

  function handleComplete(event) {
    event.preventDefault();
    return runAction(
      { status: COMPLETED, actual_cost: Number(finalCost) },
      setCompletePending,
      'Could not complete this job. Please try again.'
    );
  }

  function handleCancel(event) {
    event.preventDefault();
    return runAction(
      { status: CANCELLED, note: cancelNote.trim() },
      setCancelPending,
      'Could not cancel this job. Please try again.'
    );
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
            <StageTracker status={log.status} events={log.events ?? []} />

            <dl className="grid grid-cols-1 gap-4 border-t border-gray-100 pt-4 sm:grid-cols-2">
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

            {!isTerminal && (
              <div className="flex flex-col gap-4 border-t border-gray-100 pt-4">
                <h3 className="text-sm font-semibold text-gray-900">Move this job on</h3>

                {nextStage && (
                  <form
                    onSubmit={handleAdvance}
                    className="flex flex-col gap-3 rounded-md bg-gray-50 p-3 ring-1 ring-inset ring-gray-200"
                  >
                    {/* Defaults to the very next stage — the overwhelmingly
                        common move — while the picker keeps every legal skip
                        one click away, since a Cleaning job has no diagnose or
                        parts phase to walk through. */}
                    <Field label="Next stage">
                      <Select
                        options={intermediateStages}
                        value={advanceTarget || nextStage}
                        onChange={(e) => setAdvanceTarget(e.target.value)}
                        disabled={advancePending}
                      />
                    </Field>
                    <p className="text-xs text-gray-500">{stageCaption(advanceTarget || nextStage)}</p>
                    <div className="flex justify-end">
                      <Button type="submit" variant="secondary" loading={advancePending}>
                        Move to {advanceTarget || nextStage}
                      </Button>
                    </div>
                  </form>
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

                {canCancel && (
                  // Text-level at rest, never a filled red button sitting on
                  // the page: cancelling is destructive and irreversible, so it
                  // takes a deliberate second step that also collects the
                  // reason the server requires.
                  <div className="flex flex-col gap-3">
                    {cancelOpen ? (
                      <form
                        onSubmit={handleCancel}
                        className="flex flex-col gap-3 rounded-md bg-gray-50 p-3 ring-1 ring-inset ring-gray-200"
                      >
                        <p className="text-sm text-gray-700">
                          Cancelling closes this job without repair and releases {log.serial_number} back to the
                          rentable pool. It cannot be reopened.
                        </p>
                        <Field label="Reason" required>
                          <TextInput
                            value={cancelNote}
                            onChange={(e) => setCancelNote(e.target.value)}
                            placeholder="Why is this job being called off?"
                            disabled={cancelPending}
                            required
                          />
                        </Field>
                        <div className="flex justify-end gap-2">
                          <Button type="button" variant="ghost" onClick={() => setCancelOpen(false)}>
                            Keep the job
                          </Button>
                          <Button
                            type="submit"
                            variant="danger"
                            loading={cancelPending}
                            disabled={cancelNote.trim() === ''}
                          >
                            Cancel this job
                          </Button>
                        </div>
                      </form>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setCancelOpen(true)}
                        className="cursor-pointer self-start rounded-md text-sm font-medium text-red-700 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500"
                      >
                        Cancel this job
                      </button>
                    )}
                  </div>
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
