import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts';
import {
  rentalHistory,
  equipmentUtilization,
  depositSummary,
  maintenanceCost,
  penaltyCollection,
  revenueByDay,
} from '../api/reports.js';
import { listCustomers } from '../api/customers.js';
import { listCategories } from '../api/categories.js';
import { listInventory } from '../api/inventory.js';
import { getSettings } from '../api/settings.js';
import { ApiError } from '../api/client.js';
import { formatMoney, formatDate, todayIso } from '../lib/format.js';
import { toCsv, downloadCsv } from '../lib/csv.js';
import { useClientPagination } from '../hooks/useClientPagination.js';
import Table from '../components/Table.jsx';
import Pagination from '../components/Pagination.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import Spinner from '../components/Spinner.jsx';
import Button from '../components/Button.jsx';
import StatTile from '../components/StatTile.jsx';
import Field from '../components/form/Field.jsx';
import Select from '../components/form/Select.jsx';
import TextInput from '../components/form/TextInput.jsx';
import EmptyState from '../components/EmptyState.jsx';
import MoneyCell from '../components/MoneyCell.jsx';
import { COL } from '../lib/tableWidths.js';

const TABS = [
  { key: 'rental-history', label: 'Rental History' },
  { key: 'utilization', label: 'Equipment Utilization' },
  { key: 'deposits', label: 'Deposit Summary' },
  { key: 'maintenance', label: 'Maintenance Cost' },
  { key: 'penalties', label: 'Penalty Collection' },
  { key: 'revenue', label: 'Revenue' },
];

const FETCHERS = {
  'rental-history': ({ start, end, customer, category, unit }) => rentalHistory({ start, end, customer, category, unit }),
  utilization: ({ start, end }) => equipmentUtilization({ start, end }),
  deposits: ({ start, end }) => depositSummary({ start, end }),
  maintenance: ({ start, end }) => maintenanceCost({ start, end }),
  penalties: ({ start, end }) => penaltyCollection({ start, end }),
  revenue: ({ start, end }) => revenueByDay({ start, end }),
};

function localIsoDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// Last-90-days window, computed on the LOCAL calendar (getFullYear /
// getMonth / getDate) — never toISOString(), which reports the UTC
// calendar and lags a day behind the DB's CURDATE() during the
// early-morning UTC+8 window.
export function defaultDateRange() {
  const end = new Date();
  const start = new Date();
  start.setDate(start.getDate() - 90);
  return { start: localIsoDate(start), end: localIsoDate(end) };
}

// Parses a 'YYYY-MM-DD' string into a LOCAL-calendar Date (never
// `new Date(iso)` — that parses as UTC midnight and, for a viewer west of
// UTC, would land on the wrong calendar day). Mirrors localIsoDate's inverse.
function parseIsoLocal(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

// The server only returns days that actually had revenue — fills every other
// day in the applied [start, end] range with zero so the chart shows the
// real span the user picked instead of a sparse, misleadingly-short one.
function fillDateRange(rows, start, end) {
  const byDay = new Map(rows.map((row) => [row.day, Number(row.revenue)]));
  const days = [];
  const cursor = parseIsoLocal(start);
  const endDate = parseIsoLocal(end);
  while (cursor <= endDate) {
    const iso = localIsoDate(cursor);
    days.push({ day: iso, revenue: byDay.get(iso) ?? 0 });
    cursor.setDate(cursor.getDate() + 1);
  }
  return days;
}

function dash(value) {
  return value ? value : <span className="text-gray-400">—</span>;
}

function statusOrDash(value) {
  return value ? <StatusBadge value={value} /> : <span className="text-gray-400">—</span>;
}

const axisMoneyFormatter = new Intl.NumberFormat('en-PH', {
  style: 'currency',
  currency: 'PHP',
  maximumFractionDigits: 0,
});

function ChartTooltip({ active, payload, label, valueLabel }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-gray-200 bg-white px-3 py-2 text-sm shadow-panel">
      <p className="font-medium text-gray-900">{label}</p>
      <p className="text-gray-600">
        {valueLabel}: <span className="font-semibold text-gray-900">{formatMoney(payload[0].value)}</span>
      </p>
    </div>
  );
}

