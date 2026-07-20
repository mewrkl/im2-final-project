import { useEffect, useState } from 'react';
import { listInventory } from '../api/inventory.js';
import { createMaintenance } from '../api/maintenance.js';
import { ApiError } from '../api/client.js';
import Modal from './Modal.jsx';
import Spinner from './Spinner.jsx';
import Field from './form/Field.jsx';
import Combobox from './form/Combobox.jsx';
import RadioCardGroup from './form/RadioCardGroup.jsx';
import TextInput from './form/TextInput.jsx';
import TextArea from './form/TextArea.jsx';
import MoneyInput from './form/MoneyInput.jsx';
import FormActions from './form/FormActions.jsx';
import { useEnums } from '../context/EnumsContext.jsx';
import { typeCaption } from '../lib/maintenanceTypes.js';
import { CREATE_STATUS_CAPTIONS } from '../lib/maintenanceStages.js';

// A unit already `Under Maintenance` is still a legal POST target: a unit can
// legitimately need a second job booked against it while the first is open
// (the availability revert is refcounted against every open log, so the unit
// stays held until the last one closes). `Rented Out` and `Retired` units are
// excluded entirely rather than shown-then-rejected.
const ELIGIBLE_AVAILABILITY = ['Available', 'Under Maintenance'];

const EMPTY_FORM = {
  inventory_id: '',
  maintenance_type: '',
  status: 'Scheduled',
  description: '',
  estimated_cost: '',
  performed_by: '',
};

export default function MaintenanceLogModal({ open, onClose, onCreated }) {
  const enums = useEnums();
  // The server's own create-time whitelist, shared over /api/enums rather
  // than reconstructed here. This used to be maintenanceStatus minus
  // 'Completed', which was right for a three-value enum and became wrong the
  // moment the pipeline grew: it would offer Diagnosing, Awaiting Parts,
  // Testing and Cancelled, every one of which the server rejects.
  const createStatuses = enums?.maintenanceCreateStatuses ?? [];

  const [units, setUnits] = useState([]);
  const [unitsLoading, setUnitsLoading] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    if (!open) return undefined;

    setForm(EMPTY_FORM);
    setFormError('');
    setUnitsLoading(true);

    let cancelled = false;
    // Unit picker, not a paginated table — pageSize maxed out (100, the
    // server's clamp ceiling) so every eligible unit is offered.
    listInventory({ pageSize: 100 })
      .then(({ rows }) => {
        if (cancelled) return;
        setUnits(rows.filter((row) => ELIGIBLE_AVAILABILITY.includes(row.availability)));
      })
      .catch(() => {
        if (!cancelled) setUnits([]);
      })
      .finally(() => {
        if (!cancelled) setUnitsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open]);

  function updateField(key, value) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  const unitOptions = units.map((unit) => ({
    value: String(unit.inventory_id),
    label: `${unit.serial_number} — ${unit.brand ? `${unit.brand} ` : ''}${unit.model} (${unit.availability})`,
  }));

  // Enum LISTS stay server-owned (ADR-0004); the client only glosses each value
  // with a plain-language description from the caption maps. A value with no
  // caption renders as a bare label.
  const typeOptions = (enums?.maintenanceType ?? []).map((type) => ({
    value: type,
    label: type,
    description: typeCaption(type),
  }));
  const statusOptions = createStatuses.map((status) => ({
    value: status,
    label: status,
    description: CREATE_STATUS_CAPTIONS[status] ?? '',
  }));

  async function handleSubmit(event) {
    event.preventDefault();
    setFormError('');

    if (!form.inventory_id || !form.maintenance_type) {
      setFormError('Unit and type are required.');
      return;
    }

    const body = {
      inventory_id: Number(form.inventory_id),
      maintenance_type: form.maintenance_type,
      status: form.status,
    };
    if (form.description.trim()) body.description = form.description.trim();
    // Omitted rather than sent as 0 when blank — the server stores NULL, which
    // reads as "not yet quoted" instead of claiming the job is free.
    if (form.estimated_cost !== '') body.estimated_cost = Number(form.estimated_cost);
    if (form.performed_by.trim()) body.performed_by = form.performed_by.trim();

    setSubmitting(true);
    try {
      await createMaintenance(body);
      onCreated?.();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Could not create the maintenance log. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="New Maintenance Log">
      {unitsLoading ? (
        <div className="flex justify-center py-10">
          <Spinner size="lg" />
        </div>
      ) : (
        <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
          {formError && (
            <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
              {formError}
            </div>
          )}

          <Field label="Unit" required>
            <Combobox
              options={unitOptions}
              placeholder={unitOptions.length === 0 ? 'No eligible units' : 'Search serial, brand, model…'}
              noMatchLabel="No units match"
              value={form.inventory_id}
              onChange={(next) => updateField('inventory_id', next)}
              disabled={submitting || unitOptions.length === 0}
            />
          </Field>

          <Field label="Type" required>
            <RadioCardGroup
              options={typeOptions}
              columns={2}
              value={form.maintenance_type}
              onChange={(next) => updateField('maintenance_type', next)}
              disabled={submitting}
            />
          </Field>

          <Field label="Initial status">
            <RadioCardGroup
              options={statusOptions}
              value={form.status}
              onChange={(next) => updateField('status', next)}
              disabled={submitting}
            />
          </Field>

          <Field label="Description">
            <TextArea
              value={form.description}
              onChange={(e) => updateField('description', e.target.value)}
              placeholder="Optional"
              disabled={submitting}
            />
          </Field>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {/* Optional, and normally left blank: a job is usually booked in
                before anyone has priced it. What the work actually cost is
                recorded when the log completes, not guessed at here. */}
            <Field label="Estimated cost">
              <MoneyInput
                value={form.estimated_cost}
                onChange={(e) => updateField('estimated_cost', e.target.value)}
                placeholder="Blank if not yet quoted"
                disabled={submitting}
              />
            </Field>
            <Field label="Performed by">
              <TextInput
                value={form.performed_by}
                onChange={(e) => updateField('performed_by', e.target.value)}
                placeholder="Optional"
                disabled={submitting}
              />
            </Field>
          </div>

          <FormActions onCancel={onClose} pending={submitting} submitLabel="Create log" />
        </form>
      )}
    </Modal>
  );
}
