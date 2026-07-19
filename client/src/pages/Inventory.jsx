import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { getInventorySummary, listInventory, setUnitAvailability } from '../api/inventory.js';
import { listCategories } from '../api/categories.js';
import { ApiError } from '../api/client.js';
import { COL } from '../lib/tableWidths.js';
import { STATUS_CHART_COLORS, toneOf } from '../lib/statusTones.js';
import MoneyCell from '../components/MoneyCell.jsx';
import { usePaginatedList } from '../hooks/usePaginatedList.js';
import { useSummary } from '../hooks/useSummary.js';
import Table from '../components/Table.jsx';
import TableSection from '../components/TableSection.jsx';
import Pagination from '../components/Pagination.jsx';
import FilterPills from '../components/FilterPills.jsx';
import Modal from '../components/Modal.jsx';
import InventoryFormModal from '../components/InventoryFormModal.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import Button from '../components/Button.jsx';
import { PlusIcon } from '../components/icons.jsx';
import Field from '../components/form/Field.jsx';
import TextInput from '../components/form/TextInput.jsx';
import Select from '../components/form/Select.jsx';
import ListSummary from '../components/ListSummary.jsx';
import CompositionStrip from '../components/charts/CompositionStrip.jsx';
import TrendTile from '../components/charts/TrendTile.jsx';

const AVAILABILITY_VALUES = ['Available', 'Rented Out', 'Under Maintenance', 'Retired'];
const FILTERS = [{ value: '', label: 'All' }, ...AVAILABILITY_VALUES.map((v) => ({ value: v, label: v }))];

const rowClassName = (row) => (row.availability === 'Retired' ? 'opacity-60' : '');

function buildColumns(openStatusModal) {
  return [
    { key: 'serial_number', header: 'Serial', width: COL.serial, render: (row) => <span className="font-medium text-gray-900">{row.serial_number}</span> },
    { key: 'model', header: 'Model' },
    { key: 'brand', header: 'Brand', render: (row) => row.brand || <span className="text-gray-400">—</span> },
    { key: 'category_name', header: 'Category' },
    { key: 'daily_rate', header: 'Daily rate', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.daily_rate} /> },
    { key: 'deposit_amount', header: 'Deposit', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.deposit_amount} /> },
    {
      key: 'availability',
      header: 'Status',
      width: COL.status,
      render: (row) => <StatusBadge value={row.availability} />,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      width: COL.actions,
      truncate: false,
      render: (row) => (
        <Button
          variant="secondary"
          className="px-3 py-1.5 text-xs"
          onClick={(event) => openStatusModal(event, row)}
        >
          Change status
        </Button>
      ),
    },
  ];
}

// The "All" state: a viewport-filling bento, never a table (Penalties'
// instructor pattern — the table only renders once a facet is chosen);
// mounted only while no availability/category/search is active, so the
// summary fetch and the list fetch never run for a view that isn't
// showing.
//
// 4-column 'fill-chart-last': a row of cards, then two stretched tiles —
// fleet utilization (rented ÷ rentable, a DERIVED ratio the cards can't
// show — how much of the earning fleet is actually earning) beside the
// fleet composition strip. Both center their slim content in the
// stretched body.
const SUMMARY_SKELETON = [
  { kind: 'card' },
  { kind: 'card' },
  { kind: 'card' },
  { kind: 'card' },
  { kind: 'chart', colSpan: 2 },
  { kind: 'chart', colSpan: 2 },
];