// One bar chart shape shared by both per-category money reports (revenue,
// maintenance cost) so the two charts read as one visual system: single
// accent-hued series (no legend needed for one series), thin capped bars,
// recessive gridlines, a hover tooltip carrying the exact value.
//
// Recharts measures itself via ResponsiveContainer + ResizeObserver, which
// print/PDF output does not reliably re-run — the safe printed record of
// this same data is a plain table, not the chart. So the chart is print:hidden
// and a compact table (screen-hidden, print-only) stands in for it on paper;
// the two together mean the per-category rollup is guaranteed to appear on
// both the screen and the printed page, just in different forms.
// xTickFormatter/tickInterval/angle/xAxisHeight/xHeader/xCellFormatter all
// default to this component's original category-axis behavior (every label,
// angled -30°, headed "Category") so the two existing callers (Revenue per
// category, Cost per category) are untouched. Revenue's daily view overrides
// them the same way Dashboard.jsx's own revenue chart already thins ticks —
// same formula, so the two charts read as one system.
function CategoryBarChart({
  title,
  data,
  xKey,
  yKey,
  valueLabel,
  xTickFormatter,
  tickInterval = 0,
  angle = -30,
  xAxisHeight = 48,
  xHeader = 'Category',
  xCellFormatter = (v) => v,
}) {
  const chartData = data.map((row) => ({ ...row, [yKey]: Number(row[yKey]) }));
  return (
    <div className="rounded-lg border border-gray-200 bg-white p-4 shadow-card print:border-none print:p-0 print:shadow-none">
      <h3 className="mb-3 text-sm font-semibold text-gray-900">{title}</h3>
      <div className="print:hidden">
        <ResponsiveContainer width="100%" height={280}>
          <BarChart data={chartData} margin={{ top: 4, right: 8, left: 0, bottom: 24 }}>
            <CartesianGrid vertical={false} stroke="#e2e8f0" />
            <XAxis
              dataKey={xKey}
              tickLine={false}
              axisLine={{ stroke: '#e2e8f0' }}
              tick={{ fontSize: 12, fill: '#64748b' }}
              tickFormatter={xTickFormatter}
              interval={tickInterval}
              angle={angle}
              textAnchor={angle === 0 ? 'middle' : 'end'}
              height={xAxisHeight}
            />
            <YAxis
              tickLine={false}
              axisLine={false}
              width={72}
              tick={{ fontSize: 12, fill: '#64748b' }}
              tickFormatter={(v) => axisMoneyFormatter.format(v)}
            />
            <Tooltip content={<ChartTooltip valueLabel={valueLabel} />} cursor={{ fill: '#f1f5f9' }} />
            <Bar dataKey={yKey} fill="#2955c7" radius={[4, 4, 0, 0]} maxBarSize={24} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <table className="hidden w-full border-collapse text-sm print:table">
        <thead>
          <tr className="border-b-2 border-gray-300 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
            <th className="py-1 pr-2">{xHeader}</th>
            <th className="py-1 pl-2 text-right">{valueLabel}</th>
          </tr>
        </thead>
        <tbody>
          {data.map((row) => (
            <tr key={row[xKey]} className="border-b border-gray-100">
              <td className="py-1 pr-2">{xCellFormatter(row[xKey])}</td>
              <td className="py-1 pl-2 text-right">{formatMoney(row[yKey])}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Printed-page masthead: shop identity (same source Receipt.jsx reads),
// which report this is, the exact filter range/scope it was run with, and
// when it was generated — screen-hidden (print:block) so it never clutters
// the interactive view but always accompanies the report on paper.
function PrintHeader({ settings, reportLabel, rangeSummary, scopeSummary }) {
  return (
    <div className="hidden print:block">
      <div className="flex flex-col items-center gap-1 border-b border-gray-300 pb-4 text-center">
        <h1 className="text-xl font-bold">{settings?.shop_name || 'Rental Shop'}</h1>
        {settings?.shop_address && <p className="text-sm text-gray-600">{settings.shop_address}</p>}
        {settings?.shop_phone && <p className="text-sm text-gray-600">{settings.shop_phone}</p>}
      </div>
      <div className="mb-5 mt-4">
        <h2 className="text-lg font-semibold text-gray-900">{reportLabel}</h2>
        <p className="mt-1 text-sm text-gray-700">{rangeSummary}</p>
        {scopeSummary && <p className="text-sm text-gray-700">{scopeSummary}</p>}
        <p className="mt-1 text-xs text-gray-400">Generated on {formatDate(todayIso())}</p>
      </div>
    </div>
  );
}

// A report table that pages on screen and prints whole.
//
// Every row stays mounted; the ones off the current page are display:none on
// screen and table-row on paper. That is deliberate rather than handing Table
// the sliced array: "Print report" is not the only way into the print
// stylesheet — Ctrl+P and the browser's own menu are — so a report that is
// complete only when the button was clicked is one that is silently short the
// rest of the time. A printed report missing 290 of its 300 rows looks exactly
// like a report of 10. The same reasoning already shapes CategoryBarChart
// above, which pairs a print:hidden chart with a print-only table instead of
// swapping content at print time.
//
// Slicing would save nothing anyway: every one of these tables renders every
// row today, so keeping them mounted costs what the page already costs.
// Pagination here buys a screen you can read, not a smaller DOM — the reports
// are unbounded in time, and a year of rental history is a table nobody can
// find anything in.
function PaginatedTable({ columns, rows, rowKey, emptyMessage }) {
  const { page, pageSize, total, pageRows, setPage, setPageSize } = useClientPagination(rows);
  const pageKeys = useMemo(() => new Set(pageRows.map((row) => row[rowKey])), [pageRows, rowKey]);

  return (
    <div className="flex flex-col gap-3">
      <Table
        columns={columns}
        rows={rows}
        rowKey={rowKey}
        emptyMessage={emptyMessage}
        rowClassName={(row) => (pageKeys.has(row[rowKey]) ? '' : 'hidden print:table-row')}
      />
      {/* The control itself is screen-only: on paper the range label would
          describe a page the printed table deliberately ignores. */}
      <div className="no-print">
        <Pagination
          page={page}
          pageSize={pageSize}
          total={total}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />
      </div>
    </div>
  );
}

// Column lists double as the CSV export spec (toCsv only reads key/header,
// so the same array works for both the rendered Table and the download) —
// defined once at module scope rather than inside each view.
const RENTAL_HISTORY_COLUMNS = [
  { key: 'rental_id', header: 'Rental', width: COL.id, render: (row) => <span className="font-medium text-gray-900">#{row.rental_id}</span> },
  { key: 'customer_name', header: 'Customer' },
  { key: 'staff_name', header: 'Staff' },
  { key: 'rental_date', header: 'Rental date', width: COL.date, render: (row) => formatDate(row.rental_date) },
  { key: 'expected_return_date', header: 'Expected return', width: COL.date, render: (row) => formatDate(row.expected_return_date) },
  { key: 'actual_return_date', header: 'Actual return', width: COL.date, render: (row) => formatDate(row.actual_return_date) },
  { key: 'expected_duration_days', header: 'Days', align: 'center', width: COL.count },
  { key: 'status', header: 'Status', width: COL.status, render: (row) => <StatusBadge value={row.status} /> },
  { key: 'total_amount', header: 'Subtotal', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.total_amount} /> },
  { key: 'deposit_status', header: 'Deposit status', width: COL.status, render: (row) => statusOrDash(row.deposit_status) },
  { key: 'deposit_amount', header: 'Deposit', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.deposit_amount} /> },
  { key: 'deposit_refund_amount', header: 'Refunded', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.deposit_refund_amount} /> },
];

function RentalHistoryView({ rows }) {
  if (rows.length === 0) {
    return <EmptyState title="No rentals in this range" message="Adjust the filters and try again." />;
  }
  return <PaginatedTable columns={RENTAL_HISTORY_COLUMNS} rows={rows} rowKey="rental_id" />;
}

const UTILIZATION_COLUMNS = [
  { key: 'serial_number', header: 'Serial', width: COL.serial },
  { key: 'model', header: 'Model' },
  { key: 'category', header: 'Category' },
  { key: 'times_rented', header: 'Times rented', align: 'center', width: COL.count },
  { key: 'revenue', header: 'Revenue', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.revenue} /> },
];

function UtilizationView({ data }) {
  const { perUnit, perCategory } = data;
  if (perUnit.length === 0 && perCategory.length === 0) {
    return <EmptyState title="No utilization in this range" message="Adjust the filters and try again." />;
  }
  return (
    <div className="flex flex-col gap-5">
      {perCategory.length > 0 && (
        <CategoryBarChart title="Revenue per category" data={perCategory} xKey="category" yKey="revenue" valueLabel="Revenue" />
      )}
      <PaginatedTable columns={UTILIZATION_COLUMNS} rows={perUnit} rowKey="serial_number" emptyMessage="No units in this range." />
    </div>
  );
}

const DEPOSIT_COLUMNS = [
  { key: 'status', header: 'Status', width: COL.status, render: (row) => <StatusBadge value={row.status} /> },
  { key: 'deposit_count', header: 'Count', align: 'center', width: COL.count },
  { key: 'total_held_amount', header: 'Held', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.total_held_amount} /> },
  { key: 'total_refunded_amount', header: 'Refunded', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.total_refunded_amount} /> },
  { key: 'total_retained_amount', header: 'Retained', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.total_retained_amount} /> },
  // What the deposit could not cover. 'Still owed' is the actionable half —
  // uncovered balances not yet paid or written off.
  { key: 'total_uncovered_amount', header: 'Uncovered', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.total_uncovered_amount} /> },
  { key: 'still_outstanding_amount', header: 'Still owed', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.still_outstanding_amount} /> },
];

