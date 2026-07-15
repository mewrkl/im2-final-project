import { useCallback, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { listMaintenance } from '../api/maintenance.js';
import { usePaginatedList } from '../hooks/usePaginatedList.js';
import { useSectionList } from '../hooks/useSectionList.js';
import { formatDate } from '../lib/format.js';
import Table from '../components/Table.jsx';
import TableSection from '../components/TableSection.jsx';
import Pagination from '../components/Pagination.jsx';
import FilterPills from '../components/FilterPills.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import Button from '../components/Button.jsx';
import MaintenanceLogModal from '../components/MaintenanceLogModal.jsx';
import MaintenanceDetailModal from '../components/MaintenanceDetailModal.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { PlusIcon } from '../components/icons.jsx';
import MoneyCell from '../components/MoneyCell.jsx';
import { COL } from '../lib/tableWidths.js';

// Scheduled and In Progress are the open work queue (both shown in full);
// Completed is the unbounded terminal history, so it gets a capped preview
// with "View all ->" drilling into a single paginated table.
const FILTERS = [
  { value: '', label: 'All' },
  { value: 'Scheduled', label: 'Scheduled' },
  { value: 'In Progress', label: 'In Progress' },
  { value: 'Completed', label: 'Completed' },
];

const COLUMNS = [
  { key: 'maintenance_id', header: 'Log', width: COL.id, render: (row) => <span className="font-medium text-gray-900">#{row.maintenance_id}</span> },
  {
    key: 'unit',
    header: 'Unit',
    // Two-line stacked cell — stays width-less and untruncated; a truncate
    // wrapper would clip the second (brand/model) line.
    render: (row) => (
      <div>
        <div className="font-medium text-gray-900">{row.serial_number}</div>
        <div className="text-xs text-gray-500">{row.brand ? `${row.brand} ` : ''}{row.model}</div>
      </div>
    ),
  },
  { key: 'maintenance_type', header: 'Type' },
  { key: 'status', header: 'Status', width: COL.status, render: (row) => <StatusBadge value={row.status} /> },
  { key: 'cost', header: 'Cost', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.cost} /> },
  {
    key: 'performed_by',
    header: 'Performed by',
    render: (row) => row.performed_by || <span className="text-gray-400">—</span>,
  },
  {
    key: 'started_at',
    header: 'Started',
    width: COL.date,
    render: (row) => (row.started_at ? formatDate(row.started_at) : <span className="text-gray-400">—</span>),
  },
  {
    key: 'completed_at',
    header: 'Completed',
    width: COL.date,
    render: (row) => (row.completed_at ? formatDate(row.completed_at) : <span className="text-gray-400">—</span>),
  },
];

export default function Maintenance() {
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  // ?inventory= is a deep-link hook (a future damage-log feature arrives at
  // this page pre-filtered to one unit) — read once from the URL, cleared
  // via its own chip rather than folded into the status filter.
  const inventoryFilter = searchParams.get('inventory') || '';

  // Deep-link contract shared with Rentals/Deposits/Penalties: ?status=
  // pre-selects the filter pill on load, coexisting with ?inventory= above
  // — each is written/cleared independently via a functional setSearchParams
  // update, so neither clobbers the other.
  const [filter, setFilterState] = useState(searchParams.get('status') || '');
  const [selectedId, setSelectedId] = useState(null);

  function setFilter(value) {
    setFilterState(value);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set('status', value);
      else next.delete('status');
      return next;
    });
  }
  const [createOpen, setCreateOpen] = useState(false);
  // Bumped on create/update, so the grouped "All" sections (each fetched
  // once via a fixed dep array) refetch — mirrors `reload()` for the
  // single-status paginated view.
  const [refreshKey, setRefreshKey] = useState(0);

  const goToLog = (row) => setSelectedId(row.maintenance_id);

  // ---- "All" grouped sections ----------------------------------------------
  const scheduledSection = useSectionList(
    () => listMaintenance({ status: 'Scheduled', inventory: inventoryFilter || undefined, page: 1, pageSize: 100 }),
    [inventoryFilter, refreshKey],
    { pageSize: 100 }
  );
  const inProgressSection = useSectionList(
    () => listMaintenance({ status: 'In Progress', inventory: inventoryFilter || undefined, page: 1, pageSize: 100 }),
    [inventoryFilter, refreshKey],
    { pageSize: 100 }
  );
  const completedPreview = useSectionList(
    () => listMaintenance({ status: 'Completed', inventory: inventoryFilter || undefined, page: 1, pageSize: 5 }),
    [inventoryFilter, refreshKey],
    { pageSize: 5 }
  );

  // ---- single-status full paginated view -----------------------------------
  const fetchLogs = useCallback(
    ({ page, pageSize }) =>
      listMaintenance({ status: filter || undefined, inventory: inventoryFilter || undefined, page, pageSize }),
    [filter, inventoryFilter]
  );
  const {
    rows: logs,
    total,
    page,
    pageSize,
    loading,
    error: loadError,
    setPage,
    setPageSize,
    reload,
  } = usePaginatedList(fetchLogs, { status: filter, inventory: inventoryFilter }, { pageSize: 20, persist: true });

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
      reload();
      setRefreshKey((k) => k + 1);
    }
  }

  function closeCreate(created) {
    setCreateOpen(false);
    if (created) {
      showToast('Maintenance log created');
      reload();
      setRefreshKey((k) => k + 1);
    }
  }

  const showAll = filter === '';

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold text-gray-900">Maintenance</h1>
          <p className="mt-0.5 text-sm text-gray-500">Service history and open work orders for every unit.</p>
        </div>
        <Button variant="primary" icon={<PlusIcon />} onClick={() => setCreateOpen(true)}>
          New Log
        </Button>
      </div>

      <div className="flex flex-col gap-3">
        <FilterPills options={FILTERS} value={filter} onChange={setFilter} />
        {inventoryFilter && (
          <div className="flex w-fit items-center gap-2 rounded-md bg-accent-50 px-3 py-2 text-sm text-accent-700 ring-1 ring-inset ring-accent-600/20">
            <span>Filtered to unit #{inventoryFilter}</span>
            <button type="button" onClick={clearInventoryFilter} className="font-medium underline hover:no-underline">
              Clear
            </button>
          </div>
        )}
      </div>

      {showAll ? (
        <div className="flex flex-col gap-6">
          <TableSection
            title="Scheduled"
            count={scheduledSection.total}
            onViewAll={scheduledSection.total > scheduledSection.rows.length ? () => setFilter('Scheduled') : undefined}
            loading={scheduledSection.loading}
            error={scheduledSection.error}
            columns={COLUMNS}
            rows={scheduledSection.rows}
            rowKey="maintenance_id"
            onRowClick={goToLog}
            emptyMessage="No scheduled maintenance."
          />

          <TableSection
            title="In Progress"
            count={inProgressSection.total}
            onViewAll={inProgressSection.total > inProgressSection.rows.length ? () => setFilter('In Progress') : undefined}
            loading={inProgressSection.loading}
            error={inProgressSection.error}
            columns={COLUMNS}
            rows={inProgressSection.rows}
            rowKey="maintenance_id"
            onRowClick={goToLog}
            emptyMessage="No maintenance currently in progress."
          />

          <TableSection
            title="Completed"
            count={completedPreview.total}
            loading={completedPreview.loading}
            error={completedPreview.error}
            onViewAll={completedPreview.total > 0 ? () => setFilter('Completed') : undefined}
            columns={COLUMNS}
            rows={completedPreview.rows}
            rowKey="maintenance_id"
            onRowClick={goToLog}
            emptyMessage="No completed maintenance yet."
          />
        </div>
      ) : (
        <>
          {loadError && (
            <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
              {loadError}
            </div>
          )}
          <TableSection title={filter} loading={loading}>
            <div className="flex flex-col gap-3">
              <Table
                columns={COLUMNS}
                rows={logs}
                rowKey="maintenance_id"
                onRowClick={goToLog}
                emptyMessage={`No maintenance logs match ${filter}.`}
              />
              <Pagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} onPageSizeChange={setPageSize} />
            </div>
          </TableSection>
        </>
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
