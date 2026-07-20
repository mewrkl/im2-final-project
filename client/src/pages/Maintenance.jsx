import { useCallback, useMemo, useState } from 'react';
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
import { useEnums } from '../context/EnumsContext.jsx';
import { toneOf } from '../lib/statusTones.js';
import { COL } from '../lib/tableWidths.js';

// Derived from the enum rather than listed here: the pipeline gained four
// stages, and a hard-coded array would have silently kept filtering to the
// original three (ADR-0004 — enum values live in one place).
const ALL_FILTER = { value: '', label: 'All' };

// The two stages a job STOPS at. Everything else is open work, so it gets a
// full section; these get a capped preview that drills into its own filter.
// Named, not positional, for the same reason maintenanceStages.js names
// 'Cancelled': which stages are terminal is a business fact, not an option
// source.
const TERMINAL_STAGES = ['Completed', 'Cancelled'];

// The closed bars carry these one-liners so the collapsed landing reads as
// an index of the pipeline rather than seven bare words. Keyed by stage name
// but looked up with `?.` — the stage list is DERIVED FROM THE ENUM
// (ALL_FILTER above, ADR-0004), so a stage the pipeline grows later degrades
// to no summary instead of crashing or rendering blank (TableSection already
// treats an undefined `summary` as "none").
const SECTION_SUMMARY = {
  Scheduled: 'Booked, not yet started',
  Diagnosing: 'Being inspected to find the fault',
  'Awaiting Parts': 'Fault known — waiting on a part or supplier',
  'In Progress': 'On the bench, being repaired or serviced',
  Testing: 'Repair complete — verifying before release',
  Completed: 'Released back to inventory',
  Cancelled: 'Booked, then withdrawn without repair',
};