function DepositSummaryView({ rows }) {
  if (rows.length === 0) {
    return <EmptyState title="No deposits in this range" message="Adjust the filters and try again." />;
  }
  const totals = rows.reduce(
    (acc, row) => ({
      count: acc.count + Number(row.deposit_count),
      held: acc.held + Number(row.total_held_amount),
      refunded: acc.refunded + Number(row.total_refunded_amount),
      retained: acc.retained + Number(row.total_retained_amount),
      stillOwed: acc.stillOwed + Number(row.still_outstanding_amount ?? 0),
    }),
    { count: 0, held: 0, refunded: 0, retained: 0, stillOwed: 0 },
  );
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
        <StatTile label="Deposits" value={totals.count} />
        <StatTile label="Total held" value={formatMoney(totals.held)} />
        <StatTile label="Total refunded" value={formatMoney(totals.refunded)} />
        <StatTile label="Total retained" value={formatMoney(totals.retained)} />
        <StatTile label="Still owed" value={formatMoney(totals.stillOwed)} />
      </div>
      <Table columns={DEPOSIT_COLUMNS} rows={rows} rowKey="status" />
    </div>
  );
}

const MAINTENANCE_COLUMNS = [
  { key: 'serial_number', header: 'Serial', width: COL.serial },
  { key: 'model', header: 'Model' },
  { key: 'category', header: 'Category' },
  { key: 'log_count', header: 'Logs', align: 'center', width: COL.count },
  { key: 'total_cost', header: 'Total cost', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.total_cost} /> },
];

