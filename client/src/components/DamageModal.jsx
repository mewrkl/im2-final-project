import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { createDamage, getDamage } from '../api/damage.js';
import { ApiError } from '../api/client.js';
import { formatMoney, formatDate } from '../lib/format.js';
import Modal from './Modal.jsx';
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
  repair_cost: '',
  charge_to_customer: '',
  spawnMaintenance: false,
};

/**
 * Record-damage form, or a read-only assessment detail — the mode depends
 * on whether `assessmentId` is supplied. `line` (rental_item_id, serial
 * number, unit, return_condition) is the eligible line this modal was
 * opened from; only needed to build the create form and its header.
 */
export default function DamageModal({ open, onClose, onCreated, line, assessmentId }) {
  const viewMode = assessmentId != null;

  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');

  const [form, setForm] = useState(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    if (!open) return undefined;

    setFormError('');
    setForm(EMPTY_FORM);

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
  }, [open, viewMode, assessmentId]);

  function updateField(key, value) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setFormError('');

    if (!form.severity || !form.description.trim()) {
      setFormError('Severity and description are required.');
      return;
    }

    const body = {
      rental_item_id: line.rental_item_id,
      severity: form.severity,
      description: form.description.trim(),
    };
    if (form.repair_cost !== '') body.repair_cost = Number(form.repair_cost);
    if (form.charge_to_customer !== '') body.charge_to_customer = Number(form.charge_to_customer);
    if (form.spawnMaintenance) body.spawnMaintenance = true;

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

  const title = viewMode ? `Damage assessment${detail ? ` #${detail.assessment_id}` : ''}` : 'Record damage';

  return (
    <Modal open={open} onClose={onClose} title={title}>
      {viewMode ? (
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
                <Detail label="Repair cost">{formatMoney(detail.repair_cost)}</Detail>
                <Detail label="Charge to customer">{formatMoney(detail.charge_to_customer)}</Detail>
                <Detail label="Assessed by">{detail.assessed_by_name}</Detail>
                <Detail label="Assessed at">{formatDate(detail.assessed_at)}</Detail>
                <Detail label="Description">{detail.description}</Detail>
                {detail.maintenance_id && (
                  <Detail label="Maintenance log">
                    <Link
                      to={`/maintenance?inventory=${detail.inventory_id}`}
                      className="font-medium text-accent-600 hover:text-accent-700"
                    >
                      View maintenance log #{detail.maintenance_id}
                    </Link>{' '}
                    <StatusBadge value={detail.maintenance_status} />
                  </Detail>
                )}
              </dl>
              <div className="flex justify-end border-t border-gray-100 pt-4">
                <Button variant="secondary" onClick={onClose}>
                  Close
                </Button>
              </div>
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

          <Field label="Severity" required>
            <Select
              enumKey="damageSeverity"
              placeholder="Select a severity"
              value={form.severity}
              onChange={(e) => updateField('severity', e.target.value)}
              disabled={submitting}
              required
            />
          </Field>

          <Field label="Description" required>
            <TextArea
              value={form.description}
              onChange={(e) => updateField('description', e.target.value)}
              placeholder="What happened to the unit"
              disabled={submitting}
              required
            />
          </Field>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Repair cost">
              <MoneyInput
                value={form.repair_cost}
                onChange={(e) => updateField('repair_cost', e.target.value)}
                placeholder="0.00"
                disabled={submitting}
              />
            </Field>
            <Field label="Charge to customer">
              <MoneyInput
                value={form.charge_to_customer}
                onChange={(e) => updateField('charge_to_customer', e.target.value)}
                placeholder="0.00"
                disabled={submitting}
              />
            </Field>
          </div>

          {line?.return_condition === 'Lost' ? (
            <p className="rounded-md bg-gray-50 px-3 py-2 text-xs text-gray-500 ring-1 ring-inset ring-gray-200">
              This unit was Lost and is already Retired — it cannot be sent to maintenance.
            </p>
          ) : (
            <label className="flex cursor-pointer items-center gap-2 text-sm text-gray-700">
              <input
                type="checkbox"
                checked={form.spawnMaintenance}
                onChange={(e) => updateField('spawnMaintenance', e.target.checked)}
                disabled={submitting}
                className="h-4 w-4 rounded border-gray-300 text-accent-600 focus-visible:outline-2 focus-visible:outline-accent-500"
              />
              Send unit to maintenance
            </label>
          )}

          <FormActions onCancel={onClose} pending={submitting} submitLabel="Record damage" />
        </form>
      )}
    </Modal>
  );
}
