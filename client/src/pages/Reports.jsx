import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ResponsiveContainer, BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from 'recharts';
import { rentalHistory, equipmentPerformance, recovery, revenueByPeriod } from '../api/reports.js';
import { listCustomers } from '../api/customers.js';
import { listCategories } from '../api/categories.js';
import { listInventory } from '../api/inventory.js';
import { getSettings } from '../api/settings.js';
import { ApiError } from '../api/client.js';
import { formatMoney, formatAmount, formatDate, todayIso } from '../lib/format.js';
import { rentalDisplayStatus } from '../lib/settlement.js';
import { useToast } from '../context/ToastContext.jsx';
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
  { key: 'equipment', label: 'Equipment Performance' },
  { key: 'penalties', label: 'Penalties' },
  { key: 'revenue', label: 'Revenue' },
];

// The six-tab layout these four replaced left bookmarks and printed URLs
// pointing at keys that no longer exist. An unknown key falls back to the
// first tab, so without this map an old `?tab=maintenance` link would open
// Rental History and look like it had simply loaded — wrong data, no error.
const LEGACY_TAB_KEYS = {
  utilization: 'equipment',
  maintenance: 'equipment',
  // Deposits folded into Rental History (a per-rental Deposit column + a
  // deposit-status filter), so its old tab is gone — bookmarks land there.
  // The old combined 'recovery' tab keeps its surviving half, Penalties.
  deposits: 'rental-history',
  recovery: 'penalties',
};

function resolveTabKey(key) {
  if (TABS.some((t) => t.key === key)) return key;
  return LEGACY_TAB_KEYS[key] ?? TABS[0].key;
}

const GRANULARITIES = [
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
  { value: 'year', label: 'Year' },
];

const GRANULARITY_KEYS = GRANULARITIES.map((g) => g.value);

// Deposit-status filter options for the Rental History tab. Mirrors
// shared/enums.js depositStatus (ADR-0004) / the Deposits.status ENUM; the
// server 400s on any other value, so this list must stay in step with it.
const DEPOSIT_STATUSES = ['Held', 'Full Refund', 'Partial Refund', 'Forfeited'];

const FETCHERS = {
  'rental-history': ({ start, end, customer, category, unit, deposit }) => rentalHistory({ start, end, customer, category, unit, deposit }),
  equipment: ({ start, end }) => equipmentPerformance({ start, end }),
  // Deposits now live on the Rental History tab; only the penalty half of the
  // old recovery response still gets its own tab.
  penalties: ({ start, end }) => recovery({ start, end }),
  revenue: ({ start, end, granularity }) => revenueByPeriod({ start, end, granularity }),
};

function localIsoDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// Download filename: SHOP_REPORT_DATE, e.g. GGF_RENTALS_Rental_History_2026-07-20.
// Every run of non-alphanumerics collapses to one underscore so a shop name or
// report label with spaces, punctuation, or an accent can't produce a name the
// OS rejects; the shop half is upper-cased to read as the identifying prefix.
// Shared by both downloads so the CSV and PDF of one report sit together when
// sorted, and both fall back to 'REPORT' if the settings fetch failed.
function slug(text, { upper = false } = {}) {
  const cleaned = String(text || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '') // strip diacritics NFKD split off (é -> e)
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return upper ? cleaned.toUpperCase() : cleaned;
}