function InventorySummary({ refreshKey }) {
  const { data, loading, error } = useSummary(getInventorySummary, [refreshKey]);

  const availabilityRows = data?.by_availability ?? [];
  const stripData = availabilityRows.map((row) => ({ name: row.availability, value: row.count }));
  const unitTotal = stripData.reduce((sum, row) => sum + Number(row.value), 0);

  // Utilization looks only at the RENTABLE fleet (Available + Rented Out)
  // — a unit in maintenance or retirement can't earn, so counting it
  // would understate how hard the working fleet is actually working.
  const countOf = (availability) => Number(availabilityRows.find((row) => row.availability === availability)?.count ?? 0);
  const rentedOut = countOf('Rented Out');
  const rentable = rentedOut + countOf('Available');
  const utilizationPct = rentable > 0 ? Math.round((rentedOut / rentable) * 100) : 0;

  const tiles = data
    ? [
        ...availabilityRows.map((row) => ({
          key: row.availability,
          card: {
            label: row.availability,
            count: row.count,
            // No secondary line for inventory cards (undefined) — unlike
            // Deposits or Penalties, a unit count alone is the whole story.
            secondary: undefined,
            tone: row.count === 0 ? 'muted' : 'default',
            accent: toneOf(row.availability),
            to: `/inventory?availability=${encodeURIComponent(row.availability)}`,
          },
        })),
        {
          key: 'utilization',
          colSpan: 2,
          content: (
            <TrendTile label="Fleet utilization" total={`${utilizationPct}%`} subLabel="of rentable units out">
              <div className="flex h-full flex-col justify-center">
                {rentable === 0 ? (
                  <p className="py-4 text-center text-sm text-gray-500">No rentable units yet.</p>
                ) : (
                  <CompositionStrip
                    data={[
                      { name: 'Rented Out', value: rentedOut },
                      { name: 'Available', value: rentable - rentedOut },
                    ]}
                    colors={STATUS_CHART_COLORS}
                  />
                )}
              </div>
            </TrendTile>
          ),
        },
        {
          key: 'composition',
          colSpan: 2,
          content: (
            <TrendTile label="Fleet composition" total={unitTotal} subLabel="units">
              <div className="flex h-full flex-col justify-center">
                <CompositionStrip data={stripData} colors={STATUS_CHART_COLORS} emptyMessage="No inventory yet." />
              </div>
            </TrendTile>
          ),
        },
      ]
    : [];

  return (
    <ListSummary
      loading={loading}
      error={error}
      columns={4}
      layout="fill-chart-last"
      tiles={tiles}
      skeleton={SUMMARY_SKELETON}
    />
  );
}