function MaintenanceCostView({ data }) {
  const { perUnit, perCategory } = data;
  if (perUnit.length === 0 && perCategory.length === 0) {
    return <EmptyState title="No maintenance activity in this range" message="Adjust the filters and try again." />;
  }
  return (
    <div className="flex flex-col gap-5">
      {perCategory.length > 0 && (
        <CategoryBarChart title="Cost per category" data={perCategory} xKey="category" yKey="total_cost" valueLabel="Cost" />
      )}
      <PaginatedTable columns={MAINTENANCE_COLUMNS} rows={perUnit} rowKey="serial_number" emptyMessage="No units in this range." />
    </div>
  );
}

const PENALTY_ROLLUP_COLUMNS = [
  { key: 'status', header: 'Status', width: COL.status, render: (row) => <StatusBadge value={row.status} /> },
  { key: 'resolution_method', header: 'Resolution method', render: (row) => dash(row.resolution_method) },
  { key: 'penalty_count', header: 'Count', align: 'center', width: COL.count },
  { key: 'total_penalty_amount', header: 'Total amount', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.total_penalty_amount} /> },
];

// Exported by CSV as the tab's primary dataset — the rollup is a derived
// aggregate view of the same rows, so exporting the detail keeps one number
// per line item instead of a pre-summed one.
const PENALTY_DETAIL_COLUMNS = [
  { key: 'penalty_id', header: 'Penalty', width: COL.id, render: (row) => <span className="font-medium text-gray-900">#{row.penalty_id}</span> },
  { key: 'rental_id', header: 'Rental', width: COL.id, render: (row) => `#${row.rental_id}` },
  { key: 'customer_name', header: 'Customer' },
  // Matches the Penalties page: 'Days late' fits COL.days on one line; no
  // red highlight here — report tables are print-oriented, plain values only.
  { key: 'days_overdue', header: 'Days late', align: 'center', width: COL.days },
  { key: 'daily_penalty_rate', header: 'Daily rate', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.daily_penalty_rate} /> },
  { key: 'penalty_amount', header: 'Amount', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.penalty_amount} /> },
  { key: 'status', header: 'Status', width: COL.status, render: (row) => <StatusBadge value={row.status} /> },
  { key: 'resolution_method', header: 'Method', render: (row) => dash(row.resolution_method) },
  { key: 'assessed_at', header: 'Assessed', width: COL.date, render: (row) => formatDate(row.assessed_at) },
];

