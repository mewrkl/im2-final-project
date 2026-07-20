import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { createDamage, getDamage, voidDamage } from '../api/damage.js';
import { ApiError } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { formatMoney, formatDate } from '../lib/format.js';
import { DAMAGE_TIERS } from '../content/terms.jsx';
import Button from './Button.jsx';
import StatusBadge from './StatusBadge.jsx';
import Spinner from './Spinner.jsx';
import Field from './form/Field.jsx';
import Select from './form/Select.jsx';
import TextArea from './form/TextArea.jsx';
import MoneyInput from './form/MoneyInput.jsx';
import FormActions from './form/FormActions.jsx';

function Detail({ label, children }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-gray-400">{label}</dt>
      <dd className="mt-0.5 text-sm text-gray-900">{children}</dd>
    </div>
  );
}

const EMPTY_FORM = {
  severity: '',
  description: '',
  // Manual charge — only ever used on an unpriced unit (replacement_cost = 0),
  // where nothing can be computed. On a priced unit the charge is computed
  // from replacement_cost (ADR-0019) and never carried in this field.
  charge_to_customer: '',
  // Admin-only escape hatch from the computed charge on a priced unit.
  overrideEnabled: false,
  charge_override: '',
  spawnMaintenance: false,
  // Defaults to Corrective — damage usually does mean a repair — but a
  // knocked-over unit often just needs a clean or a recalibration, and the
  // spawned log used to claim "Corrective" regardless.
  maintenance_type: 'Corrective',
};