function reportFilename(shopName, reportLabel, ext) {
  const shop = slug(shopName, { upper: true }) || 'REPORT';
  const label = slug(reportLabel) || 'Report';
  return `${shop}_${label}_${localIsoDate(new Date())}.${ext}`;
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

// Snaps a local Date back to the first day of the period containing it,
// mirroring the SQL bucket expressions in db/reports.js exactly (ISO weeks
// start Monday; getDay() is 0 on Sunday, so (getDay()+6)%7 is 0 on Monday).
// Mutates in place, like the cursor walking below.
function snapToPeriodStart(date, granularity) {
  if (granularity === 'week') {
    date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  } else if (granularity === 'month') {
    date.setDate(1);
  } else if (granularity === 'year') {
    date.setMonth(0, 1);
  }
  return date;
}

function advancePeriod(date, granularity) {
  if (granularity === 'week') date.setDate(date.getDate() + 7);
  else if (granularity === 'month') date.setMonth(date.getMonth() + 1);
  else if (granularity === 'year') date.setFullYear(date.getFullYear() + 1);
  else date.setDate(date.getDate() + 1);
  return date;
}

// The server only returns periods that actually had revenue — fills every
// other period in the applied [start, end] range with zero so the chart shows
// the real span the user picked instead of a sparse, misleadingly-short one.
//
// The cursor starts at the period CONTAINING start, not at start itself. A
// range beginning Jan 15 at month granularity gets back a bucket stamped
// Jan 1 (holding Jan 15-31's revenue, correctly bounded by the query's
// WHERE). Walking from Jan 15 would generate no Jan 1 slot, so that bucket
// would find no home and its revenue would vanish from the chart with no
// gap and no error — real money simply absent from the picture. Same at the
// tail: the final bucket is usually partial, and is shown as such.
function fillPeriodRange(rows, start, end, granularity) {
  const byPeriod = new Map(rows.map((row) => [row.period, Number(row.revenue)]));
  const periods = [];
  const cursor = snapToPeriodStart(parseIsoLocal(start), granularity);
  const endDate = parseIsoLocal(end);
  while (cursor <= endDate) {
    const iso = localIsoDate(cursor);
    periods.push({ period: iso, revenue: byPeriod.get(iso) ?? 0 });
    advancePeriod(cursor, granularity);
  }
  return periods;
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Every bucket arrives as a start-of-period YYYY-MM-DD, so the label is a
// pure function of the granularity that produced it. Parsed on the local
// calendar for the same reason everything else here is (never `new Date(iso)`).
function formatPeriod(iso, granularity) {
  if (!iso) return '';
  const d = parseIsoLocal(iso);
  if (granularity === 'year') return String(d.getFullYear());
  if (granularity === 'month') return `${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`;
  if (granularity === 'week') return `Week of ${formatDate(iso)}`;
  return formatDate(iso);
}

// Axis labels drop the year to stay legible at an angle; the table and CSV
// keep it. Weeks lose the "Week of " prefix on the axis for the same reason.
function formatPeriodTick(iso, granularity) {
  if (granularity === 'year') return formatPeriod(iso, granularity);
  if (granularity === 'month') return MONTH_NAMES[parseIsoLocal(iso).getMonth()];
  return formatDate(iso).replace(/, \d{4}$/, '');
}

const PERIOD_HEADERS = { day: 'Day', week: 'Week of', month: 'Month', year: 'Year' };
const CHART_TITLES = { day: 'Daily revenue', week: 'Weekly revenue', month: 'Monthly revenue', year: 'Yearly revenue' };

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

function ChartTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-gray-200 bg-white px-3 py-2 text-sm shadow-panel">
      <p className="font-medium text-gray-900">{label}</p>
      {payload.map((entry) => (
        <p key={entry.dataKey} className="text-gray-600">
          {entry.name}: <span className="font-semibold text-gray-900">{formatMoney(entry.value)}</span>
        </p>
      ))}
    </div>
  );
}

// One bar chart shape shared by every money report on this page so they read
// as one visual system: accent-hued bars, thin and capped, recessive
// gridlines, a hover tooltip carrying exact values.
//
// Recharts measures itself via ResponsiveContainer + ResizeObserver, which
// print/PDF output does not reliably re-run — the safe printed record of
// this same data is a plain table, not the chart. So the chart is print:hidden
// and a compact table (screen-hidden, print-only) stands in for it on paper;
// the two together mean the rollup is guaranteed to appear on both the screen
// and the printed page, just in different forms. THE FALLBACK TABLE MUST
// CARRY ONE COLUMN PER SERIES: a two-series chart backed by a one-column
// fallback prints as a report that quietly omits half its data.
//
// `series` defaults to a single accent-hued bar over `yKey`/`valueLabel`, so
// the single-measure callers keep their original markup. Pass an explicit
// series array for a grouped chart; a legend appears only when there is more
// than one, since a legend for one series is noise.
// xTickFormatter/tickInterval/angle/xAxisHeight/xHeader/xCellFormatter all
// default to the original category-axis behavior (every label, angled -30°,
// headed "Category"). Revenue's time axis overrides them the same way
// Dashboard.jsx's own revenue chart already thins ticks — same formula, so
// the two charts read as one system.
const SERIES_FILLS = ['#2955c7', '#c2410c'];