function PenaltyCollectionView({ data }) {
  const { detail, rollup } = data;
  if (detail.length === 0 && rollup.length === 0) {
    return <EmptyState title="No penalties in this range" message="Adjust the filters and try again." />;
  }
  const totalCount = rollup.reduce((sum, row) => sum + Number(row.penalty_count), 0);
  const totalAmount = rollup.reduce((sum, row) => sum + Number(row.total_penalty_amount), 0);
  const byStatus = new Map();
  rollup.forEach((row) => {
    byStatus.set(row.status, (byStatus.get(row.status) ?? 0) + Number(row.penalty_count));
  });

  // Table keys rows by a single field; rollup has no natural single-column
  // key (its identity is status + resolution_method), so give each row a
  // synthetic one for the table only.
  const rollupRows = rollup.map((row, index) => ({ ...row, _rollup_key: `${row.status}-${row.resolution_method ?? 'none'}-${index}` }));

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <StatTile label="Total penalties" value={totalCount} />
        <StatTile label="Total amount" value={formatMoney(totalAmount)} />
        {[...byStatus.entries()].map(([status, count]) => (
          <StatTile key={status} label={status} value={count} />
        ))}
      </div>
      <div>
        <h3 className="mb-2 text-sm font-semibold text-gray-900">By status &amp; resolution</h3>
        <Table columns={PENALTY_ROLLUP_COLUMNS} rows={rollupRows} rowKey="_rollup_key" emptyMessage="No penalties in this range." />
      </div>
      <div>
        <h3 className="mb-2 text-sm font-semibold text-gray-900">Detail</h3>
        <PaginatedTable columns={PENALTY_DETAIL_COLUMNS} rows={detail} rowKey="penalty_id" emptyMessage="No penalties in this range." />
      </div>
    </div>
  );
}

const REVENUE_COLUMNS = [
  { key: 'day', header: 'Day', width: COL.date, render: (row) => formatDate(row.day) },
  { key: 'revenue', header: 'Revenue', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.revenue} /> },
];

