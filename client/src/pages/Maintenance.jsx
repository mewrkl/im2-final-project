import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { listMaintenance } from '../api/maintenance.js';
import { ApiError } from '../api/client.js';
import { formatMoney, formatDate } from '../lib/format.js';
import Table from '../components/Table.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import Spinner from '../components/Spinner.jsx';
import Button from '../components/Button.jsx';
import Field from '../components/form/Field.jsx';
import Select from '../components/form/Select.jsx';
import MaintenanceLogModal from '../components/MaintenanceLogModal.jsx';
import MaintenanceDetailModal from '../components/MaintenanceDetailModal.jsx';
import { useEnums } from '../context/EnumsContext.jsx';
import { useToast } from '../context/ToastContext.jsx';

export default function Maintenance() {
  const enums = useEnums();
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  // ?inventory= is a deep-link hook (a future damage-log feature arrives at
  // this page pre-filtered to one unit) — read once from the URL, cleared
  // via its own chip rather than folded into the status Select.
  const inventoryFilter = searchParams.get('inventory') || '';

  // Status filter options = every maintenanceStatus enum value (ADR-0004)
  // plus one UI-only 'all' sentinel at the front — 'All' is this queue's
  // default, unlike Deposits/Penalties, since Maintenance isn't a
  // resolve-then-drop-off-the-list queue.
  const statusOptions = [{ value: '', label: 'All' }, ...(enums?.maintenanceStatus ?? [])];
  const [statusFilter, setStatusFilter] = useState('');
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);

  const load = useCallback(async (status, inventory) => {
    setLoading(true);
    setLoadError('');
    try {
      const rows = await listMaintenance({ status: status || undefined, inventory: inventory || undefined });
      setLogs(rows);
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'Could not load maintenance logs. Please try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(statusFilter, inventoryFilter);
  }, [load, statusFilter, inventoryFilter]);

  function clearInventoryFilter() {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('inventory');
      return next;
    });
  }

  function closeDetail(updated) {
    setSelectedId(null);
    if (updated) {
      showToast('Log updated');
      load(statusFilter, inventoryFilter);
    }
  }

  function closeCreate(created) {
    setCreateOpen(false);
    if (created) {
      showToast('Maintenance log created');
      load(statusFilter, inventoryFilter);
    }
  }

  const columns = [
    { key: 'maintenance_id', header: 'Log', render: (row) => <span className="font-medium text-gray-900">#{row.maintenance_id}</span> },
    {
      key: 'unit',
      header: 'Unit',
      render: (row) => (
        <div>
          <div className="font-medium text-gray-900">{row.serial_number}</div>
          <div className="text-xs text-gray-500">{row.brand ? `${row.brand} ` : ''}{row.model}</div>
        </div>
      ),
    },
    { key: 'maintenance_type', header: 'Type' },
    { key: 'status', header: 'Status', render: (row) => <StatusBadge value={row.status} /> },
    { key: 'cost', header: 'Cost', align: 'right', render: (row) => formatMoney(row.cost) },
    {
      key: 'performed_by',
      header: 'Performed by',
      render: (row) => row.performed_by || <span className="text-gray-400">—</span>,
    },
    {
      key: 'started_at',
      header: 'Started',
      render: (row) => (row.started_at ? formatDate(row.started_at) : <span className="text-gray-400">—</span>),
    },
    {
      key: 'completed_at',
      header: 'Completed',
      render: (row) => (row.completed_at ? formatDate(row.completed_at) : <span className="text-gray-400">—</span>),
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold text-gray-900">Maintenance</h1>
          <p className="mt-0.5 text-sm text-gray-500">Service history and open work orders for every unit.</p>
        </div>
        <Button variant="primary" onClick={() => setCreateOpen(true)}>
          New Log
        </Button>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="w-full sm:w-56">
          <Field label="Status">
            <Select options={statusOptions} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} />
          </Field>
        </div>
        {inventoryFilter && (
          <div className="flex items-center gap-2 rounded-md bg-accent-50 px-3 py-2 text-sm text-accent-700 ring-1 ring-inset ring-accent-600/20">
            <span>Filtered to unit #{inventoryFilter}</span>
            <button type="button" onClick={clearInventoryFilter} className="font-medium underline hover:no-underline">
              Clear
            </button>
          </div>
        )}
      </div>

      {loadError && (
        <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
          {loadError}
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-16">
          <Spinner size="lg" />
        </div>
      ) : (
        <Table
          columns={columns}
          rows={logs}
          rowKey="maintenance_id"
          onRowClick={(row) => setSelectedId(row.maintenance_id)}
          emptyMessage="No maintenance logs match the current filters."
        />
      )}

      <MaintenanceLogModal open={createOpen} onClose={() => closeCreate(false)} onCreated={() => closeCreate(true)} />

      <MaintenanceDetailModal
        maintenanceId={selectedId}
        open={selectedId !== null}
        onClose={() => closeDetail(false)}
        onUpdated={() => closeDetail(true)}
      />
    </div>
  );
}