function CategoryChart({
  title,
  data,
  xKey,
  yKey,
  valueLabel,
  series,
  chartType = 'bar',
  xTickFormatter,
  tickInterval = 0,
  angle = -30,
  xAxisHeight = 48,
  xHeader = 'Category',
  xCellFormatter = (v) => v,
  footnote,
}) {
  const bars = series ?? [{ key: yKey, label: valueLabel, fill: SERIES_FILLS[0] }];
  const chartData = data.map((row) => {
    const next = { ...row };
    bars.forEach((b) => {
      next[b.key] = Number(row[b.key]) || 0;
    });
    return next;
  });
  // Bars compare discrete categories (equipment per category); a line traces a
  // continuous time series (revenue per period) so a run of periods reads as a
  // trend, not a row of skewed columns. Axes, grid, tooltip, legend, and the
  // print-only fallback table are identical either way — only the marks differ.
  const isLine = chartType === 'line';
  const ChartRoot = isLine ? LineChart : BarChart;
  return (
    <div className="rounded-lg border border-gray-200 bg-white p-4 shadow-card print:border-none print:p-0 print:shadow-none">
      <h3 className="mb-3 text-sm font-semibold text-gray-900">{title}</h3>
      <div className="print:hidden">
        <ResponsiveContainer width="100%" height={280}>
          <ChartRoot data={chartData} margin={{ top: 4, right: 8, left: 0, bottom: 24 }}>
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
            <Tooltip content={<ChartTooltip />} cursor={isLine ? { stroke: '#cbd5e1' } : { fill: '#f1f5f9' }} />
            {bars.length > 1 && <Legend wrapperStyle={{ fontSize: 12 }} />}
            {bars.map((b, i) =>
              isLine ? (
                <Line
                  key={b.key}
                  type="monotone"
                  dataKey={b.key}
                  name={b.label}
                  stroke={b.fill ?? SERIES_FILLS[i % SERIES_FILLS.length]}
                  strokeWidth={2}
                  dot={{ r: 3 }}
                  activeDot={{ r: 5 }}
                />
              ) : (
                <Bar
                  key={b.key}
                  dataKey={b.key}
                  name={b.label}
                  fill={b.fill ?? SERIES_FILLS[i % SERIES_FILLS.length]}
                  radius={[4, 4, 0, 0]}
                  maxBarSize={24}
                />
              ),
            )}
          </ChartRoot>
        </ResponsiveContainer>
      </div>
      <table className="hidden w-full border-collapse text-sm print:table">
        <thead>
          <tr className="border-b-2 border-gray-300 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
            <th className="py-1 pr-2">{xHeader}</th>
            {bars.map((b) => (
              <th key={b.key} className="py-1 pl-2 text-right">
                {b.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.map((row) => (
            <tr key={row[xKey]} className="border-b border-gray-100">
              <td className="py-1 pr-2">{xCellFormatter(row[xKey])}</td>
              {bars.map((b) => (
                <td key={b.key} className="py-1 pl-2 text-right">
                  {formatMoney(row[b.key])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {footnote && <p className="mt-3 text-xs text-gray-500">{footnote}</p>}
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
// like a report of 10. The same reasoning already shapes CategoryChart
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

// Column lists double as the export spec for both downloads. `toCsv` reads
// only key/header and takes the RAW value, which is what a spreadsheet wants
// ('1200.00' sums; '₱1,200.00' does not). The PDF wants the formatted value,
// but `render` returns JSX and cannot be reused there — so a column that
// formats carries a `pdf(row)` returning plain text alongside it.
//
// Money drops the ₱ in the PDF: jsPDF's built-in fonts are Latin-1 and would
// silently drop the whole string (see lib/pdf.js), and the generated document
// states the unit once in its masthead instead.
const pdfMoney = (key) => (row) => formatAmount(row[key]);
const pdfDate = (key) => (row) => formatDate(row[key]);
const pdfId = (key) => (row) => `#${row[key]}`;

const RENTAL_HISTORY_COLUMNS = [
  { key: 'rental_id', header: 'Rental', width: COL.id, render: (row) => <span className="font-medium text-gray-900">#{row.rental_id}</span>, pdf: pdfId('rental_id') },
  { key: 'customer_name', header: 'Customer' },
  { key: 'staff_name', header: 'Staff' },
  { key: 'rental_date', header: 'Rental date', width: COL.date, render: (row) => formatDate(row.rental_date), pdf: pdfDate('rental_date') },
  { key: 'expected_return_date', header: 'Expected return', width: COL.date, render: (row) => formatDate(row.expected_return_date), pdf: pdfDate('expected_return_date') },
  { key: 'actual_return_date', header: 'Actual return', width: COL.date, render: (row) => formatDate(row.actual_return_date), pdf: pdfDate('actual_return_date') },
  { key: 'expected_duration_days', header: 'Days', align: 'center', width: COL.count },
  // A closed rental shows its derived settlement word (Completed / Unsettled /
  // Balance owed), not the stored 'Returned' — one vocabulary with every other
  // rental-status surface (lib/settlement.js). The PDF/CSV exports carry the
  // same derived word (pdf/csv overrides), so a downloaded report never
  // reintroduces 'Returned' the screen no longer shows.
  {
    key: 'status',
    header: 'Status',
    width: COL.status,
    render: (row) => <StatusBadge value={rentalDisplayStatus(row)} />,
    pdf: (row) => rentalDisplayStatus(row),
    csv: (row) => rentalDisplayStatus(row),
  },
  { key: 'total_amount', header: 'Subtotal', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.total_amount} />, pdf: pdfMoney('total_amount') },
  { key: 'deposit_status', header: 'Deposit status', width: COL.status, render: (row) => statusOrDash(row.deposit_status) },
  { key: 'deposit_amount', header: 'Deposit', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.deposit_amount} />, pdf: pdfMoney('deposit_amount') },
  { key: 'deposit_refund_amount', header: 'Refunded', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.deposit_refund_amount} />, pdf: pdfMoney('deposit_refund_amount') },
];

function RentalHistoryView({ rows }) {
  if (rows.length === 0) {
    return <EmptyState title="No rentals in this range" message="Adjust the filters and try again." />;
  }
  return <PaginatedTable columns={RENTAL_HISTORY_COLUMNS} rows={rows} rowKey="rental_id" />;
}

// The two measures are windowed on different clocks — revenue on the rental
// date, maintenance on the completion date — but the headers stay short
// ('Revenue' / 'Maintenance') and the note under the table carries the basis
// caveat in full. 'Net' names its own formula so a reader sees how it's derived.
const EQUIPMENT_COLUMNS = [
  { key: 'serial_number', header: 'Serial #', width: COL.serial },
  { key: 'model', header: 'Model' },
  { key: 'category', header: 'Category' },
  { key: 'times_rented', header: 'Times rented', align: 'center', width: COL.count },
  { key: 'revenue', header: 'Revenue', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.revenue} />, pdf: pdfMoney('revenue') },
  { key: 'log_count', header: 'Repairs', align: 'center', width: COL.count },
  { key: 'total_cost', header: 'Maintenance', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.total_cost} />, pdf: pdfMoney('total_cost') },
  { key: 'net', header: 'Net', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.net} />, pdf: pdfMoney('net') },
];

// The per-category rollup the chart draws. On paper the chart is hidden and a
// table stands in for it, so the PDF carries the same substitution.
const EQUIPMENT_CATEGORY_COLUMNS = [
  { key: 'category', header: 'Category' },
  { key: 'times_rented', header: 'Times rented', align: 'center' },
  { key: 'revenue', header: 'Revenue', align: 'right', pdf: pdfMoney('revenue') },
  { key: 'total_cost', header: 'Maintenance', align: 'right', pdf: pdfMoney('total_cost') },
  { key: 'net', header: 'Net', align: 'right', pdf: pdfMoney('net') },
];

const EQUIPMENT_BASIS_NOTE =
  'Revenue counts rentals that started in the selected date range; maintenance counts repairs completed in it. Net = Revenue − Maintenance. Because a repair finished in range may belong to an earlier rental, Net is a keep-or-sell signal rather than a per-rental profit.';

function EquipmentPerformanceView({ data }) {
  const { perUnit, perCategory } = data;
  if (perUnit.length === 0 && perCategory.length === 0) {
    return <EmptyState title="No equipment activity in this range" message="Adjust the filters and try again." />;
  }
  return (
    <div className="flex flex-col gap-5">
      {perCategory.length > 0 && (
        <CategoryChart
          title="Revenue and maintenance per category"
          data={perCategory}
          xKey="category"
          series={[
            { key: 'revenue', label: 'Revenue' },
            { key: 'total_cost', label: 'Maintenance' },
          ]}
        />
      )}
      <div className="flex flex-col gap-2">
        <PaginatedTable columns={EQUIPMENT_COLUMNS} rows={perUnit} rowKey="serial_number" emptyMessage="No units in this range." />
        <p className="text-xs text-gray-500">{EQUIPMENT_BASIS_NOTE}</p>
      </div>
    </div>
  );
}


const PENALTY_ROLLUP_COLUMNS = [
  { key: 'status', header: 'Status', width: COL.status, render: (row) => <StatusBadge value={row.status} /> },
  { key: 'resolution_method', header: 'Resolution method', render: (row) => dash(row.resolution_method) },
  { key: 'penalty_count', header: 'Count', align: 'center', width: COL.count },
  { key: 'total_penalty_amount', header: 'Total amount', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.total_penalty_amount} />, pdf: pdfMoney('total_penalty_amount') },
];

// Schema declaration order for the two ENUMs the rollup groups on. The SQL
// rollup this replaced ordered by `status, resolution_method`, and MySQL
// sorts an ENUM by DECLARATION order, not alphabetically — the two happen to
// coincide for today's values, which is exactly why this is pinned rather
// than left to localeCompare: adding 'Disputed' to the enum would silently
// reorder every printed report against its SQL-era predecessor.
const PENALTY_STATUS_ORDER = ['Pending', 'Resolved', 'Waived'];
const RESOLUTION_METHOD_ORDER = ['Deposit Deduction', 'Separate Payment'];

// NULL ranks first, matching MySQL's ASC ordering (an unresolved penalty's
// method is genuinely absent, and that group led the SQL-era table). Unknown
// non-null values rank last rather than first, so a value this constant has
// not caught up with is visible at the bottom instead of silently leading.
function enumRank(value, order) {
  if (value === null || value === undefined) return -1;
  const i = order.indexOf(value);
  return i === -1 ? order.length : i;
}

/**
 * Rebuilds the by-status-and-method rollup from the detail rows.
 *
 * This was a second SQL query until it was deleted: every row it returned
 * was a strict aggregate of the detail rows fetched in the same request.
 *
 * A NULL resolution_method is a REAL group — an assessed penalty nobody has
 * resolved yet — so it is keyed on its own rather than being treated as
 * falsy and folded away. MySQL sorts NULL first in an ASC ORDER BY, which
 * enumRank reproduces by ranking null at -1.
 *
 * The `|` in the composite key is safe because both grouped columns are
 * ENUMs and neither declares a value containing one; it is only a separator,
 * never parsed back out.
 */
function rollupPenalties(detail) {
  const groups = new Map();
  detail.forEach((row) => {
    const method = row.resolution_method ?? null;
    const key = `${row.status}|${method ?? ''}`;
    const existing = groups.get(key);
    if (existing) {
      existing.penalty_count += 1;
      existing.total_penalty_amount += Number(row.penalty_amount) || 0;
      return;
    }
    groups.set(key, {
      _rollup_key: key,
      status: row.status,
      resolution_method: method,
      penalty_count: 1,
      total_penalty_amount: Number(row.penalty_amount) || 0,
    });
  });
  return [...groups.values()].sort(
    (a, b) =>
      enumRank(a.status, PENALTY_STATUS_ORDER) - enumRank(b.status, PENALTY_STATUS_ORDER) ||
      enumRank(a.resolution_method, RESOLUTION_METHOD_ORDER) - enumRank(b.resolution_method, RESOLUTION_METHOD_ORDER),
  );
}

// Exported by CSV as the tab's primary dataset — the rollup is a derived
// aggregate view of the same rows, so exporting the detail keeps one number
// per line item instead of a pre-summed one.
const PENALTY_DETAIL_COLUMNS = [
  { key: 'penalty_id', header: 'Penalty', width: COL.id, render: (row) => <span className="font-medium text-gray-900">#{row.penalty_id}</span>, pdf: pdfId('penalty_id') },
  { key: 'rental_id', header: 'Rental', width: COL.id, render: (row) => `#${row.rental_id}`, pdf: pdfId('rental_id') },
  { key: 'customer_name', header: 'Customer' },
  // Matches the Penalties page: 'Days late' fits COL.days on one line; no
  // red highlight here — report tables are print-oriented, plain values only.
  { key: 'days_overdue', header: 'Days late', align: 'center', width: COL.days },
  { key: 'daily_penalty_rate', header: 'Daily rate', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.daily_penalty_rate} />, pdf: pdfMoney('daily_penalty_rate') },
  { key: 'penalty_amount', header: 'Amount', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.penalty_amount} />, pdf: pdfMoney('penalty_amount') },
  { key: 'status', header: 'Status', width: COL.status, render: (row) => <StatusBadge value={row.status} /> },
  { key: 'resolution_method', header: 'Method', render: (row) => dash(row.resolution_method) },
  { key: 'assessed_at', header: 'Assessed', width: COL.date, render: (row) => formatDate(row.assessed_at), pdf: pdfDate('assessed_at') },
];

function PenaltySection({ detail }) {
  // rollupPenalties already assigns each group a stable `_rollup_key` — the
  // rollup has no natural single-column key, since its identity is
  // status + resolution_method and Table keys rows by one field.
  const rollup = useMemo(() => rollupPenalties(detail), [detail]);

  if (detail.length === 0) {
    return <EmptyState title="No penalties in this range" message="No late penalties were assessed in this range." />;
  }

  const totalCount = detail.length;
  const totalAmount = detail.reduce((sum, row) => sum + Number(row.penalty_amount), 0);
  const byStatus = new Map();
  rollup.forEach((row) => {
    byStatus.set(row.status, (byStatus.get(row.status) ?? 0) + row.penalty_count);
  });

  // 2 headline totals + one tile per status present (1–3) = 3–5 tiles. Give the
  // row exactly that many columns on desktop so a full row never spills a lone
  // tile onto a second line — the old fixed 4-col grid stranded the 5th.
  const statusEntries = [...byStatus.entries()];
  const LG_TILE_COLS = { 3: 'lg:grid-cols-3', 4: 'lg:grid-cols-4', 5: 'lg:grid-cols-5' };
  const tileColsClass = LG_TILE_COLS[2 + statusEntries.length] ?? 'lg:grid-cols-5';

  return (
    <div className="flex flex-col gap-5">
      <div className={`grid grid-cols-2 gap-4 sm:grid-cols-3 ${tileColsClass}`}>
        <StatTile label="Total penalties" value={totalCount} />
        <StatTile label="Total amount" value={formatMoney(totalAmount)} />
        {statusEntries.map(([status, count]) => (
          <StatTile key={status} label={status} value={count} />
        ))}
      </div>
      <div>
        <h4 className="mb-2 text-sm font-medium text-gray-700">By status &amp; resolution</h4>
        <Table columns={PENALTY_ROLLUP_COLUMNS} rows={rollup} rowKey="_rollup_key" emptyMessage="No penalties in this range." />
      </div>
      <div>
        <h4 className="mb-2 text-sm font-medium text-gray-700">Detail</h4>
        <PaginatedTable columns={PENALTY_DETAIL_COLUMNS} rows={detail} rowKey="penalty_id" emptyMessage="No penalties in this range." />
      </div>
    </div>
  );
}

// Deposits and penalties once shared a 'recovery' tab. Deposits are 1:1 with a
// rental and on the same clock (rental date), so they folded into the Rental
// History tab as a per-rental Deposit column + a deposit-status filter — no
// value in a parallel per-deposit list that just points back at rentals.
// Penalties run on their own clock (date assessed) and keep this dedicated tab.
function PenaltiesView({ data }) {
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h3 className="text-sm font-semibold text-gray-900">Penalties</h3>
        <p className="text-xs text-gray-500">Late penalties assessed in this range.</p>
      </div>
      <PenaltySection detail={data.penalties} />
    </section>
  );
}

// A function of granularity rather than a constant, because the header is the
// only thing telling a reader whether a row is a day or a year — and this
// same array is the CSV export spec, so a stale header would ship a file
// labelled "Day" full of months.
function revenueColumns(granularity) {
  return [
    {
      key: 'period',
      header: PERIOD_HEADERS[granularity] ?? 'Period',
      width: COL.date,
      render: (row) => formatPeriod(row.period, granularity),
      pdf: (row) => formatPeriod(row.period, granularity),
    },
    { key: 'revenue', header: 'Revenue', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.revenue} />, pdf: pdfMoney('revenue') },
  ];
}

// The chart zero-fills the whole applied range (so a quiet stretch reads as a
// flat line, not a missing one); the table below it lists periods-with-data
// only — the server's rows are already exactly that set, no filtering here.
//
// The leading and trailing buckets of a range are routinely partial (a range
// starting Jan 15 at month granularity opens with a Jan bucket holding only
// Jan 15-31), which the note under the chart states rather than leaving a
// short bar to read as a bad month.
function RevenueView({ rows, start, end, granularity }) {
  const periods = useMemo(() => fillPeriodRange(rows, start, end, granularity), [rows, start, end, granularity]);
  const columns = useMemo(() => revenueColumns(granularity), [granularity]);
  // Sum the raw server rows (periods-with-data), matching what the table lists;
  // the chart's zero-filled buckets add nothing to a total.
  const totalRevenue = useMemo(() => rows.reduce((sum, row) => sum + (Number(row.revenue) || 0), 0), [rows]);
  return (
    <div className="flex flex-col gap-5">
      <CategoryChart
        title={CHART_TITLES[granularity] ?? 'Revenue'}
        data={periods}
        xKey="period"
        yKey="revenue"
        valueLabel="Revenue"
        chartType="line"
        xHeader={PERIOD_HEADERS[granularity] ?? 'Period'}
        xCellFormatter={(v) => formatPeriod(v, granularity)}
        xTickFormatter={(v) => formatPeriodTick(v, granularity)}
        tickInterval={Math.max(0, Math.ceil(periods.length / 6) - 1)}
        angle={0}
        xAxisHeight={32}
        footnote={
          granularity === 'day'
            ? undefined
            : 'The first and last periods cover only the part of their span that falls inside the selected dates.'
        }
      />
      <div className="flex flex-col gap-2">
        <PaginatedTable columns={columns} rows={rows} rowKey="period" emptyMessage="No revenue in this range." />
        {rows.length > 0 && (
          <div className="flex items-baseline justify-between border-t border-gray-200 px-4 pt-3 text-sm">
            <span className="font-semibold uppercase tracking-wide text-gray-500">Total</span>
            <span className="font-semibold text-gray-900">{formatMoney(totalRevenue)}</span>
          </div>
        )}
      </div>
    </div>
  );
}

// Per-tab CSV export spec: which columns and which slice of the tab's
// response shape (plain array vs. {perUnit,perCategory} vs.
// {deposits,penalties}) counts as its "primary" dataset.
//
// `columns` is a function of the filters, not a constant, because revenue's
// header depends on the chosen granularity. Penalties exports its per-penalty
// detail — the finest grain on the tab. (Deposits export via Rental History
// now, which carries the per-rental deposit columns.)
const EXPORT_CONFIG = {
  'rental-history': { columns: () => RENTAL_HISTORY_COLUMNS, getRows: (data) => data },
  equipment: { columns: () => EQUIPMENT_COLUMNS, getRows: (data) => data.perUnit },
  penalties: { columns: () => PENALTY_DETAIL_COLUMNS, getRows: (data) => data.penalties },
  revenue: { columns: (filters) => revenueColumns(filters.granularity), getRows: (data) => data },
};

/**
 * The PDF's table-by-table contents for a tab.
 *
 * Unlike the CSV — one file, one dataset — the PDF is the whole report, so a
 * tab contributes every table it shows. Where the screen shows a chart the
 * PDF gets that chart's underlying rollup as a table, which is the same
 * substitution the print stylesheet already makes (the chart is print:hidden
 * with a table standing in for it), so paper and PDF agree.
 *
 * Every section takes ALL its rows, never the page on screen: pagination is a
 * reading aid, and a report that is complete only when you happened to be on
 * the last page is one that is silently short the rest of the time.
 */
function pdfSectionsFor(tab, data, filters) {
  if (tab === 'rental-history') {
    return [{ columns: RENTAL_HISTORY_COLUMNS, rows: data }];
  }
  if (tab === 'equipment') {
    return [
      { title: 'By category', columns: EQUIPMENT_CATEGORY_COLUMNS, rows: data.perCategory },
      { title: 'By unit', columns: EQUIPMENT_COLUMNS, rows: data.perUnit, footnote: EQUIPMENT_BASIS_NOTE },
    ];
  }
  if (tab === 'penalties') {
    return [
      {
        title: 'Penalties by status & resolution',
        subtitle: 'Late penalties assessed in this range.',
        columns: PENALTY_ROLLUP_COLUMNS,
        rows: rollupPenalties(data.penalties),
      },
      { title: 'Penalty detail', columns: PENALTY_DETAIL_COLUMNS, rows: data.penalties },
    ];
  }
  return [
    {
      columns: revenueColumns(filters.granularity),
      rows: data,
      footnote:
        filters.granularity === 'day'
          ? undefined
          : 'The first and last rows cover only the part of their period that falls inside the selected dates.',
    },
  ];
}

export default function Reports() {
  const [searchParams, setSearchParams] = useSearchParams();
  const fallbackRange = useMemo(() => defaultDateRange(), []);

  const [activeTab] = useState(() => resolveTabKey(searchParams.get('tab')));
  const [tab, setTab] = useState(activeTab);

  const [applied, setApplied] = useState(() => {
    const fromUrl = searchParams.get('granularity');
    const statusFromUrl = searchParams.get('status');
    return {
      start: searchParams.get('start') || fallbackRange.start,
      end: searchParams.get('end') || fallbackRange.end,
      customer: searchParams.get('customer') || '',
      category: searchParams.get('category') || '',
      unit: searchParams.get('unit') || '',
      deposit: searchParams.get('deposit') || '',
      // Penalty-status filter (Penalties tab), whitelisted like granularity so a
      // hand-edited URL can't leave a bogus value stuck in the control.
      penaltyStatus: PENALTY_STATUS_ORDER.includes(statusFromUrl) ? statusFromUrl : '',
      // Same whitelist-or-fallback treatment the tab key gets: an unknown
      // value in a hand-edited URL must not reach the server as a 400.
      granularity: GRANULARITY_KEYS.includes(fromUrl) ? fromUrl : 'day',
    };
  });
  const [draft, setDraft] = useState(applied);

  const [customers, setCustomers] = useState([]);
  const [categories, setCategories] = useState([]);
  const [units, setUnits] = useState([]);
  const [settings, setSettings] = useState(null);

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const { showToast } = useToast();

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
      if (filters.deposit) next.set('deposit', filters.deposit);
    }
    // The Equipment tab reuses the same category filter (client-side here); the
    // Penalties tab has its own status filter.
    if (nextTab === 'equipment' && filters.category) next.set('category', filters.category);
    if (nextTab === 'penalties' && filters.penaltyStatus) next.set('status', filters.penaltyStatus);
    // Only on revenue, and only when it isn't the default — the dashboard
    // deep-links here with a bare range, and a URL that grows a redundant
    // `granularity=day` on arrival makes that link look like it was rewritten.
    if (nextTab === 'revenue' && filters.granularity !== 'day') {
      next.set('granularity', filters.granularity);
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
        deposit: filters.deposit || undefined,
        granularity: filters.granularity,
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

  // The Equipment (category) and Penalties (status) filters are applied
  // client-side: both reports fetch their full set and paginate in the browser,
  // so narrowing them is a view concern, not a re-fetch. One derived
  // `filteredData` up here keeps the on-screen tables, the CSV, and the PDF all
  // reading the same rows — a filter that only touched the view would silently
  // export the unfiltered set.
  const appliedCategoryName = useMemo(() => {
    if (!applied.category) return '';
    const match = categories.find((c) => String(c.category_id) === String(applied.category));
    return match ? match.name : '';
  }, [applied.category, categories]);

  const filteredData = useMemo(() => {
    if (!data) return data;
    if (tab === 'equipment' && appliedCategoryName) {
      return {
        perUnit: data.perUnit.filter((r) => r.category === appliedCategoryName),
        perCategory: data.perCategory.filter((r) => r.category === appliedCategoryName),
      };
    }
    if (tab === 'penalties' && applied.penaltyStatus) {
      return { ...data, penalties: data.penalties.filter((r) => r.status === applied.penaltyStatus) };
    }
    return data;
  }, [data, tab, appliedCategoryName, applied.penaltyStatus]);

  const exportRows = useMemo(() => {
    if (!filteredData) return [];
    return EXPORT_CONFIG[tab].getRows(filteredData);
  }, [filteredData, tab]);
  const csvDisabled = loading || exportRows.length === 0;

  function handleDownloadCsv() {
    if (csvDisabled) return;
    const csv = toCsv(EXPORT_CONFIG[tab].columns(applied), exportRows);
    downloadCsv(reportFilename(settings?.shop_name || 'Rental Shop', reportLabel, 'csv'), csv);
  }

  const printDisabled = loading || !data;

  // Hands the on-screen report to the browser's print pipeline: the print
  // stylesheet un-hides every paged-away row, swaps each chart for its table
  // fallback, and adds the masthead. The destination is the user's to choose.
  function handlePrint() {
    if (printDisabled) return;
    window.print();
  }

  const pdfDisabled = loading || !data || generatingPdf;

  // Writes the file straight to the device, no dialog. This cannot be done
  // through window.print() — that always opens the dialog and leaves the
  // destination to the user — so the document is BUILT from the same rows the
  // tables render. The two buttons are genuinely different paths, not two
  // routes to one outcome: Print goes through the page, this goes through the
  // data.
  async function handleDownloadPdf() {
    if (pdfDisabled) return;
    setGeneratingPdf(true);
    try {
      const { downloadReportPdf } = await import('../lib/pdf.js');
      await downloadReportPdf({
        filename: reportFilename(settings?.shop_name || 'Rental Shop', reportLabel, 'pdf'),
        masthead: {
          shopName: settings?.shop_name || 'Rental Shop',
          shopAddress: settings?.shop_address,
          shopPhone: settings?.shop_phone,
          reportLabel,
          rangeSummary,
          scopeSummary,
          generatedOn: formatDate(todayIso()),
        },
        sections: pdfSectionsFor(tab, filteredData, applied),
      });
      showToast('Report saved as PDF.');
    } catch {
      // The import is lazy and the build runs in the browser, so this can fail
      // on a flaky chunk load or on a document too large to allocate. Silence
      // would look identical to a browser that blocked the download.
      showToast('Could not generate the PDF. Please try again.', { variant: 'error' });
    } finally {
      setGeneratingPdf(false);
    }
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
  // On the merged Equipment tab this line keeps the printed page honest: one
  // date range in the masthead covers two different date columns (revenue vs
  // maintenance), and a reader holding only the paper couldn't otherwise tell.
  // On Rental History it also names which filters were applied.
  function buildScopeSummary() {
    if (tab === 'rental-history') {
      return (
        [
          applied.customer && `Customer: ${customerOptions.find((o) => String(o.value) === applied.customer)?.label ?? applied.customer}`,
          applied.category && `Category: ${categoryOptions.find((o) => String(o.value) === applied.category)?.label ?? applied.category}`,
          applied.unit && `Unit: ${unitOptions.find((o) => String(o.value) === applied.unit)?.label ?? applied.unit}`,
          applied.deposit && `Deposit: ${applied.deposit}`,
        ]
          .filter(Boolean)
          .join(' · ') || 'All customers, categories, and units'
      );
    }
    if (tab === 'equipment') {
      const base = 'Revenue by rental date · Maintenance by completion date';
      return appliedCategoryName ? `Category: ${appliedCategoryName} · ${base}` : base;
    }
    if (tab === 'penalties') {
      const base = 'Penalties by date assessed';
      return applied.penaltyStatus ? `Status: ${applied.penaltyStatus} · ${base}` : base;
    }
    if (tab === 'revenue') {
      return `Grouped by ${GRANULARITIES.find((g) => g.value === applied.granularity)?.label.toLowerCase() ?? applied.granularity}`;
    }
    return '';
  }

  const scopeSummary = buildScopeSummary();

  return (
    <div className="flex flex-col gap-5">
      <div className="no-print">
        <h1 className="text-lg font-semibold text-gray-900">Reports</h1>
        <p className="mt-0.5 text-sm text-gray-500">Rental history, equipment performance, deposit and penalty recovery, and revenue.</p>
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

        {tab === 'revenue' && (
          <div className="w-full sm:w-40">
            <Field label="Group by">
              <Select
                options={GRANULARITIES.map((g) => ({ value: g.value, label: g.label }))}
                value={draft.granularity}
                onChange={(e) => setDraft((d) => ({ ...d, granularity: e.target.value }))}
              />
            </Field>
          </div>
        )}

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
            <div className="w-full sm:w-44">
              <Field label="Deposit">
                <Select
                  options={DEPOSIT_STATUSES.map((s) => ({ value: s, label: s }))}
                  placeholder="Any deposit"
                  value={draft.deposit}
                  onChange={(e) => setDraft((d) => ({ ...d, deposit: e.target.value }))}
                />
              </Field>
            </div>
          </>
        )}

        {tab === 'equipment' && (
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
        )}

        {tab === 'penalties' && (
          <div className="w-full sm:w-44">
            <Field label="Penalty status">
              <Select
                options={PENALTY_STATUS_ORDER.map((s) => ({ value: s, label: s }))}
                placeholder="All statuses"
                value={draft.penaltyStatus}
                onChange={(e) => setDraft((d) => ({ ...d, penaltyStatus: e.target.value }))}
              />
            </Field>
          </div>
        )}

        {/* One flex group so the four actions wrap as a unit and never split
            across rows — on the Rental History tab the extra filters would
            otherwise push 'Save as PDF' onto a second line on its own. Rental
            History has the most filters, so its actions wrap to a second row;
            they sit at the LEFT there (no ml-auto). The other tabs, whose
            actions stay on the first row, keep them at the trailing edge. */}
        <div className={`flex flex-wrap items-end gap-2 shrink-0 ${tab === 'rental-history' ? '' : 'sm:ml-auto'}`}>
          <Button variant="primary" onClick={handleApply} disabled={applyDisabled}>
            Apply
          </Button>

          <Button variant="secondary" onClick={handleDownloadCsv} disabled={csvDisabled}>
            Download CSV
          </Button>

          <Button variant="secondary" onClick={handlePrint} disabled={printDisabled} title="Open your browser's print dialog.">
            Print
          </Button>

          <Button
            variant="secondary"
            onClick={handleDownloadPdf}
            disabled={pdfDisabled}
            title="Save this report to your device as a PDF, without opening the print dialog."
          >
            {generatingPdf ? 'Saving…' : 'Save as PDF'}
          </Button>
        </div>

        {rangeInvalid && (
          <p role="alert" className="w-full text-sm text-red-600">
            Start date must be on or before end date.
          </p>
        )}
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
            {tab === 'equipment' && <EquipmentPerformanceView data={filteredData} />}
            {tab === 'penalties' && <PenaltiesView data={filteredData} />}
            {tab === 'revenue' && (
              <RevenueView rows={data} start={applied.start} end={applied.end} granularity={applied.granularity} />
            )}
          </div>
        )
      )}
    </div>
  );
}