// The chart zero-fills the whole applied range (so a quiet week reads as a
// flat line, not a missing one); the table below it lists days-with-data
// only — the server's rows are already exactly that set, no filtering here.
function RevenueView({ rows, start, end }) {
  const days = useMemo(() => fillDateRange(rows, start, end), [rows, start, end]);
  return (
    <div className="flex flex-col gap-5">
      <CategoryBarChart
        title="Daily revenue"
        data={days}
        xKey="day"
        yKey="revenue"
        valueLabel="Revenue"
        xHeader="Day"
        xCellFormatter={(v) => formatDate(v)}
        xTickFormatter={(v) => formatDate(v).replace(/, \d{4}$/, '')}
        tickInterval={Math.max(0, Math.ceil(days.length / 6) - 1)}
        angle={0}
        xAxisHeight={32}
      />
      <PaginatedTable columns={REVENUE_COLUMNS} rows={rows} rowKey="day" emptyMessage="No revenue in this range." />
    </div>
  );
}

// Per-tab CSV export spec: which columns and which slice of the tab's
// response shape (plain array vs. {perUnit,perCategory} vs. {detail,rollup})
// counts as its "primary" dataset. Penalties exports the detail rows only —
// the rollup is a derived aggregate of those same rows.
const EXPORT_CONFIG = {
  'rental-history': { columns: RENTAL_HISTORY_COLUMNS, getRows: (data) => data },
  utilization: { columns: UTILIZATION_COLUMNS, getRows: (data) => data.perUnit },
  deposits: { columns: DEPOSIT_COLUMNS, getRows: (data) => data },
  maintenance: { columns: MAINTENANCE_COLUMNS, getRows: (data) => data.perUnit },
  penalties: { columns: PENALTY_DETAIL_COLUMNS, getRows: (data) => data.detail },
  revenue: { columns: REVENUE_COLUMNS, getRows: (data) => data },
};

