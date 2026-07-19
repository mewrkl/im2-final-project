import { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { getMaintenanceSummary, listMaintenance } from '../api/maintenance.js';
import { usePaginatedList } from '../hooks/usePaginatedList.js';
import { useSummary } from '../hooks/useSummary.js';
import { formatDate, formatMoney } from '../lib/format.js';
import { STATUS_CHART_COLORS, toneOf } from '../lib/statusTones.js';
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
import ListSummary from '../components/ListSummary.jsx';
import Card from '../components/Card.jsx';
import { useEnums } from '../context/EnumsContext.jsx';
import StatusDonut from '../components/charts/StatusDonut.jsx';
import { COL } from '../lib/tableWidths.js';

// Derived from the enum rather than listed here: the pipeline gained four
// stages, and a hard-coded array would have silently kept filtering to the
// original three (ADR-0004 — enum values live in one place).
const ALL_FILTER = { value: '', label: 'All' };

// One secondary line per status card — the money figure that matters for
// that state, pre-formatted (the card renders it verbatim). Open work reports
// what it has been QUOTED and finished work what it actually COST; putting
// the wrong one on a card would read as money already spent on a job nobody
// has invoiced yet.
const CARD_SECONDARY = {
  Scheduled: (row) => `${formatMoney(row.estimated_total)} quoted`,
  'In Progress': (row) => `${formatMoney(row.estimated_total)} quoted`,
  Completed: (row) => `${formatMoney(row.actual_total)} spent`,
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

// The "All" state: a viewport-filling bento, never a table (instructor
// pattern — the table only renders once a status or the ?inventory= deep
// link is chosen). Mounted only while showSummary is true, so the summary
// fetch and the list fetch never run for a view that isn't showing.
// `refreshKey` is in the deps so a log created from either view (the "Log
// maintenance" button lives at the page level) refreshes whichever view is
// currently mounted.
//
// 4-column 'fill-hero-first' bento: the by-status donut is the hero (2×2,
// left) — zero stages are dropped from its slices, so it typically shows
// the two-to-four stages that actually hold jobs while all seven cards
// keep the full pipeline visible (zeros muted). Cards read in pipeline
// order beside and below it; Completed doubles up to complete the
// rectangle. Unlike Penalties, no status here is an "alarm" — a full
// maintenance queue isn't itself bad, so the accents are dots only.
const SUMMARY_SKELETON = [
  { kind: 'chart', colSpan: 2, rowSpan: 2 },
  { kind: 'card' },
  { kind: 'card' },
  { kind: 'card' },
  { kind: 'card' },
  { kind: 'card' },
  { kind: 'card', colSpan: 2 },
  { kind: 'card' },
];

function MaintenanceSummary({ refreshKey }) {
  const { data, loading, error } = useSummary(getMaintenanceSummary, [refreshKey]);

  const statusRows = data?.by_status ?? [];
  const donutData = statusRows.map((row) => ({ name: row.status, value: row.count }));

  const tiles = data
    ? [
        {
          key: 'by_status',
          colSpan: 2,
          rowSpan: 2,
          content: (
            <Card title="Logs by status" className="h-full">
              <div className="min-h-0 flex-1">
                <StatusDonut
                  data={donutData}
                  colors={STATUS_CHART_COLORS}
                  centerSubLabel="logs"
                  emptyMessage="No maintenance logs yet."
                  height="100%"
                />
              </div>
            </Card>
          ),
        },
        ...statusRows.map((row) => ({
          key: row.status,
          colSpan: row.status === 'Completed' ? 2 : undefined,
          card: {
            label: row.status,
            count: row.count,
            secondary: CARD_SECONDARY[row.status]?.(row),
            // Zero-record statuses stay visible but muted (still clickable —
            // the empty filtered table is a real destination).
            tone: row.count === 0 ? 'muted' : 'default',
            accent: toneOf(row.status),
            to: `/maintenance?status=${encodeURIComponent(row.status)}`,
          },
        })),
      ]
    : [];

  return (
    <ListSummary
      loading={loading}
      error={error}
      columns={4}
      layout="fill-hero-first"
      tiles={tiles}
      skeleton={SUMMARY_SKELETON}
    />
  );
}

// The filtered view: one full paginated table, either for the selected
// status (?status=) or — when only ?inventory= is active — every status for
// that unit ("All results"). Owns the detail modal too — rows (and
// therefore status transitions) only exist here, and keeping reload() local
// means an update refreshes the very table it happened in without any
// cross-view plumbing. `refreshKey` rides inside usePaginatedList's filters
// object so a create from the page-level modal (which this table doesn't
// own) still triggers a refetch here.
function MaintenanceTable({ filter, inventoryFilter, refreshKey, onSelect }) {
  const enums = useEnums();

  // Rebuilt only when the pipeline itself changes (once, when enums land).
  const stages = enums?.maintenanceStage;
  const columns = useMemo(() => buildColumns(stages ?? []), [stages]);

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
    { pageSize: 20, persist: true }
  );

  const title = filter || 'All results';

  return (
    <>
      {loadError && (
        <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
          {loadError}
        </div>
      )}
      <TableSection title={title} loading={loading} fill>
        <div className="flex flex-1 flex-col gap-3">
          <Table
            className="lg:flex-1"
            columns={columns}
            rows={logs}
            rowKey="maintenance_id"
            onRowClick={(row) => onSelect(row.maintenance_id)}
            emptyMessage={filter ? `No maintenance logs match ${filter}.` : 'No maintenance logs found.'}
          />
          <Pagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} onPageSizeChange={setPageSize} />
        </div>
      </TableSection>
    </>
  );
}