// Rounds to 2dp the same way the server does (server/src/shared/damageTiers.js)
// so the live preview matches what create() will actually store.
function roundMoney(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Record-damage form, or a read-only assessment detail — the mode depends
 * on whether `assessmentId` is supplied. `line` (rental_item_id, serial
 * number, unit, return_condition) is the eligible line this form was
 * opened from; only needed to build the create form and its header.
 *
 * Inner body only — no modal chrome, so it can render inside DamageModal's
 * `<Modal>` wrapper AND inline on the guided settle page
 * (client/src/pages/RentalSettle.jsx). `onCancel` is deliberately generic
 * (not `onClose`): the modal wrapper maps it to closing the dialog, the
 * settle page maps it to "Skip for now".
 */
export default function DamageBody({ open, onCancel, onCreated, onVoided, line, assessmentId, cancelLabel }) {
  const viewMode = assessmentId != null;
  // A Lost line's severity must be Total Loss — the server 422s otherwise
  // (damage.service.js) — so the field is forced rather than offering a
  // choice that can only fail.
  const isLostLine = line?.return_condition === 'Lost';

  const { user } = useAuth();
  const isAdmin = user?.role === 'Administrator';

  // replacement_cost travels on `line` already — RentalDetail/RentalSettle both
  // build it from rentals.js's listItems, which already selects it, so there is
  // no second fetch here. 0 (or missing) means "never priced" — nothing to
  // compute a percentage of (damage.service.js's create()).
  const replacementCost = Number(line?.replacement_cost) || 0;
  const isPriced = replacementCost > 0;

  const [detail, setDetail] = useState(null);
  // Withdrawing is admin-only and irreversible in its own right (there is no
  // un-void), so it sits behind a confirm pane with a required reason —
  // the same shape the penalty waiver uses.
  const [voidConfirming, setVoidConfirming] = useState(false);
  const [voidReason, setVoidReason] = useState('');
  const [voiding, setVoiding] = useState(false);
  const [voidError, setVoidError] = useState('');

  async function doVoid() {
    if (!voidReason.trim()) {
      setVoidError('Give a reason for withdrawing this assessment.');
      return;
    }
    setVoidError('');
    setVoiding(true);
    try {
      const row = await voidDamage(assessmentId, { void_reason: voidReason.trim() });
      // Show the withdrawn state in place rather than closing: the point is
      // that the record survives, so the user should see it survive.
      setDetail(row);
      setVoidConfirming(false);
      onVoided?.(row);
    } catch (err) {
      // The server owns the three refusals (settled deposit, total loss, open
      // spawned log). Surface its wording verbatim instead of guessing.
      setVoidError(err instanceof ApiError ? err.message : 'Could not withdraw this assessment. Please try again.');
    } finally {
      setVoiding(false);
    }
  }
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');

  const [form, setForm] = useState(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  const tierPercent = DAMAGE_TIERS.find((t) => t.severity === form.severity)?.percent ?? null;
  const computedCharge = isPriced && tierPercent != null ? roundMoney((replacementCost * tierPercent) / 100) : null;

  useEffect(() => {
    if (!open) return undefined;

    setFormError('');
    setForm(isLostLine ? { ...EMPTY_FORM, severity: 'Total Loss' } : EMPTY_FORM);
    setVoidConfirming(false);
    setVoidReason('');
    setVoidError('');

    if (!viewMode) return undefined;

    setLoading(true);
    setLoadError('');
    setDetail(null);

    let cancelled = false;
    getDamage(assessmentId)
      .then((row) => {
        if (!cancelled) setDetail(row);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err instanceof ApiError ? err.message : 'Could not load this assessment.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, viewMode, assessmentId, isLostLine, line]);

  function updateField(key, value) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function updateSeverity(value) {
    setForm((prev) => ({ ...prev, severity: value }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setFormError('');

    if (!form.severity || !form.description.trim()) {
      setFormError('Severity and description are required.');
      return;
    }
    if (!isPriced && form.charge_to_customer === '') {
      setFormError('This unit has no replacement cost on file — enter the charge to the customer manually.');
      return;
    }
    if (isPriced && isAdmin && form.overrideEnabled && form.charge_override === '') {
      setFormError('Enter an override amount, or turn off the override to use the computed charge.');
      return;
    }

    const body = {
      rental_item_id: line.rental_item_id,
      severity: form.severity,
      description: form.description.trim(),
    };
    // charge_to_customer/charge_override — see damage.service.js's create():
    // a priced unit computes the charge server-side and rejects a plain
    // charge_to_customer outright; only an admin's charge_override may
    // replace it. An unpriced unit has nothing to compute from, so
    // charge_to_customer is the only field that ever applies there.
    if (isPriced) {
      if (isAdmin && form.overrideEnabled && form.charge_override !== '') {
        body.charge_override = Number(form.charge_override);
      }
    } else if (form.charge_to_customer !== '') {
      body.charge_to_customer = Number(form.charge_to_customer);
    }
    if (form.spawnMaintenance) {
      body.spawnMaintenance = true;
      body.maintenance_type = form.maintenance_type;
    }

    setSubmitting(true);
    try {
      const row = await createDamage(body);
      onCreated?.(row);
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Could not record this damage assessment. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return viewMode ? (
    loading ? (
      <div className="flex justify-center py-10">
        <Spinner size="lg" />
      </div>
    ) : loadError ? (
      <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
        {loadError}
      </div>
    ) : (
      detail && (
        <div className="flex flex-col gap-5">
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Detail label="Unit">
              <span className="font-medium text-gray-900">{detail.serial_number}</span>{' '}
              <span className="text-gray-500">
                {detail.brand ? `${detail.brand} ` : ''}
                {detail.model}
              </span>
            </Detail>
            <Detail label="Severity">
              <StatusBadge value={detail.severity} />
            </Detail>
            {/* Repair cost is no longer collected when filing damage — the
                repair estimate is set later on the maintenance job. Older
                assessments that carried a figure still show it; new ones (0)
                don't clutter the record with a defunct field. */}
            {Number(detail.repair_cost) > 0 && (
              <Detail label="Repair cost">{formatMoney(detail.repair_cost)}</Detail>
            )}
            <Detail label="Charge to customer">{formatMoney(detail.charge_to_customer)}</Detail>
            <Detail label="Assessed by">{detail.assessed_by_name}</Detail>
            <Detail label="Assessed at">{formatDate(detail.assessed_at)}</Detail>
            <Detail label="Description">{detail.description}</Detail>
            {detail.status === 'Voided' && (
              <div className="sm:col-span-2 rounded-md bg-amber-50 px-3 py-2 ring-1 ring-inset ring-amber-600/20">
                <p className="text-xs font-medium uppercase tracking-wide text-amber-700">
                  Withdrawn — this charge no longer applies
                </p>
                <p className="mt-0.5 text-sm text-gray-900">{detail.void_reason}</p>
                <p className="mt-0.5 text-xs text-gray-500">
                  {detail.voided_by_name} · {formatDate(detail.voided_at)}
                </p>
              </div>
            )}
            {detail.maintenance_id && (
              <Detail label="Maintenance log">
                {/* ?log= opens THIS log. It used to be ?inventory=, which
                    filtered the list to the unit — so a link labelled with one
                    log's number landed on every log that unit ever had, and
                    the reader had to find it again by eye. */}
                <Link
                  to={`/maintenance?log=${detail.maintenance_id}`}
                  className="font-medium text-accent-600 hover:text-accent-700"
                >
                  View maintenance log #{detail.maintenance_id}
                </Link>{' '}
                <StatusBadge value={detail.maintenance_status} />
              </Detail>
            )}
          </dl>
          {voidError && (
            <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
              {voidError}
            </div>
          )}

          {voidConfirming ? (
            <div className="flex flex-col gap-4 border-t border-gray-100 pt-4">
              <h3 className="text-sm font-semibold text-gray-900">Withdraw this assessment</h3>
              <p className="text-sm text-gray-600">
                The {formatMoney(detail.charge_to_customer)} charge stops counting against the deposit. The record is
                kept and marked withdrawn — it is not deleted. The line can then be assessed again.
              </p>
              <Field label="Reason" required>
                <TextArea
                  maxLength={500}
                  placeholder="Why is this assessment being withdrawn? e.g. filed against the wrong line"
                  value={voidReason}
                  onChange={(e) => setVoidReason(e.target.value)}
                />
              </Field>
              <div className="flex justify-end gap-3">
                <Button variant="secondary" onClick={() => setVoidConfirming(false)} disabled={voiding}>
                  Back
                </Button>
                <Button variant="danger" loading={voiding} onClick={doVoid}>
                  Withdraw assessment
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex justify-between gap-3 border-t border-gray-100 pt-4">
              {/* Admin-only, and only while the row still stands. The server
                  refuses a settled deposit, a total loss, and an open spawned
                  log; those 409s surface above rather than being predicted
                  here, so the UI never disagrees with the real rules. */}
              {isAdmin && detail.status === 'Active' ? (
                <Button variant="secondary" onClick={() => setVoidConfirming(true)}>
                  Withdraw assessment
                </Button>
              ) : (
                <span />
              )}
              <Button variant="secondary" onClick={onCancel}>
                Close
              </Button>
            </div>
          )}
        </div>
      )
    )
  ) : (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
      {line && (
        <div className="rounded-md bg-gray-50 p-3 text-sm ring-1 ring-inset ring-gray-200">
          <p className="font-medium text-gray-900">{line.serial_number}</p>
          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-gray-500">
            {line.brand ? `${line.brand} ` : ''}
            {line.model} · returned <StatusBadge value={line.return_condition} />
          </p>
        </div>
      )}

      {formError && (
        <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
          {formError}
        </div>
      )}

      {isLostLine ? (
        <Field label="Severity">
          <div className="flex items-center gap-2 rounded-md border border-gray-200 bg-gray-50 px-3 py-2">
            <StatusBadge value="Total Loss" />
            <span className="text-xs text-gray-500">
              Fixed — a Lost unit is always assessed as a Total Loss.
            </span>
          </div>
        </Field>
      ) : (
        <Field label="Severity" required>
          <Select
            enumKey="damageSeverity"
            placeholder="Select a severity"
            value={form.severity}
            onChange={(e) => updateSeverity(e.target.value)}
            disabled={submitting}
            required
          />
        </Field>
      )}

      <Field label="Description" required>
        <TextArea
          value={form.description}
          onChange={(e) => updateField('description', e.target.value)}
          placeholder="What happened to the unit"
          disabled={submitting}
          required
        />
      </Field>

      {isPriced ? (
        <div className="flex flex-col gap-2">
          <Field label="Charge to customer">
            <div className="rounded-md border border-gray-300 bg-gray-50 px-3 py-2 text-sm font-medium text-gray-900">
              {form.severity ? formatMoney(computedCharge) : '—'}
            </div>
          </Field>
          <p className="text-xs text-gray-500">
            {form.severity
              ? `${form.severity} — ${tierPercent}% of ${formatMoney(replacementCost)} replacement cost`
              : 'Select a severity to compute the charge.'}
          </p>
          {isAdmin && (
            <div className="flex flex-col gap-2 rounded-md border border-gray-200 p-3">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-gray-700">
                <input
                  type="checkbox"
                  checked={form.overrideEnabled}
                  onChange={(e) => updateField('overrideEnabled', e.target.checked)}
                  disabled={submitting}
                  className="h-4 w-4 rounded border-gray-300 text-accent-600 focus-visible:outline-2 focus-visible:outline-accent-500"
                />
                Override computed charge (admin)
              </label>
              {form.overrideEnabled && (
                <Field label="Override amount">
                  <MoneyInput
                    value={form.charge_override}
                    onChange={(e) => updateField('charge_override', e.target.value)}
                    placeholder="0.00"
                    disabled={submitting}
                  />
                </Field>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <Field label="Charge to customer" required>
            <MoneyInput
              value={form.charge_to_customer}
              onChange={(e) => updateField('charge_to_customer', e.target.value)}
              placeholder="0.00"
              disabled={submitting}
            />
          </Field>
          <p className="text-xs text-gray-500">
            This unit has no replacement cost on file, so the charge can&apos;t be computed automatically —
            enter it manually.
          </p>
        </div>
      )}

      {isLostLine ? (
        <p className="rounded-md bg-gray-50 px-3 py-2 text-xs text-gray-500 ring-1 ring-inset ring-gray-200">
          This unit was Lost and is already Retired — it cannot be sent to maintenance.
        </p>
      ) : form.severity === 'Total Loss' ? (
        <p className="rounded-md bg-gray-50 px-3 py-2 text-xs text-gray-500 ring-1 ring-inset ring-gray-200">
          A Total Loss unit is written off, not repaired — it will be retired instead of sent to maintenance.
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          <label className="flex cursor-pointer items-center gap-2 text-sm text-gray-700">
            <input
              type="checkbox"
              checked={form.spawnMaintenance}
              onChange={(e) => updateField('spawnMaintenance', e.target.checked)}
              disabled={submitting}
              className="h-4 w-4 rounded border-gray-300 text-accent-600 focus-visible:outline-2 focus-visible:outline-accent-500"
            />
            Schedule this unit for maintenance
          </label>

          {/* Only once the box is ticked — an inert dropdown for a job nobody
              has decided to book is noise on an already-long form. The note
              names what the checkbox actually does: it books a Scheduled job,
              it does not start the repair — so the user isn't surprised later
              to find the log sitting at Scheduled rather than in progress. */}
          {form.spawnMaintenance && (
            <>
              <p className="rounded-md bg-gray-50 px-3 py-2 text-xs text-gray-500 ring-1 ring-inset ring-gray-200">
                The unit is booked in as <span className="font-medium text-gray-700">Scheduled</span> — a technician
                starts the actual repair later from the Maintenance page. This doesn&apos;t begin the work now.
              </p>
              <Field label="Maintenance type">
                <Select
                  enumKey="maintenanceType"
                  value={form.maintenance_type}
                  onChange={(e) => updateField('maintenance_type', e.target.value)}
                  disabled={submitting}
                />
              </Field>
            </>
          )}
        </div>
      )}

      <FormActions onCancel={onCancel} pending={submitting} submitLabel="Record damage" cancelLabel={cancelLabel} />
    </form>
  );
}