// A function of the pipeline, not a constant: the stage cell has to say how
// far along a job is ("3 of 6"), which only the enum knows.
const buildColumns = (stages) => [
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
  {
    key: 'status',
    header: 'Stage',
    width: COL.stage,
    // Badge plus position, so the queue is scannable without opening a row:
    // the badge says WHERE a job is, the counter says how much is left. A
    // cancelled job gets no counter — it left the pipeline rather than
    // reaching a position on it.
    render: (row) => {
      const position = stages.indexOf(row.status) + 1;
      return (
        <div className="flex flex-col items-start gap-1">
          <StatusBadge value={row.status} />
          {position > 0 && (
            <span className="text-xs tabular-nums text-gray-500">
              {position} of {stages.length}
            </span>
          )}
        </div>
      );
    },
  },
  {
    key: 'cost',
    header: 'Cost',
    align: 'right',
    width: COL.money,
    // One column rather than two: a log has an estimate or a bill, never both
    // in play at once, so a second column would be empty on every row. The
    // `est.` tag is what stops a quote from being read as money spent.
    render: (row) => {
      if (row.actual_cost !== null && row.actual_cost !== undefined) {
        return <MoneyCell value={row.actual_cost} />;
      }
      if (row.estimated_cost !== null && row.estimated_cost !== undefined) {
        return (
          <div className="text-gray-500">
            <MoneyCell value={row.estimated_cost} />
            <div className="text-right text-xs italic">est.</div>
          </div>
        );
      }
      return <span className="text-xs text-gray-400">Awaiting quote</span>;
    },
  },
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

// ONE stage's section in the grouped "All" stack, as its own component so
// each instance owns exactly one useSectionList call. The stack is derived
// from the enum, which is undefined until /api/enums lands — calling the
// hook in a loop over that list would change the hook COUNT between renders
// and break the rules of hooks. A component per stage keeps every instance's
// hook order fixed and lets React add/remove whole sections instead.
function StageSection({ status, inventoryFilter, refreshKey, columns, onSelect, onViewAll, terminal }) {
  const pageSize = terminal ? 5 : 100;
  const section = useSectionList(
    () => listMaintenance({ status, inventory: inventoryFilter || undefined, page: 1, pageSize }),
    [status, inventoryFilter, refreshKey, pageSize],
    { pageSize }
  );

  // Open stages surface the drill-down only when they're actually truncated;
  // terminal stages always do, since their history is unbounded by nature.
  const viewAll = terminal ? section.total > 0 : section.total > section.rows.length;

  return (
    <TableSection
      collapsible
      title={status}
      // Widest stage name is "Awaiting Parts"; the title slot holds it so the
      // counts line up in one column, and the label group holds title + count
      // so the captions line up in the next, down all seven stacked stages.
      titleWidthClass="w-32"
      labelWidthClass="w-48"
      tone={toneOf(status)}
      summary={SECTION_SUMMARY[status]}
      // Suppressed while loading, exactly as the closed bar's own count
      // badge does — a collapsed "0" would assert an empty stage before its
      // fetch has even landed.
      count={section.loading ? undefined : section.total}
      loading={section.loading}
      error={section.error}
      onViewAll={viewAll ? () => onViewAll(status) : undefined}
      columns={columns}
      rows={section.rows}
      rowKey="maintenance_id"
      onRowClick={(row) => onSelect(row.maintenance_id)}
      emptyMessage={`No logs at ${status}.`}
    />
  );
}

export default function Maintenance() {
  const { showToast } = useToast();
  const enums = useEnums();
  const [searchParams, setSearchParams] = useSearchParams();
  const stages = enums?.maintenanceStage;
  const statuses = useMemo(() => enums?.maintenanceStatus ?? [], [enums]);
  const filters = useMemo(
    () => [ALL_FILTER, ...statuses.map((value) => ({ value, label: value }))],
    [statuses]
  );
  // Rebuilt only when the pipeline itself changes (once, when enums land).
  const columns = useMemo(() => buildColumns(stages ?? []), [stages]);

  // Both filters are DERIVED from the URL, not seeded into useState — pill
  // clicks and "View all →" links push a history entry via setSearchParams,
  // so browser Back pops to the previous view, refresh keeps the current
  // one, and deep-links land pre-filtered. The old read-once-on-mount idiom
  // broke exactly the Back case (see Penalties.jsx).
  //
  // ?inventory= is a deep-link hook (a damage assessment arrives at this page
  // pre-filtered to one unit) — written/cleared independently via its own
  // chip rather than folded into the status filter, so ?status= and
  // ?inventory= can coexist or either can stand alone.
  const filter = searchParams.get('status') || '';
  const inventoryFilter = searchParams.get('inventory') || '';
  // The open log is URL state too, for the same reason the filters are: a
  // damage assessment links straight to ?log=N, and that has to work from the
  // grouped view as well as a filtered one. Keeping it in the URL also means
  // Back closes the modal.
  const selectedId = searchParams.get('log');

  function openDetail(id) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('log', String(id));
      return next;
    });
  }

  function closeDetail() {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('log');
      return next;
    }, { replace: true });
  }

  // Refreshes the grouped/filtered list WITHOUT closing the modal — the
  // estimate-revision path in MaintenanceDetailModal wants exactly this (it
  // is not a stage move, so the modal stays open showing the new value). The
  // stage-move path (advance/complete/cancel) still closes, but it does so
  // via its own onClose() call after this one runs.
  function refreshList() {
    showToast('Log updated');
    setRefreshKey((k) => k + 1);
  }

  function setFilter(value) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set('status', value);
      else next.delete('status');
      return next;
    });
  }

  function clearInventoryFilter() {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('inventory');
      return next;
    });
  }

  const [createOpen, setCreateOpen] = useState(false);
  // Bumped on create/update, so the grouped "All" sections (each fetched via
  // its own dep array) refetch — mirrors what `reload()` does for the
  // single-status paginated view.
  const [refreshKey, setRefreshKey] = useState(0);

  function closeCreate(created) {
    setCreateOpen(false);
    if (created) {
      showToast('Maintenance log created');
      setRefreshKey((k) => k + 1);
    }
  }

  // The grouped stack only when neither filter is active — a bare
  // ?inventory= deep link still needs a real table (every stage for that
  // unit), not a stack of near-empty per-stage previews. Computed above the
  // fetch hook because it also GATES it: the grouped stack's StageSections
  // unmount when they're not showing, but this page-level table hook would
  // otherwise keep fetching an unfiltered list nobody is looking at.
  const showAll = !filter && !inventoryFilter;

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
  } = usePaginatedList(
    fetchLogs,
    { status: filter, inventory: inventoryFilter, refreshKey },
    { pageSize: 10, persist: true, enabled: !showAll }
  );

  const listTitle = filter || 'All results';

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
        <FilterPills options={filters} value={filter} onChange={setFilter} />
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
        // One section per stage, in pipeline order, straight off the enum —
        // so a stage added to the pipeline shows up here without an edit,
        // and none can be silently dropped. Collapsed on landing, one bar
        // per stage — seven stacked tables was a wall of rows nobody read.
        // gap-3, not gap-6 — closed bars are a list and want to read as one.
        <div className="flex flex-col gap-3">
          {statuses.map((status) => (
            <StageSection
              key={status}
              status={status}
              terminal={TERMINAL_STAGES.includes(status)}
              inventoryFilter={inventoryFilter}
              refreshKey={refreshKey}
              columns={columns}
              onSelect={openDetail}
              onViewAll={setFilter}
            />
          ))}
        </div>
      ) : (
        <>
          {loadError && (
            <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
              {loadError}
            </div>
          )}
          <TableSection title={listTitle} loading={loading}>
            <div className="flex flex-col gap-3">
              <Table
                columns={columns}
                rows={logs}
                rowKey="maintenance_id"
                onRowClick={(row) => openDetail(row.maintenance_id)}
                emptyMessage={filter ? `No maintenance logs match ${filter}.` : 'No maintenance logs found.'}
              />
              <Pagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} onPageSizeChange={setPageSize} />
            </div>
          </TableSection>
        </>
      )}

      {/* Page-level, not inside the table: ?log= must open a log from the
          grouped view too, where no single table owns the rows. */}
      <MaintenanceDetailModal
        maintenanceId={selectedId ? Number(selectedId) : null}
        open={selectedId !== null}
        onClose={closeDetail}
        onUpdated={refreshList}
      />

      <MaintenanceLogModal open={createOpen} onClose={() => closeCreate(false)} onCreated={() => closeCreate(true)} />
    </div>
  );
}