// The filtered/full view: one paginated table for whatever facet(s) are
// active — a single availability, or "All results" when the active facet
// is category/search alone. Owns the "Change status" modal too — rows
// (and therefore status changes) only exist here, and keeping reload()
// local means a status change refreshes the very table it happened in
// without any cross-view plumbing.
function InventoryTable({ availability, category, search, refreshKey, onRowClick }) {
  const [statusTarget, setStatusTarget] = useState(null); // unit row pending a status change
  const [statusChoice, setStatusChoice] = useState('');
  const [statusError, setStatusError] = useState('');
  const [statusPending, setStatusPending] = useState(false);

  const fetchUnits = useCallback(
    ({ page, pageSize }) =>
      listInventory({
        availability: availability || undefined,
        category: category || undefined,
        search: search || undefined,
        page,
        pageSize,
      }),
    [availability, category, search]
  );
  const {
    rows: units,
    total,
    page,
    pageSize,
    loading,
    error: loadError,
    setPage,
    setPageSize,
    reload,
  } = usePaginatedList(fetchUnits, { availability, category, search, refreshKey }, { persist: true });

  function openStatusModal(event, row) {
    event.stopPropagation();
    setStatusError('');
    setStatusChoice('');
    setStatusTarget(row);
  }

  async function handleConfirmStatus() {
    if (!statusTarget || !statusChoice) return;
    setStatusPending(true);
    setStatusError('');
    try {
      await setUnitAvailability(statusTarget.inventory_id, statusChoice);
      setStatusTarget(null);
      await reload();
    } catch (err) {
      setStatusError(err instanceof ApiError ? err.message : 'Could not update status. Please try again.');
    } finally {
      setStatusPending(false);
    }
  }

  const statusActionDisabled = statusTarget
    ? statusTarget.availability === 'Rented Out' || statusTarget.availability === 'Retired'
    : false;

  const columns = buildColumns(openStatusModal);
  const title = availability || 'All results';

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
            rows={units}
            rowKey="inventory_id"
            onRowClick={onRowClick}
            rowClassName={rowClassName}
            emptyMessage="No units match the current filters."
          />
          <Pagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} onPageSizeChange={setPageSize} />
        </div>
      </TableSection>

      <Modal
        open={statusTarget !== null}
        onClose={() => !statusPending && setStatusTarget(null)}
        title="Change status"
        footer={
          statusActionDisabled ? (
            <Button variant="secondary" onClick={() => setStatusTarget(null)}>
              Close
            </Button>
          ) : (
            <>
              <Button variant="secondary" onClick={() => setStatusTarget(null)} disabled={statusPending}>
                Cancel
              </Button>
              <Button variant="primary" loading={statusPending} disabled={!statusChoice} onClick={handleConfirmStatus}>
                Confirm
              </Button>
            </>
          )
        }
      >
        <div className="flex flex-col gap-3">
          <p className="text-sm text-gray-600">
            <span className="font-medium text-gray-900">{statusTarget?.serial_number}</span> — {statusTarget?.model}
          </p>

          {statusActionDisabled ? (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-700 ring-1 ring-inset ring-amber-600/20">
              {statusTarget?.availability === 'Rented Out'
                ? 'This unit is currently rented out — its status changes through the return flow.'
                : 'This unit is retired and cannot be reactivated here.'}
            </p>
          ) : (
            <>
              <Field label="New status">
                <Select
                  enumKey="manualAvailabilityTargets"
                  placeholder="Select a status"
                  value={statusChoice}
                  onChange={(e) => setStatusChoice(e.target.value)}
                  disabled={statusPending}
                />
              </Field>
              {/* 'Under Maintenance' used to be an option here, and it set the
                  flag with no work order behind it — leaving a unit held for a
                  reason nobody recorded. Booking the job is now the only way
                  in, and completing or cancelling it is the way out. */}
              <p className="text-sm text-gray-500">
                Sending this unit for service?{' '}
                <Link
                  to={`/maintenance?inventory=${statusTarget?.inventory_id}`}
                  className="font-medium text-accent-600 hover:text-accent-700"
                >
                  Book maintenance instead
                </Link>{' '}
                — that holds the unit and records what the work is.
              </p>
            </>
          )}

          {statusError && (
            <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
              {statusError}
            </p>
          )}
        </div>
      </Modal>
    </>
  );
}

