import { useCallback, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { getRentalsSummary, listRentals, listOverdueRentals } from '../api/rentals.js';
import { usePaginatedList } from '../hooks/usePaginatedList.js';
import { useSummary } from '../hooks/useSummary.js';
import { formatDate, formatMoney } from '../lib/format.js';
import { toneOf } from '../lib/statusTones.js';
import { SETTLEMENT_LABELS, rentalDisplayStatus } from '../lib/settlement.js';
import Table from '../components/Table.jsx';
import TableSection from '../components/TableSection.jsx';
import Pagination from '../components/Pagination.jsx';
import FilterPills from '../components/FilterPills.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import Button from '../components/Button.jsx';
import MoneyCell from '../components/MoneyCell.jsx';
import ListSummary from '../components/ListSummary.jsx';
import TrendTile from '../components/charts/TrendTile.jsx';
import { PlusIcon } from '../components/icons.jsx';
import Field from '../components/form/Field.jsx';
import TextInput from '../components/form/TextInput.jsx';
import { COL } from '../lib/tableWidths.js';

// Two filter families share one pill row: lifecycle statuses (?status=) and
// the settlement partition of closed rentals (?settlement= — lowercase
// query-param keys, matching the server's ENUMS.rentalSettlement). The
// server rejects combining the two, and setFilter below clears one when
// setting the other.
const SETTLEMENT_KEYS = ['unsettled', 'balance_owed', 'completed'];
const FILTERS = [
  { value: '', label: 'All' },
  { value: 'Active', label: 'Active' },
  { value: 'Overdue', label: 'Overdue' },
  { value: 'unsettled', label: 'Unsettled' },
  { value: 'balance_owed', label: 'Balance owed' },
  { value: 'completed', label: 'Completed' },
];

const BASE_COLUMNS = [
  { key: 'rental_id', header: 'ID', width: COL.id, render: (row) => <span className="font-medium text-gray-900">#{row.rental_id}</span> },
  { key: 'customer_name', header: 'Customer' },
  { key: 'rental_date', header: 'Rental date', width: COL.date, render: (row) => formatDate(row.rental_date) },
  { key: 'expected_return_date', header: 'Expected return', width: COL.date, render: (row) => formatDate(row.expected_return_date) },
  {
    key: 'actual_return_date',
    header: 'Actual return',
    width: COL.date,
    render: (row) => (row.actual_return_date ? formatDate(row.actual_return_date) : <span className="text-gray-400">— out</span>),
  },
  {
    key: 'status',
    header: 'Status',
    width: COL.status,
    truncate: false, // badge + day-count composite — a truncating wrapper could clip it
    // Only the overdue endpoint (listOverdueRentals) supplies days_overdue;
    // rows from the generic list render just the badge. Returned rows wear
    // their derived settlement state instead of the bare word "Returned"
    // (lib/settlement.js) — the badge speaks the same vocabulary as the
    // cards and pills.
    render: (row) => (
      <span className="inline-flex items-center gap-1.5">
        <StatusBadge value={rentalDisplayStatus(row)} />
        {row.days_overdue != null && (
          <span className="text-xs font-semibold text-red-700">{row.days_overdue}d</span>
        )}
      </span>
    ),
  },
  { key: 'item_count', header: 'Items', align: 'center', width: COL.count },
  { key: 'total_amount', header: 'Subtotal', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.total_amount} /> },
  { key: 'deposit_amount', header: 'Deposit', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.deposit_amount} /> },
];

// Formats a 'YYYY-MM-DD' string as local-calendar today minus N days, string
// arithmetic only — same rationale as lib/format.js's todayIso: never
// toISOString(), it reports the UTC calendar and lags a day behind PHT for
// the first eight hours of every day. (Duplicated from Dashboard.jsx, which
// is uncommitted owner WIP and must not be imported from yet.)
function localIsoDaysAgo(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// The server only returns days that actually had rentals (startedPerDay30)
// — fill the other days with zero so the bar chart shows a real 30-day
// axis instead of a sparse, misleadingly-short one.
function fillLast30Days(rows) {
  const byDay = new Map(rows.map((row) => [row.day, Number(row.count)]));
  const days = [];
  for (let n = 29; n >= 0; n--) {
    const day = localIsoDaysAgo(n);
    days.push({ day, count: byDay.get(day) ?? 0 });
  }
  return days;
}

function StartedTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-gray-200 bg-white px-3 py-2 text-sm shadow-panel">
      <p className="font-medium text-gray-900">{formatDate(label)}</p>
      <p className="text-gray-600">
        Rentals: <span className="font-semibold text-gray-900">{payload[0].value}</span>
      </p>
    </div>
  );
}

