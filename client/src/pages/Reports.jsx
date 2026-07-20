import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from 'recharts';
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
  { key: 'recovery', label: 'Recovery' },
  { key: 'revenue', label: 'Revenue' },
];

// The six-tab layout these four replaced left bookmarks and printed URLs
// pointing at keys that no longer exist. An unknown key falls back to the
// first tab, so without this map an old `?tab=maintenance` link would open
// Rental History and look like it had simply loaded — wrong data, no error.
const LEGACY_TAB_KEYS = {
  utilization: 'equipment',
  maintenance: 'equipment',
  deposits: 'recovery',
  penalties: 'recovery',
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

const FETCHERS = {
  'rental-history': ({ start, end, customer, category, unit }) => rentalHistory({ start, end, customer, category, unit }),
  equipment: ({ start, end }) => equipmentPerformance({ start, end }),
  recovery: ({ start, end }) => recovery({ start, end }),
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

function CategoryBarChart({
  title,
  data,
  xKey,
  yKey,
  valueLabel,
  series,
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
            <Tooltip content={<ChartTooltip />} cursor={{ fill: '#f1f5f9' }} />
            {bars.length > 1 && <Legend wrapperStyle={{ fontSize: 12 }} />}
            {bars.map((b, i) => (
              <Bar
                key={b.key}
                dataKey={b.key}
                name={b.label}
                fill={b.fill ?? SERIES_FILLS[i % SERIES_FILLS.length]}
                radius={[4, 4, 0, 0]}
                maxBarSize={24}
              />
            ))}
          </BarChart>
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
// date, upkeep on the maintenance completion date — so the headers name the
// basis rather than leaving 'Revenue' and 'Upkeep' to imply a shared one.
// The note under the table says the same thing in full; a reader who only
// scans headers still gets the caveat.
const EQUIPMENT_COLUMNS = [
  { key: 'serial_number', header: 'Serial', width: COL.serial },
  { key: 'model', header: 'Model' },
  { key: 'category', header: 'Category' },
  { key: 'times_rented', header: 'Times rented', align: 'center', width: COL.count },
  { key: 'revenue', header: 'Revenue (rented in range)', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.revenue} />, pdf: pdfMoney('revenue') },
  { key: 'log_count', header: 'Repairs', align: 'center', width: COL.count },
  { key: 'total_cost', header: 'Upkeep (completed in range)', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.total_cost} />, pdf: pdfMoney('total_cost') },
  { key: 'net', header: 'Net', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.net} />, pdf: pdfMoney('net') },
];

// The per-category rollup the chart draws. On paper the chart is hidden and a
// table stands in for it, so the PDF carries the same substitution.
const EQUIPMENT_CATEGORY_COLUMNS = [
  { key: 'category', header: 'Category' },
  { key: 'times_rented', header: 'Times rented', align: 'center' },
  { key: 'revenue', header: 'Revenue', align: 'right', pdf: pdfMoney('revenue') },
  { key: 'total_cost', header: 'Upkeep', align: 'right', pdf: pdfMoney('total_cost') },
  { key: 'net', header: 'Net', align: 'right', pdf: pdfMoney('net') },
];

const EQUIPMENT_BASIS_NOTE =
  'Revenue counts rentals that started in this range; upkeep counts repairs completed in it. A repair finished in range on an earlier rental appears in only one of the two, so Net is a keep-or-sell signal rather than a per-rental profit.';

function EquipmentPerformanceView({ data }) {
  const { perUnit, perCategory } = data;
  if (perUnit.length === 0 && perCategory.length === 0) {
    return <EmptyState title="No equipment activity in this range" message="Adjust the filters and try again." />;
  }
  return (
    <div className="flex flex-col gap-5">
      {perCategory.length > 0 && (
        <CategoryBarChart
          title="Revenue and upkeep per category"
          data={perCategory}
          xKey="category"
          series={[
            { key: 'revenue', label: 'Revenue' },
            { key: 'total_cost', label: 'Upkeep' },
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

const DEPOSIT_COLUMNS = [
  { key: 'status', header: 'Status', width: COL.status, render: (row) => <StatusBadge value={row.status} /> },
  { key: 'deposit_count', header: 'Count', align: 'center', width: COL.count },
  { key: 'total_held_amount', header: 'Held', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.total_held_amount} />, pdf: pdfMoney('total_held_amount') },
  { key: 'total_refunded_amount', header: 'Refunded', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.total_refunded_amount} />, pdf: pdfMoney('total_refunded_amount') },
  { key: 'total_retained_amount', header: 'Retained', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.total_retained_amount} />, pdf: pdfMoney('total_retained_amount') },
  // What the deposit could not cover. 'Still owed' is the actionable half —
  // uncovered balances not yet paid or written off.
  { key: 'total_uncovered_amount', header: 'Uncovered', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.total_uncovered_amount} />, pdf: pdfMoney('total_uncovered_amount') },
  { key: 'still_outstanding_amount', header: 'Still owed', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.still_outstanding_amount} />, pdf: pdfMoney('still_outstanding_amount') },
];

function DepositSection({ rows }) {
  if (rows.length === 0) {
    return <EmptyState title="No deposits in this range" message="No rentals in this range collected a deposit." />;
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

/**
 * Deposits and penalties in one view: money withheld from or owed by
 * customers, and whether it came back.
 *
 * The two sections are bounded by DIFFERENT date columns — deposits by the
 * rental date, penalties by the date the penalty was assessed — so each
 * subhead names its own basis. One date picker over two clocks is only
 * honest if the page says so.
 */
function RecoveryView({ data }) {
  const { deposits, penalties } = data;
  if (deposits.length === 0 && penalties.length === 0) {
    return <EmptyState title="Nothing to recover in this range" message="Adjust the filters and try again." />;
  }
  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-3">
        <div>
          <h3 className="text-sm font-semibold text-gray-900">Deposits</h3>
          <p className="text-xs text-gray-500">Deposits on rentals that started in this range.</p>
        </div>
        <DepositSection rows={deposits} />
      </section>
      <section className="flex flex-col gap-3">
        <div>
          <h3 className="text-sm font-semibold text-gray-900">Penalties</h3>
          <p className="text-xs text-gray-500">Late penalties assessed in this range.</p>
        </div>
        <PenaltySection detail={penalties} />
      </section>
    </div>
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
  return (
    <div className="flex flex-col gap-5">
      <CategoryBarChart
        title={CHART_TITLES[granularity] ?? 'Revenue'}
        data={periods}
        xKey="period"
        yKey="revenue"
        valueLabel="Revenue"
        xHeader={PERIOD_HEADERS[granularity] ?? 'Period'}
        xCellFormatter={(v) => formatPeriod(v, granularity)}
        xTickFormatter={(v) => formatPeriodTick(v, granularity)}
        tickInterval={Math.max(0, Math.ceil(periods.length / 6) - 1)}
        angle={0}
        xAxisHeight={32}
        footnote={
          granularity === 'day'
            ? undefined
            : 'The first and last bars cover only the part of their period that falls inside the selected dates.'
        }
      />
      <PaginatedTable columns={columns} rows={rows} rowKey="period" emptyMessage="No revenue in this range." />
    </div>
  );
}

// Per-tab CSV export spec: which columns and which slice of the tab's
// response shape (plain array vs. {perUnit,perCategory} vs.
// {deposits,penalties}) counts as its "primary" dataset.
//
// `columns` is a function of the filters, not a constant, because revenue's
// header depends on the chosen granularity. Recovery exports the penalty
// detail — one row per penalty, the finest grain on the tab; its deposit
// half is already a rollup and rides along on the printed page.
const EXPORT_CONFIG = {
  'rental-history': { columns: () => RENTAL_HISTORY_COLUMNS, getRows: (data) => data },
  equipment: { columns: () => EQUIPMENT_COLUMNS, getRows: (data) => data.perUnit },
  recovery: { columns: () => PENALTY_DETAIL_COLUMNS, getRows: (data) => data.penalties },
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
  if (tab === 'recovery') {
    return [
      {
        title: 'Deposits',
        subtitle: 'Deposits on rentals that started in this range.',
        columns: DEPOSIT_COLUMNS,
        rows: data.deposits,
      },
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
    return {
      start: searchParams.get('start') || fallbackRange.start,
      end: searchParams.get('end') || fallbackRange.end,
      customer: searchParams.get('customer') || '',
      category: searchParams.get('category') || '',
      unit: searchParams.get('unit') || '',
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
    }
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

  const exportRows = useMemo(() => {
    if (!data) return [];
    return EXPORT_CONFIG[tab].getRows(data);
  }, [data, tab]);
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
        sections: pdfSectionsFor(tab, data, applied),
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
  // On the two merged tabs this line is what keeps the printed page honest:
  // one date range in the masthead covers two different date columns, and a
  // reader holding only the paper has no other way to know which is which.
  function buildScopeSummary() {
    if (tab === 'rental-history') {
      return (
        [
          applied.customer && `Customer: ${customerOptions.find((o) => String(o.value) === applied.customer)?.label ?? applied.customer}`,
          applied.category && `Category: ${categoryOptions.find((o) => String(o.value) === applied.category)?.label ?? applied.category}`,
          applied.unit && `Unit: ${unitOptions.find((o) => String(o.value) === applied.unit)?.label ?? applied.unit}`,
        ]
          .filter(Boolean)
          .join(' · ') || 'All customers, categories, and units'
      );
    }
    if (tab === 'equipment') {
      return 'Revenue by rental date · Upkeep by maintenance completion date';
    }
    if (tab === 'recovery') {
      return 'Deposits by rental date · Penalties by date assessed';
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
          </>
        )}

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
            {tab === 'equipment' && <EquipmentPerformanceView data={data} />}
            {tab === 'recovery' && <RecoveryView data={data} />}
            {tab === 'revenue' && (
              <RevenueView rows={data} start={applied.start} end={applied.end} granularity={applied.granularity} />
            )}
          </div>
        )
      )}
    </div>
  );
}
