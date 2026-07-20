import { useCallback, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { listRentals, listOverdueRentals } from '../api/rentals.js';
import { usePaginatedList } from '../hooks/usePaginatedList.js';
import { useSectionList } from '../hooks/useSectionList.js';
import { formatDate } from '../lib/format.js';
import { SETTLEMENT_LABELS, rentalDisplayStatus } from '../lib/settlement.js';
import { toneOf } from '../lib/statusTones.js';
import Table from '../components/Table.jsx';
import TableSection from '../components/TableSection.jsx';
import Pagination from '../components/Pagination.jsx';
import FilterPills from '../components/FilterPills.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import Button from '../components/Button.jsx';
import MoneyCell from '../components/MoneyCell.jsx';
import { PlusIcon } from '../components/icons.jsx';
import Field from '../components/form/Field.jsx';
import TextInput from '../components/form/TextInput.jsx';
import Select from '../components/form/Select.jsx';
import { COL } from '../lib/tableWidths.js';

// Two mutually-exclusive facets share one pill row: lifecycle statuses
// (?status=) and the settlement partition of closed rentals (?settlement=
// — lowercase query-param keys, matching the server's
// ENUMS.rentalSettlement). The server rejects combining the two, and
// setFilter below clears the other whenever it sets one. '' is the All
// sentinel: the status-grouped preview stack, never a summary or chart —
// dashboard-style overviews are the Dashboard's job alone.
// `penalty_pending` is here but NOT in FILTERS below: it is a subset of
// `unsettled` that the Dashboard's "Needs attention" breakdown deep-links
// into, so setFilter must route it to ?settlement=, but giving it a pill
// would put a slice and its own subset side by side in one row — the exact
// double-counting ADR-0033 removed.
const SETTLEMENT_KEYS = ['unsettled', 'balance_owed', 'penalty_pending', 'completed'];

// Rows shown when a grouped section is opened — a taste of the newest, not
// the queue itself. "View all →" is what leads to the full table.
const PREVIEW_SIZE = 5;

// Return-condition facet options. Mirrors shared/enums.js returnCondition
// (ADR-0004) / the Rental_Items.return_condition ENUM; the server 400s on any
// other value. A rental matches if ANY of its items came back in this state.
const RETURN_CONDITIONS = ['Good', 'Damaged', 'Lost'];

// The closed bars carry these one-liners so the collapsed landing reads as
// an index of the page rather than four bare words. Static by design: they
// say what the section MEANS, which the count beside them can't, and they
// need no extra request to stay true.
const SECTION_SUMMARY = {
  Active: 'Out with customers right now',
  Overdue: 'Past the date they were due back',
  Unsettled: 'Returned — deposit still held, awaiting settlement',
  // Deliberately avoids the word "Unsettled": section bars are matched by
  // their text, so repeating a sibling's title here would make every such
  // lookup ambiguous.
  'Balance owed': 'Deposit resolved but money still owed',
  Completed: 'Settled and closed, nothing outstanding',
};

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
    // pills and the section headings.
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

export default function Rentals() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  // Filter state is DERIVED from the URL, not seeded into useState — pill
  // clicks push a history entry via setSearchParams, so browser Back pops
  // to the previous view, refresh keeps the current one, and the
  // dashboard's ?status= / ?settlement= deep-links land pre-filtered. The
  // old read-once-on-mount idiom broke exactly the Back case.
  const status = searchParams.get('status') || '';
  const settlement = searchParams.get('settlement') || '';
  const search = (searchParams.get('search') || '').trim();
  // Return-condition facet — independent of the status/settlement pills, so it
  // rides its own param and AND-combines with whichever pill is active.
  const condition = searchParams.get('condition') || '';

  // The text input keeps local state for keystrokes; the debounced write
  // below is what the fetches actually read (via the URL).
  const [searchInput, setSearchInput] = useState(searchParams.get('search') || '');
  const debounceRef = useRef(null);

  // One pill row, two params: statuses write ?status=, settlement keys
  // ?settlement= — each clearing the other (the server 400s status+
  // settlement). Pill clicks PUSH so Back walks the views.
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

  // Return-condition dropdown writes ?condition= (PUSH, like the pills, so
  // Back walks out of the filtered view). Only meaningful for returned items,
  // so picking one drops to the flat list rather than the grouped stack.
  function setCondition(value) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set('condition', value);
      else next.delete('condition');
      return next;
    });
  }

  // Keystrokes REPLACE instead of push — typing "SN-1" must not bury the
  // All view three history entries deep.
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
        { replace: true },
      );
    }, 300);
  }

  const goToRental = (row) => navigate(`/rentals/${row.rental_id}`);

  // A search still lands on the grouped stack — each section just filters
  // itself — so All keeps its shape instead of collapsing to a flat table.
  // Computed here, above the fetch hooks, because it also GATES them: only
  // the view actually on screen gets to spend requests.
  // A condition pick forces the flat list too (unlike search, which stays on
  // the grouped stack): return condition only exists on returned items, so a
  // grouped view would show empty Active/Overdue bars — a single filtered
  // table answers "which rentals came back damaged/lost" directly.
  const showAll = !status && !settlement && !condition;

  // ---- "All" grouped sections -------------------------------------------
  // Reading order: the two open lifecycle states, then the settlement split
  // of the closed ones. These sections DO NOT partition — `balance_owed` is
  // a SUBSET of `unsettled` (ADR-0029), listed as its own bar directly under
  // it so the settlement work queue is visible without opening a pill. The
  // escalated rows therefore appear TWICE on this landing, once in each bar,
  // badged 'Balance owed' in both.
  //
  // CONSEQUENCE: no surface may sum these section counts to a rental total.
  // The partitioning set is Active + Overdue + unsettled + completed; Balance
  // owed is a drill-down that double-counts by design.
  //
  // Every section is a 5-row PREVIEW, not a full queue: the sections are
  // collapsed on landing, and an opened one is meant to answer "what's the
  // latest here?" in a glance, with "View all →" carrying the operator to
  // the real paginated table. Fetched even while collapsed, because the
  // closed bar still states each section's true count — that index is the
  // whole point of the landing.
  const activeSection = useSectionList(
    () => listRentals({ status: 'Active', search: search || undefined, page: 1, pageSize: PREVIEW_SIZE }),
    [search],
    { pageSize: PREVIEW_SIZE, enabled: showAll }
  );
  const overdueSection = useSectionList(
    () => listOverdueRentals({ search: search || undefined, page: 1, pageSize: PREVIEW_SIZE }),
    [search],
    { pageSize: PREVIEW_SIZE, enabled: showAll }
  );
  const unsettledPreview = useSectionList(
    () => listRentals({ settlement: 'unsettled', search: search || undefined, page: 1, pageSize: PREVIEW_SIZE }),
    [search],
    { pageSize: PREVIEW_SIZE, enabled: showAll }
  );
  const balanceOwedPreview = useSectionList(
    () => listRentals({ settlement: 'balance_owed', search: search || undefined, page: 1, pageSize: PREVIEW_SIZE }),
    [search],
    { pageSize: PREVIEW_SIZE, enabled: showAll }
  );
  const completedPreview = useSectionList(
    () => listRentals({ settlement: 'completed', search: search || undefined, page: 1, pageSize: PREVIEW_SIZE }),
    [search],
    { pageSize: PREVIEW_SIZE, enabled: showAll }
  );

  // One descriptor per bar, in reading order: open work first, then the
  // settlement split of what's closed.
  const SECTIONS = [
    {
      key: 'Active',
      title: 'Active',
      filterValue: 'Active',
      section: activeSection,
      emptyMessage: 'No active rentals right now.',
    },
    {
      key: 'Overdue',
      title: 'Overdue',
      filterValue: 'Overdue',
      section: overdueSection,
      emptyMessage: 'No overdue rentals right now.',
    },
    {
      key: 'unsettled',
      title: 'Unsettled',
      filterValue: 'unsettled',
      section: unsettledPreview,
      emptyMessage: 'Nothing left unsettled.',
    },
    {
      key: 'balance_owed',
      title: 'Balance owed',
      filterValue: 'balance_owed',
      section: balanceOwedPreview,
      emptyMessage: 'Nobody owes beyond their deposit.',
    },
    {
      key: 'completed',
      title: 'Completed',
      filterValue: 'completed',
      section: completedPreview,
      emptyMessage: 'No completed rentals yet.',
    },
  ];

  // ---- single-facet full view --------------------------------------------
  // Overdue keeps the dedicated operational-queue endpoint (the only source
  // of `days_overdue`) instead of the generic `listRentals` — but goes
  // through the same `usePaginatedList`/`Pagination` machinery as every
  // other facet, rather than fetching every overdue rental unbounded.
  // The dedicated overdue endpoint can't filter by return condition (overdue
  // items aren't returned yet), so a condition pick always routes through
  // listRentals — where the EXISTS filter lives — even if the Overdue pill is
  // also active (that pairing correctly yields nothing).
  const isOverdueOnly = status === 'Overdue' && !condition;
  const singleFetch = useCallback(
    ({ page, pageSize }) =>
      isOverdueOnly
        ? listOverdueRentals({ search: search || undefined, page, pageSize })
        : listRentals({
            status: status || undefined,
            settlement: settlement || undefined,
            search: search || undefined,
            condition: condition || undefined,
            page,
            pageSize,
          }),
    [status, settlement, isOverdueOnly, search, condition],
  );
  const singleList = usePaginatedList(singleFetch, { status, settlement, search, condition }, { pageSize: 10, persist: true, enabled: !showAll });

  const baseTitle = status || SETTLEMENT_LABELS[settlement] || 'All';
  const singleTitle = condition
    ? baseTitle === 'All'
      ? `${condition} returns`
      : `${baseTitle} · ${condition} returns`
    : baseTitle;

  return (
    <div className="flex flex-col gap-5">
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
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="sm:w-44">
            <Field label="Return condition">
              <Select
                options={RETURN_CONDITIONS.map((c) => ({ value: c, label: c }))}
                placeholder="Any condition"
                value={condition}
                onChange={(event) => setCondition(event.target.value)}
              />
            </Field>
          </div>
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
      </div>

      {showAll ? (
        // Collapsed on landing, one bar per section: four stacked tables was
        // a wall of rows that buried the one queue the operator came for.
        // gap-3, not gap-6 — closed bars are a list and want to read as one.
        <div className="flex flex-col gap-3">
          {SECTIONS.map(({ key, title, filterValue, section, emptyMessage }) => (
            <TableSection
              key={key}
              collapsible
              title={title}
              // Widest title on this page is "Balance owed"; the title slot
              // holds it so counts line up in one column, the label group
              // holds title + count so captions line up in the next.
              titleWidthClass="w-28"
              labelWidthClass="w-44"
              // Toned by the FILTER VALUE, not the title: the settlement keys
              // carry the tone the rows' own badges use ('completed' is a
              // neutral closed ledger line, where the capitalised maintenance
              // stage 'Completed' is green). One status, one color.
              tone={toneOf(filterValue)}
              summary={SECTION_SUMMARY[title]}
              count={section.loading ? undefined : section.total}
              loading={section.loading}
              error={section.error}
              // Every section previews at most PREVIEW_SIZE rows, so the drill
              // to the full table is offered whenever there is anything at all
              // to drill into — no truncation test to get subtly wrong.
              onViewAll={section.total > 0 ? () => setFilter(filterValue) : undefined}
              columns={BASE_COLUMNS}
              rows={section.rows}
              rowKey="rental_id"
              onRowClick={goToRental}
              emptyMessage={emptyMessage}
            />
          ))}
        </div>
      ) : (
        <>
          {singleList.error && (
            <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
              {singleList.error}
            </div>
          )}
          <TableSection
            title={singleTitle}
            count={singleList.loading ? undefined : singleList.total}
            caption={search && !singleList.loading ? `Search results for "${search}" — ${singleList.total} found` : undefined}
            loading={singleList.loading}
          >
            <div className="flex flex-col gap-3">
              <Table
                columns={BASE_COLUMNS}
                rows={singleList.rows}
                rowKey="rental_id"
                onRowClick={goToRental}
                emptyMessage={search ? 'No rentals match this search.' : `No ${singleTitle.toLowerCase()} rentals.`}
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
      )}
    </div>
  );
}