// The "All" state: one viewport-filling bento — one card per lifecycle
// status plus the settlement partition of closed rentals over the 30-day
// intake trend — never a table. Card counts come from the same
// server-side queries the filtered tables use (count() reuse / shared
// GROUP BY), so a card and the table it opens can't disagree.
//
// 6-column bento, 'fill-chart-last': one row of cards (Balance owed
// double-width — the hero metric, money still owed), then the trend tile
// absorbs the rest of the viewport. Card accents come from statusTones
// (only urgent tints a count), so Overdue/Balance-owed pop and nothing
// else competes.
const SUMMARY_SKELETON = [
  { kind: 'card' },
  { kind: 'card' },
  { kind: 'card' },
  { kind: 'card', colSpan: 2 },
  { kind: 'card' },
  { kind: 'chart', colSpan: 6 },
];

function RentalsSummary() {
  const { data, loading, error } = useSummary(getRentalsSummary);

  const byStatus = new Map((data?.by_status ?? []).map((row) => [row.status, row]));
  const bySettlement = new Map((data?.settlement ?? []).map((row) => [row.key, row]));
  const statusCount = (status) => byStatus.get(status)?.count ?? 0;

  const startedDays = useMemo(() => fillLast30Days(data?.started_30d ?? []), [data]);
  const hasStarts = (data?.started_30d ?? []).length > 0;
  const thirtyDayTotal = startedDays.reduce((sum, row) => sum + row.count, 0);

  const tiles = data
    ? [
        {
          key: 'Active',
          card: {
            label: 'Active',
            count: statusCount('Active'),
            secondary: `${formatMoney(byStatus.get('Active')?.total_amount)} out`,
            tone: statusCount('Active') === 0 ? 'muted' : 'default',
            accent: toneOf('Active'),
            to: '/rentals?status=Active',
          },
        },
        {
          key: 'Overdue',
          card: {
            label: 'Overdue',
            count: statusCount('Overdue'),
            secondary: data.max_days_overdue != null ? `worst is ${data.max_days_overdue}d late` : undefined,
            tone: statusCount('Overdue') === 0 ? 'muted' : 'default',
            accent: toneOf('Overdue'),
            to: '/rentals?status=Overdue',
          },
        },
        {
          key: 'unsettled',
          card: {
            label: 'Unsettled',
            count: bySettlement.get('unsettled')?.count ?? 0,
            secondary: `${formatMoney(bySettlement.get('unsettled')?.held_total)} held to settle`,
            tone: (bySettlement.get('unsettled')?.count ?? 0) === 0 ? 'muted' : 'default',
            accent: toneOf('Unsettled'),
            to: '/rentals?settlement=unsettled',
          },
        },
        {
          // The hero metric: money still owed after settlement — the one
          // number on this page that means losses if it isn't chased.
          key: 'balance_owed',
          colSpan: 2,
          card: {
            label: 'Balance owed',
            count: bySettlement.get('balance_owed')?.count ?? 0,
            secondary: `${formatMoney(bySettlement.get('balance_owed')?.outstanding_total)} still owed`,
            tone: (bySettlement.get('balance_owed')?.count ?? 0) === 0 ? 'muted' : 'default',
            accent: toneOf('Balance owed'),
            size: 'hero',
            to: '/rentals?settlement=balance_owed',
          },
        },
        {
          key: 'completed',
          card: {
            label: 'Completed',
            count: bySettlement.get('completed')?.count ?? 0,
            tone: (bySettlement.get('completed')?.count ?? 0) === 0 ? 'muted' : 'default',
            accent: toneOf('Completed'),
            to: '/rentals?settlement=completed',
          },
        },
        {
          key: 'trend',
          colSpan: 6,
          content: (
            <TrendTile label="New rentals — last 30 days" total={thirtyDayTotal} subLabel="started">
              {!hasStarts ? (
                <p className="py-8 text-center text-sm text-gray-500">No rentals started in the last 30 days.</p>
              ) : (
                <ResponsiveContainer width="100%" height="100%" minHeight={180}>
                  <BarChart data={startedDays} margin={{ top: 4, right: 8, left: 0, bottom: 4 }}>
                    <CartesianGrid vertical={false} stroke="#e2e8f0" />
                    <XAxis
                      dataKey="day"
                      tickLine={false}
                      axisLine={{ stroke: '#e2e8f0' }}
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      tickFormatter={(value) => formatDate(value).replace(/, \d{4}$/, '')}
                      interval={Math.max(0, Math.ceil(startedDays.length / 6) - 1)}
                    />
                    <YAxis
                      tickLine={false}
                      axisLine={false}
                      width={32}
                      allowDecimals={false}
                      tick={{ fontSize: 11, fill: '#64748b' }}
                    />
                    <Tooltip content={<StartedTooltip />} cursor={{ fill: '#f1f5f9' }} />
                    <Bar dataKey="count" fill="#2955c7" radius={[3, 3, 0, 0]} maxBarSize={24} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </TrendTile>
          ),
        },
      ]
    : [];

  return (
    <ListSummary
      loading={loading}
      error={error}
      columns={6}
      layout="fill-chart-last"
      tiles={tiles}
      skeleton={SUMMARY_SKELETON}
    />
  );
}

// The filtered view: one full paginated table for the selected status,
// settlement slice, or bare search ("All results"). Overdue keeps the
// dedicated operational-queue endpoint (the only source of days_overdue)
// but rides the same pagination machinery as every other view.
function RentalsTable({ status, settlement, search }) {
  const navigate = useNavigate();
  const goToRental = (row) => navigate(`/rentals/${row.rental_id}`);

  const isOverdueOnly = status === 'Overdue';
  const fetchRentals = useCallback(
    ({ page, pageSize }) =>
      isOverdueOnly
        ? listOverdueRentals({ search: search || undefined, page, pageSize })
        : listRentals({
            status: status || undefined,
            settlement: settlement || undefined,
            search: search || undefined,
            page,
            pageSize,
          }),
    [status, settlement, isOverdueOnly, search]
  );
  const singleList = usePaginatedList(
    fetchRentals,
    { status, settlement, search },
    { pageSize: 20, persist: true }
  );

  const title = status || SETTLEMENT_LABELS[settlement] || 'All results';
  const emptyMessage = search
    ? 'No rentals match this search.'
    : status
      ? `No ${status.toLowerCase()} rentals.`
      : `No ${title.toLowerCase()} rentals.`;

  return (
    <>
      {singleList.error && (
        <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
          {singleList.error}
        </div>
      )}
      <TableSection title={title} loading={singleList.loading} fill>
        <div className="flex flex-1 flex-col gap-3">
          <Table
            className="lg:flex-1"
            columns={BASE_COLUMNS}
            rows={singleList.rows}
            rowKey="rental_id"
            onRowClick={goToRental}
            emptyMessage={emptyMessage}
          />
          <Pagination
            page={singleList.page}
            pageSize={singleList.pageSize}
            total={singleList.total}
            onPageChange={singleList.setPage}
            onPageSizeChange={singleList.setPageSize}
          />
        </div>
      </TableSection>
    </>
  );
}

export default function Rentals() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  // Filter state is DERIVED from the URL, not seeded into useState — pill
  // and card clicks push a history entry via setSearchParams, so browser
  // Back pops to the previous view (the summary), refresh keeps the
  // current one, and the dashboard's ?status= deep-links land
  // pre-filtered. The old read-once-on-mount idiom broke the Back case.
  const status = searchParams.get('status') || '';
  const settlement = searchParams.get('settlement') || '';
  const search = (searchParams.get('search') || '').trim();

  // The text input keeps local state for keystrokes; the debounced write
  // below is what the fetches actually read (via the URL).
  const [searchInput, setSearchInput] = useState(searchParams.get('search') || '');
  const debounceRef = useRef(null);

  // One pill row, two params: statuses write ?status=, settlement keys
  // write ?settlement=, each clearing the other (the server 400s the
  // combination). Pill clicks PUSH so Back walks the view history.
  function setFilter(value) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('status');
      next.delete('settlement');
      if (SETTLEMENT_KEYS.includes(value)) next.set('settlement', value);
      else if (value) next.set('status', value);
      return next;
    });
  }

  // Keystrokes REPLACE instead of push — typing "SN-1" must not bury the
  // summary three history entries deep.
  function handleSearchChange(value) {
    setSearchInput(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      const trimmed = value.trim();
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (trimmed) next.set('search', trimmed);
          else next.delete('search');
          return next;
        },
        { replace: true }
      );
    }, 300);
  }

  // Any active facet drops to the table (a summary can't represent "rows
  // matching this search"); the summary owns the truly-empty state only.
  const showSummary = !status && !settlement && !search;

  return (
    <div className="flex flex-col gap-5 lg:min-h-full">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold text-gray-900">Rentals</h1>
          <p className="mt-0.5 text-sm text-gray-500">Every rental transaction, from checkout to return.</p>
        </div>
        <Button variant="primary" icon={<PlusIcon />} onClick={() => navigate('/rentals/new')}>
          New Rental
        </Button>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <FilterPills options={FILTERS} value={status || settlement} onChange={setFilter} />
        <div className="max-w-sm sm:w-64">
          <Field label="Search">
            <TextInput
              type="search"
              placeholder="Customer or rental #…"
              value={searchInput}
              onChange={(event) => handleSearchChange(event.target.value)}
              aria-label="Search rentals"
            />
          </Field>
        </div>
      </div>

      {showSummary ? (
        <RentalsSummary />
      ) : (
        <RentalsTable key={`${status}|${settlement}`} status={status} settlement={settlement} search={search} />
      )}
    </div>
  );
}