export default function Reports() {
  const [searchParams, setSearchParams] = useSearchParams();
  const fallbackRange = useMemo(() => defaultDateRange(), []);

  const [activeTab] = useState(() => {
    const fromUrl = searchParams.get('tab');
    return TABS.some((t) => t.key === fromUrl) ? fromUrl : TABS[0].key;
  });
  const [tab, setTab] = useState(activeTab);

  const [applied, setApplied] = useState(() => ({
    start: searchParams.get('start') || fallbackRange.start,
    end: searchParams.get('end') || fallbackRange.end,
    customer: searchParams.get('customer') || '',
    category: searchParams.get('category') || '',
    unit: searchParams.get('unit') || '',
  }));
  const [draft, setDraft] = useState(applied);

  const [customers, setCustomers] = useState([]);
  const [categories, setCategories] = useState([]);
  const [units, setUnits] = useState([]);
  const [settings, setSettings] = useState(null);

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    // Filter-select dropdowns, not paginated tables — pageSize maxed out
    // (100, the server's clamp ceiling) so every option is offered.
    listCustomers(undefined, { pageSize: 100 })
      .then(({ rows }) => setCustomers(rows))
      .catch(() => setCustomers([]));
    listCategories().then(setCategories).catch(() => setCategories([]));
    listInventory({ pageSize: 100 })
      .then(({ rows }) => setUnits(rows))
      .catch(() => setUnits([]));
    // Shop identity for the print masthead only — GET /api/settings is open
    // to any authenticated user (Receipt.jsx relies on the same fact), and a
    // failed fetch just prints without a shop name rather than blocking.
    getSettings()
      .then(setSettings)
      .catch(() => setSettings(null));
  }, []);

  function syncSearchParams(nextTab, filters) {
    const next = new URLSearchParams();
    next.set('tab', nextTab);
    next.set('start', filters.start);
    next.set('end', filters.end);
    if (nextTab === 'rental-history') {
      if (filters.customer) next.set('customer', filters.customer);
      if (filters.category) next.set('category', filters.category);
      if (filters.unit) next.set('unit', filters.unit);
    }
    setSearchParams(next);
  }

  // Keep the URL in sync with the initial state on first render, so a
  // refresh with no interaction still round-trips the default range.
  useEffect(() => {
    syncSearchParams(tab, applied);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Monotonic request id — guards against a slow request (rental-history's
  // markOverdue flip makes it the heaviest of the five) landing after a
  // faster, later request already committed a different tab's data. Every
  // write below (data, error, and the loading flag) checks this id is still
  // the latest before touching state, so a stale response is discarded
  // instead of painting over a newer tab's render or crashing on a shape
  // mismatch.
  const requestIdRef = useRef(0);

  const load = useCallback(async (activeTabKey, filters) => {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setLoadError('');
    // Clear the previous tab's data immediately — its shape (array vs.
    // {perUnit,perCategory} vs. {detail,rollup}) doesn't match the
    // incoming tab's view until the new response lands.
    setData(null);
    try {
      const result = await FETCHERS[activeTabKey]({
        start: filters.start,
        end: filters.end,
        customer: filters.customer || undefined,
        category: filters.category || undefined,
        unit: filters.unit || undefined,
      });
      if (requestIdRef.current !== requestId) return; // superseded by a newer tab/filter change
      setData(result);
    } catch (err) {
      if (requestIdRef.current !== requestId) return;
      setLoadError(err instanceof ApiError ? err.message : 'Could not load this report. Please try again.');
    } finally {
      if (requestIdRef.current === requestId) setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(tab, applied);
  }, [load, tab, applied]);

  const rangeInvalid = Boolean(draft.start) && Boolean(draft.end) && draft.start > draft.end;
  const applyDisabled = !draft.start || !draft.end || rangeInvalid;

  function handleApply() {
    if (applyDisabled) return;
    setApplied(draft);
    syncSearchParams(tab, draft);
  }

  const exportRows = useMemo(() => {
    if (!data) return [];
    return EXPORT_CONFIG[tab].getRows(data);
  }, [data, tab]);
  const csvDisabled = loading || exportRows.length === 0;

  function handleDownloadCsv() {
    if (csvDisabled) return;
    const csv = toCsv(EXPORT_CONFIG[tab].columns, exportRows);
    downloadCsv(`${tab}-${localIsoDate(new Date())}.csv`, csv);
  }

  const printDisabled = loading || !data;

  function handlePrint() {
    if (printDisabled) return;
    window.print();
  }

  function handleTabChange(nextTab) {
    // Clear data in the same commit that switches the tab — otherwise React
    // can paint one frame with the new tab's view reading the previous
    // tab's (differently shaped) data before the load effect gets a chance
    // to null it out.
    setData(null);
    setTab(nextTab);
    syncSearchParams(nextTab, applied);
  }

  const customerOptions = customers.map((c) => ({ value: c.customer_id, label: `${c.last_name}, ${c.first_name}` }));
  const categoryOptions = categories.map((c) => ({ value: c.category_id, label: c.name }));
  const unitOptions = units.map((u) => ({
    value: u.inventory_id,
    label: `${u.serial_number} — ${u.brand ? `${u.brand} ` : ''}${u.model}`,
  }));

  const reportLabel = TABS.find((t) => t.key === tab)?.label ?? 'Report';
  const rangeSummary = `${formatDate(applied.start)} – ${formatDate(applied.end)}`;
  const scopeSummary =
    tab === 'rental-history'
      ? [
          applied.customer && `Customer: ${customerOptions.find((o) => String(o.value) === applied.customer)?.label ?? applied.customer}`,
          applied.category && `Category: ${categoryOptions.find((o) => String(o.value) === applied.category)?.label ?? applied.category}`,
          applied.unit && `Unit: ${unitOptions.find((o) => String(o.value) === applied.unit)?.label ?? applied.unit}`,
        ]
          .filter(Boolean)
          .join(' · ') || 'All customers, categories, and units'
      : '';

  return (
    <div className="flex flex-col gap-5">
      <div className="no-print">
        <h1 className="text-lg font-semibold text-gray-900">Reports</h1>
        <p className="mt-0.5 text-sm text-gray-500">Rental, utilization, deposit, maintenance, and penalty activity.</p>
      </div>

      <div role="tablist" className="no-print flex flex-wrap gap-1 border-b border-gray-200">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => handleTabChange(t.key)}
            className={`rounded-t-md px-3 py-2 text-sm font-medium transition-colors ${
              tab === t.key ? 'border-b-2 border-accent-600 text-accent-700' : 'text-gray-500 hover:text-gray-800'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="no-print flex flex-col gap-3 rounded-lg border border-gray-200 bg-white p-4 shadow-card sm:flex-row sm:flex-wrap sm:items-end">
        <div className="w-full sm:w-44">
          <Field label="Start date" required>
            <TextInput type="date" value={draft.start} max={todayIso()} onChange={(e) => setDraft((d) => ({ ...d, start: e.target.value }))} />
          </Field>
        </div>
        <div className="w-full sm:w-44">
          <Field label="End date" required>
            <TextInput type="date" value={draft.end} max={todayIso()} onChange={(e) => setDraft((d) => ({ ...d, end: e.target.value }))} />
          </Field>
        </div>

        {tab === 'rental-history' && (
          <>
            <div className="w-full sm:w-48">
              <Field label="Customer">
                <Select
                  options={customerOptions}
                  placeholder="All customers"
                  value={draft.customer}
                  onChange={(e) => setDraft((d) => ({ ...d, customer: e.target.value }))}
                />
              </Field>
            </div>
            <div className="w-full sm:w-48">
              <Field label="Category">
                <Select
                  options={categoryOptions}
                  placeholder="All categories"
                  value={draft.category}
                  onChange={(e) => setDraft((d) => ({ ...d, category: e.target.value }))}
                />
              </Field>
            </div>
            <div className="w-full sm:w-48">
              <Field label="Unit">
                <Select
                  options={unitOptions}
                  placeholder="All units"
                  value={draft.unit}
                  onChange={(e) => setDraft((d) => ({ ...d, unit: e.target.value }))}
                />
              </Field>
            </div>
          </>
        )}

        <Button variant="primary" onClick={handleApply} disabled={applyDisabled}>
          Apply
        </Button>

        <Button variant="secondary" onClick={handleDownloadCsv} disabled={csvDisabled}>
          Download CSV
        </Button>

        <Button
          variant="secondary"
          onClick={handlePrint}
          disabled={printDisabled}
          title='In the print dialog, choose "Save as PDF" as the destination.'
        >
          Print · Save as PDF
        </Button>

        {rangeInvalid && (
          <p role="alert" className="w-full text-sm text-red-600">
            Start date must be on or before end date.
          </p>
        )}

        {/* Browsers give no way to pre-select the PDF destination — this is
            the only way to point the user at the right dropdown item. */}
        <p className="w-full text-xs text-gray-500">
          Tip: in the print dialog, choose &quot;Save as PDF&quot; as the destination to save this report as a PDF.
        </p>
      </div>

      {loadError && (
        <div role="alert" className="no-print rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
          {loadError}
        </div>
      )}

      {loading ? (
        <div className="no-print flex justify-center py-16">
          <Spinner size="lg" />
        </div>
      ) : (
        data && (
          <div className="print-page flex flex-col gap-5">
            <PrintHeader settings={settings} reportLabel={reportLabel} rangeSummary={rangeSummary} scopeSummary={scopeSummary} />
            {tab === 'rental-history' && <RentalHistoryView rows={data} />}
            {tab === 'utilization' && <UtilizationView data={data} />}
            {tab === 'deposits' && <DepositSummaryView rows={data} />}
            {tab === 'maintenance' && <MaintenanceCostView data={data} />}
            {tab === 'penalties' && <PenaltyCollectionView data={data} />}
            {tab === 'revenue' && <RevenueView rows={data} start={applied.start} end={applied.end} />}
          </div>
        )
      )}
    </div>
  );
}