export default function Inventory() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [categories, setCategories] = useState([]);

  // Filter state is DERIVED from the URL, not seeded into useState — pill,
  // card, and category clicks push a history entry via setSearchParams, so
  // browser Back pops to the previous view (the summary), refresh keeps
  // the current one, and deep-links (dashboard stat tiles, scanner lookup)
  // land pre-filtered. The old read-once-on-mount idiom broke exactly the
  // Back case (same rationale as Penalties.jsx).
  const availability = searchParams.get('availability') || '';
  const category = searchParams.get('category') || '';
  const search = searchParams.get('search') || '';

  // The search TEXT INPUT keeps local state + debounce (unlike
  // availability/category, which are plain pills/selects with no typing
  // lag to smooth) — it also syncs FROM url changes so a scanner deep-link
  // (?search=<serial>) that lands while already on /inventory (a search-
  // param update, not a remount) still populates the box.
  const [searchInput, setSearchInput] = useState(search);
  useEffect(() => {
    setSearchInput(search);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const debounceRef = useRef(null);

  function setAvailabilityFilter(value) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set('availability', value);
      else next.delete('availability');
      return next;
    });
  }

  function setCategoryFilter(value) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set('category', value);
      else next.delete('category');
      return next;
    });
  }

  // Pill/card/category-select changes push a history entry
  // (setAvailabilityFilter/setCategoryFilter above); keystrokes replace so
  // typing doesn't pollute history the way it would if every debounced
  // character pushed its own Back-able entry.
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

  useEffect(
    () => () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    },
    []
  );

  function clearFilters() {
    setSearchInput('');
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('search');
      next.delete('category');
      return next;
    });
  }

  // Category list for the filter bar and the form dropdown.
  useEffect(() => {
    listCategories()
      .then(setCategories)
      .catch(() => setCategories([]));
  }, []);

  const [modalMode, setModalMode] = useState(null); // null | 'create' | 'edit'
  const [editingUnit, setEditingUnit] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);

  function openCreateModal() {
    setEditingUnit(null);
    setModalMode('create');
  }

  function openEditModal(row) {
    setEditingUnit(row);
    setModalMode('edit');
  }

  function closeModal() {
    setModalMode(null);
  }

  function handleUnitSaved() {
    setModalMode(null);
    // Bumps both the summary (useSummary dep) and the table (folded into
    // its filters, resetting page 1) without either view needing a handle
    // on the other's reload — a create/edit from either state refreshes
    // both once the operator switches back to it.
    setRefreshKey((k) => k + 1);
  }

  const showSummary = !availability && !category && !search;

  // Carries the current filter state into the label-sheet route so the
  // printed sheet matches exactly what's on screen (deep-linkable). QR
  // label printing is temporarily hidden from the UI (kept in source — the
  // /inventory/labels route is unchanged), so this stays computed-but-
  // unused, same as before this conversion.
  const labelSheetParams = new URLSearchParams();
  if (availability) labelSheetParams.set('availability', availability);
  if (category) labelSheetParams.set('category', category);
  if (search) labelSheetParams.set('search', search);
  // eslint-disable-next-line no-unused-vars
  const labelSheetQuery = labelSheetParams.toString();

  return (
    <div className="flex flex-col gap-5 lg:min-h-full">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold text-gray-900">Inventory</h1>
          <p className="mt-0.5 text-sm text-gray-500">Every serialized unit and its current availability.</p>
        </div>
        <div className="flex gap-2">
          {/* QR label printing temporarily hidden from the UI (kept in
              source — the /inventory/labels route is unchanged). */}
          <Button variant="primary" icon={<PlusIcon />} onClick={openCreateModal}>
            New Unit
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <FilterPills options={FILTERS} value={availability} onChange={setAvailabilityFilter} />

        {/* The category select and search box stay visible in both the
            summary and table states — simpler than splitting the toolbar
            per view, and it's how this page already laid out before this
            conversion. A search/category value is itself what flips
            showSummary off, so typing or picking a category here always
            drops straight to the table. */}
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          <div className="max-w-sm flex-1 min-w-[220px]">
            <Field label="Search">
              <TextInput
                type="search"
                placeholder="Serial, model, or brand…"
                value={searchInput}
                onChange={(event) => handleSearchChange(event.target.value)}
                aria-label="Search inventory"
              />
            </Field>
          </div>
          <div className="w-full sm:w-56">
            <Field label="Category">
              <Select
                options={categories.map((c) => ({ value: String(c.category_id), label: c.name }))}
                placeholder="All categories"
                value={category}
                onChange={(e) => setCategoryFilter(e.target.value)}
              />
            </Field>
          </div>
          {(searchInput || category) && (
            <Button variant="ghost" onClick={clearFilters}>
              Clear filters
            </Button>
          )}
        </div>
      </div>

      {showSummary ? (
        <InventorySummary refreshKey={refreshKey} />
      ) : (
        <InventoryTable
          key={`${availability}|${category}|${search}`}
          availability={availability}
          category={category}
          search={search}
          refreshKey={refreshKey}
          onRowClick={openEditModal}
        />
      )}

      <InventoryFormModal
        open={modalMode !== null}
        onClose={closeModal}
        mode={modalMode ?? 'create'}
        initialValues={editingUnit}
        onSaved={handleUnitSaved}
      />
    </div>
  );
}
