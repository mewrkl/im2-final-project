import { useEffect, useState } from 'react';
import { getMaintenance, updateMaintenanceStatus, updateMaintenanceEstimate } from '../api/maintenance.js';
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

  // The secondary paths stay collapsed so the default modal shows one clear
  // action: skipping ahead, completing before the last stage, and revising the
  // quote are all one deliberate click away rather than always on screen.
  const [skipOpen, setSkipOpen] = useState(false);
  const [completeEarlyOpen, setCompleteEarlyOpen] = useState(false);
  const [estimateOpen, setEstimateOpen] = useState(false);

  const [estimateInput, setEstimateInput] = useState('');
  const [estimatePending, setEstimatePending] = useState(false);

  useEffect(() => {
    if (!open || !maintenanceId) return undefined;

    setLoading(true);
    setLoadError('');
    setActionError('');
    setFinalCost('');
    setAdvanceTarget('');
    setCancelNote('');
    setCancelOpen(false);
    setSkipOpen(false);
    setCompleteEarlyOpen(false);
    setEstimateOpen(false);
    setEstimateInput('');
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
        setEstimateInput(row.estimated_cost != null ? String(row.estimated_cost) : '');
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
  // No intermediate stage left ahead means the only move is to finish — the job
  // is at the last working stage (Testing). There, completing IS the primary
  // action rather than a tucked-away one, so it isn't a misclick risk.
  const atFinalWorkingStage = !isTerminal && !nextStage;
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

  function advanceTo(target) {
    return runAction({ status: target }, setAdvancePending, 'Could not move this job. Please try again.');
  }

  // The primary button always advances one step to `nextStage`, independent of
  // whatever the skip picker happens to have selected — the two must not share
  // a target or picking a skip destination would silently retarget the main
  // button too.
  function handleAdvanceNext(event) {
    event.preventDefault();
    return advanceTo(nextStage);
  }

  function handleAdvanceSkip(event) {
    event.preventDefault();
    return advanceTo(advanceTarget || nextStage);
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

  // Overwrites the forecast in place — not a stage move, so the modal stays
  // open afterwards and no event is written (see maintenance.service.js). The
  // log is re-fetched so the "Estimated cost" detail and the completion box's
  // prefill (which mirrors the estimate) both pick up the new value.
  async function handleReviseEstimate(event) {
    event.preventDefault();
    setActionError('');
    setEstimatePending(true);
    try {
      const updated = await updateMaintenanceEstimate(maintenanceId, {
        estimated_cost: estimateInput === '' ? null : Number(estimateInput),
      });
      setLog(updated);
      if (updated.estimated_cost !== null && updated.estimated_cost !== undefined) {
        setFinalCost(String(updated.estimated_cost));
      } else {
        setFinalCost('');
      }
      setEstimateOpen(false);
      onUpdated?.();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not update the estimate. Please try again.');
    } finally {
      setEstimatePending(false);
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
                <span className="inline-flex items-center gap-2">
                  {log.estimated_cost !== null && log.estimated_cost !== undefined ? (
                    formatMoney(log.estimated_cost)
                  ) : (
                    <span className="text-gray-400">Awaiting quote</span>
                  )}
                  {/* Revising the quote is an occasional action, so it's a
                      quiet inline link here rather than an always-open card
                      that made the modal longer than the work it describes. */}
                  {!isTerminal && !estimateOpen && (
                    <button
                      type="button"
                      onClick={() => setEstimateOpen(true)}
                      className="cursor-pointer text-xs font-medium text-accent-600 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500"
                    >
                      Revise
                    </button>
                  )}
                </span>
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

            {/* Opened by the "Revise" link on the Estimated cost row above.
                Not a stage move, so it stays open on success (the log is
                re-fetched) — see handleReviseEstimate. */}
            {!isTerminal && estimateOpen && (
              <form
                onSubmit={handleReviseEstimate}
                className="flex flex-col gap-3 rounded-md bg-gray-50 p-3 ring-1 ring-inset ring-gray-200"
              >
                <Field label="Revise the estimate">
                  <MoneyInput
                    value={estimateInput}
                    onChange={(e) => setEstimateInput(e.target.value)}
                    placeholder="What the job is expected to cost"
                    disabled={estimatePending}
                  />
                </Field>
                <p className="text-xs text-gray-500">
                  Update the quote once the diagnosis firms it up. Leave blank if it isn't quoted yet.
                </p>
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="ghost" onClick={() => setEstimateOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" variant="secondary" loading={estimatePending}>
                    Save estimate
                  </Button>
                </div>
              </form>
            )}

            {actionError && (
              <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
                {actionError}
              </div>
            )}

            {!isTerminal && (
              <div className="flex flex-col gap-4 border-t border-gray-100 pt-4">
                {atFinalWorkingStage ? (
                  // Last working stage (Testing): finishing is the only move
                  // left, so the completion form IS the primary action here —
                  // this is the one place a big "Mark completed" belongs.
                  <form onSubmit={handleComplete} className="flex flex-col gap-3 rounded-md bg-gray-50 p-3 ring-1 ring-inset ring-gray-200">
                    <div>
                      <h3 className="text-sm font-semibold text-gray-900">Finish this job</h3>
                      <p className="mt-0.5 text-xs text-gray-500">
                        Record what the work cost to close it out and return {log.serial_number} to the rentable pool.
                      </p>
                    </div>
                    {/* Required: a finished job has a bill, and completing
                        without one would drop the repair out of the
                        maintenance-cost report entirely. Pre-filled with the
                        quote (see the fetch effect) so the common case is one
                        click. */}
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
                ) : (
                  // Mid-pipeline: the one obvious action is to advance a single
                  // step. The primary button names that step; skipping ahead is
                  // secondary, so there's no picker forcing a choice every time.
                  <div className="flex flex-col gap-3 rounded-md bg-gray-50 p-3 ring-1 ring-inset ring-gray-200">
                    <div>
                      <h3 className="text-sm font-semibold text-gray-900">Move this job on</h3>
                      <p className="mt-0.5 text-xs text-gray-500">{stageCaption(nextStage)}</p>
                    </div>
                    <form onSubmit={handleAdvanceNext}>
                      <Button type="submit" variant="primary" loading={advancePending} className="w-full">
                        Move to {nextStage}
                      </Button>
                    </form>

                    {/* Only worth offering when there's actually a later stage
                        to skip TO — a Cleaning job with no diagnose/parts phase,
                        say. Kept out of the way so the one-step path stays the
                        obvious default. */}
                    {intermediateStages.length > 1 &&
                      (skipOpen ? (
                        <form onSubmit={handleAdvanceSkip} className="flex flex-col gap-3 border-t border-gray-200 pt-3">
                          <Field label="Skip ahead to">
                            <Select
                              options={intermediateStages}
                              value={advanceTarget || nextStage}
                              onChange={(e) => setAdvanceTarget(e.target.value)}
                              disabled={advancePending}
                            />
                          </Field>
                          <p className="text-xs text-gray-500">{stageCaption(advanceTarget || nextStage)}</p>
                          <div className="flex justify-end gap-2">
                            <Button
                              type="button"
                              variant="ghost"
                              onClick={() => {
                                setSkipOpen(false);
                                setAdvanceTarget('');
                              }}
                            >
                              Cancel
                            </Button>
                            <Button type="submit" variant="secondary" loading={advancePending}>
                              Move to {advanceTarget || nextStage}
                            </Button>
                          </div>
                        </form>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setSkipOpen(true)}
                          className="cursor-pointer self-start text-xs font-medium text-gray-500 underline-offset-2 hover:text-gray-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500"
                        >
                          Skip to a later stage
                        </button>
                      ))}
                  </div>
                )}

                {/* Complete before the last stage — available (a quick Cleaning
                    job shouldn't have to be walked through every phase) but
                    deliberately quiet, so the big primary button can't be the
                    thing that accidentally ends a repair mid-flight. */}
                {!atFinalWorkingStage &&
                  canComplete &&
                  (completeEarlyOpen ? (
                    <form onSubmit={handleComplete} className="flex flex-col gap-3 rounded-md bg-gray-50 p-3 ring-1 ring-inset ring-gray-200">
                      <p className="text-sm text-gray-700">
                        Completing now closes the job and skips the remaining stages. Record what the work cost.
                      </p>
                      <Field label="Actual cost" required>
                        <MoneyInput
                          value={finalCost}
                          onChange={(e) => setFinalCost(e.target.value)}
                          placeholder="What the work cost"
                          disabled={completePending}
                          required
                        />
                      </Field>
                      <div className="flex justify-end gap-2">
                        <Button type="button" variant="ghost" onClick={() => setCompleteEarlyOpen(false)}>
                          Keep it open
                        </Button>
                        <Button type="submit" variant="secondary" loading={completePending} disabled={finalCost === ''}>
                          Mark completed
                        </Button>
                      </div>
                    </form>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setCompleteEarlyOpen(true)}
                      className="cursor-pointer self-start text-xs font-medium text-gray-500 underline-offset-2 hover:text-gray-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500"
                    >
                      Complete this job now
                    </button>
                  ))}

                {canCancel && (
                  // Separated below its own divider and text-level at rest:
                  // cancelling is destructive and irreversible, so it takes a
                  // deliberate second step that also collects the reason the
                  // server requires. Available at any open stage.
                  <div className="flex flex-col gap-3 border-t border-gray-100 pt-4">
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