export default function Maintenance() {
  const { showToast } = useToast();
  const enums = useEnums();
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = useMemo(
    () => [ALL_FILTER, ...(enums?.maintenanceStatus ?? []).map((value) => ({ value, label: value }))],
    [enums]
  );
  // Both filters are DERIVED from the URL, not seeded into useState — pill
  // and card clicks push a history entry via setSearchParams, so browser
  // Back pops to the previous view (the summary), refresh keeps the current
  // one, and deep-links land pre-filtered. The old read-once-on-mount idiom
  // broke exactly the Back case (see Penalties.jsx).
  //
  // ?inventory= is a deep-link hook (a future damage-log feature arrives at
  // this page pre-filtered to one unit) — written/cleared independently via
  // its own chip rather than folded into the status filter, so ?status= and
  // ?inventory= can coexist or either can stand alone.
  const filter = searchParams.get('status') || '';
  const inventoryFilter = searchParams.get('inventory') || '';
  // The open log is URL state too, for the same reason the filters are: a
  // damage assessment links straight to ?log=N, and that has to work from the
  // summary view (where no table is even mounted) as well as a filtered one.
  // Keeping it in the URL also means Back closes the modal.
  const selectedId = searchParams.get('log');

  function openDetail(id) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('log', String(id));
      return next;
    });
  }

  function closeDetail(updated) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('log');
      return next;
    }, { replace: true });
    if (updated) {
      showToast('Log updated');
      setRefreshKey((k) => k + 1);
    }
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
  // Bumped on a successful create — passed into whichever view is currently
  // mounted (the summary's useSummary deps, the table's usePaginatedList
  // filters) so a log created from the page-level button refreshes the
  // right one without either view needing to know about the other.
  const [refreshKey, setRefreshKey] = useState(0);

  function closeCreate(created) {
    setCreateOpen(false);
    if (created) {
      showToast('Maintenance log created');
      setRefreshKey((k) => k + 1);
    }
  }

  // Summary only when neither filter is active — a bare ?inventory= deep
  // link still needs a real table (every status for that unit), not the
  // grouped previews the old layout used.
  const showSummary = !filter && !inventoryFilter;

  return (
    <div className="flex flex-col gap-5 lg:min-h-full">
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

      {showSummary ? (
        <MaintenanceSummary refreshKey={refreshKey} />
      ) : (
        <MaintenanceTable
          key={`${filter}|${inventoryFilter}`}
          filter={filter}
          inventoryFilter={inventoryFilter}
          refreshKey={refreshKey}
          onSelect={openDetail}
        />
      )}

      {/* Page-level, not inside the table: ?log= must open a log even from the
          summary view, where MaintenanceTable is not mounted at all. */}
      <MaintenanceDetailModal
        maintenanceId={selectedId ? Number(selectedId) : null}
        open={selectedId !== null}
        onClose={() => closeDetail(false)}
        onUpdated={() => closeDetail(true)}
      />

      <MaintenanceLogModal open={createOpen} onClose={() => closeCreate(false)} onCreated={() => closeCreate(true)} />
    </div>
  );
}
