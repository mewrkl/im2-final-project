import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { listInventory, setUnitAvailability } from '../api/inventory.js';
import { listCategories } from '../api/categories.js';
import { ApiError } from '../api/client.js';
import { COL } from '../lib/tableWidths.js';
import { toneOf } from '../lib/statusTones.js';
import MoneyCell from '../components/MoneyCell.jsx';
import { usePaginatedList } from '../hooks/usePaginatedList.js';
import { useSectionList } from '../hooks/useSectionList.js';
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

// Every availability ENUM value gets its own preview section, same
// preview→drill model as the other list pages: a 5-row preview plus a
// "View all →" that flips the top filter pill to that status for the full
// paginated table.
const AVAILABILITY_VALUES = ['Available', 'Rented Out', 'Under Maintenance', 'Retired'];
const FILTERS = [{ value: '', label: 'All' }, ...AVAILABILITY_VALUES.map((v) => ({ value: v, label: v }))];

// Closed bars carry these so the collapsed landing reads as an index of the
// fleet, not four bare words. Static: they say what the state MEANS for a
// serialized unit, which the count beside them can't, and they need no
// extra request to stay true.
const SECTION_SUMMARY = {
  Available: 'Free to book, sitting in the fleet',
  'Rented Out': 'Checked out on an active rental',
  'Under Maintenance': 'Held for service, not bookable',
  Retired: 'Decommissioned — end of its service life',
};

const rowClassName = (row) => (row.availability === 'Retired' ? 'opacity-60' : '');

function buildColumns(openStatusModal) {
  return [
    { key: 'serial_number', header: 'Serial #', width: COL.serial, render: (row) => <span className="font-medium text-gray-900">{row.serial_number}</span> },
    { key: 'model', header: 'Model' },
    { key: 'brand', header: 'Brand', render: (row) => row.brand || <span className="text-gray-400">—</span> },
    { key: 'category_name', header: 'Category' },
    { key: 'daily_rate', header: 'Daily rate', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.daily_rate} /> },
    { key: 'deposit_amount', header: 'Deposit', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.deposit_amount} /> },
    {
      key: 'availability',
      header: 'Status',
      // COL.stage, not COL.status: this cell stacks a link under the pill, the
      // same shape (and so the same track width) as the maintenance queue's
      // stage column. COL.status is cut to the 'Under Maintenance' pill exactly.
      width: COL.stage,
      truncate: false, // renders a link — must not be clipped by the truncate wrapper
      // A unit under maintenance is only half a story on this page: the row says
      // it is out of service, the log says why and for how long. Link the two so
      // the fleet can be tracked from Inventory alone.
      render: (row) => (
        <div className="flex flex-col items-start gap-1">
          <StatusBadge value={row.availability} />
          {row.availability === 'Under Maintenance' && (
            <Link
              to={`/maintenance?inventory=${row.inventory_id}`}
              onClick={(event) => event.stopPropagation()} // the row click opens the edit modal
              className="text-xs font-medium text-accent-600 hover:text-accent-700"
            >
              View log →
            </Link>
          )}
        </div>
      ),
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

export default function Inventory() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [categories, setCategories] = useState([]);

  // Filter state is DERIVED from the URL, not seeded into useState — pill,
  // "View all →", and category clicks push a history entry via
  // setSearchParams, so browser Back pops to the previous view, refresh
  // keeps the current one, and deep-links (dashboard stat tiles, scanner
  // lookup) land pre-filtered. The old read-once-on-mount idiom broke
  // exactly the Back case.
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

  const [modalMode, setModalMode] = useState(null); // null | 'create' | 'edit'
  const [editingUnit, setEditingUnit] = useState(null);
  // Bumped after a save or a status change so both the grouped sections and
  // the paginated table refetch — the modals live at page level, so a
  // change can happen from either view.
  const [refreshKey, setRefreshKey] = useState(0);

  const [statusTarget, setStatusTarget] = useState(null); // unit row pending a status change
  const [statusChoice, setStatusChoice] = useState('');
  const [statusError, setStatusError] = useState('');
  const [statusPending, setStatusPending] = useState(false);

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

  // Pill/category-select changes push a history entry; keystrokes replace
  // so typing doesn't pollute history the way it would if every debounced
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
    setRefreshKey((k) => k + 1);
  }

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
      setRefreshKey((k) => k + 1);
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

  // Computed above the fetch hooks because it also GATES them: only the view
  // actually on screen gets to spend requests. Category/search narrow the
  // grouped sections rather than collapsing the page, so only
  // `?availability=` flips this.
  const showAll = availability === '';

  // ---- "All" grouped sections ---------------------------------------------
  // One fetch per availability value, each carrying the current category +
  // search filters. Four fixed hook calls (never conditional, never looped)
  // — the availability value is baked into each fetcher closure below.
  function fetchSection(value) {
    return ({ page, pageSize }) =>
      listInventory({
        availability: value,
        category: category || undefined,
        search: search || undefined,
        page,
        pageSize,
      });
  }
  const sectionOpts = { pageSize: 5, enabled: showAll };
  const availableSection = useSectionList(fetchSection('Available'), [category, search, refreshKey], sectionOpts);
  const rentedOutSection = useSectionList(fetchSection('Rented Out'), [category, search, refreshKey], sectionOpts);
  const maintenanceSection = useSectionList(fetchSection('Under Maintenance'), [category, search, refreshKey], sectionOpts);
  const retiredSection = useSectionList(fetchSection('Retired'), [category, search, refreshKey], sectionOpts);
  const sections = [availableSection, rentedOutSection, maintenanceSection, retiredSection];

  // ---- single-status full paginated view -----------------------------------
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
  } = usePaginatedList(
    fetchUnits,
    { availability, category, search, refreshKey },
    { persist: true, enabled: !showAll }
  );

  // Carries the current filter state into the label-sheet route so the
  // printed sheet matches exactly what's on screen (deep-linkable). QR
  // label printing is temporarily hidden from the UI (kept in source — the
  // /inventory/labels route is unchanged), so this stays computed-but-
  // unused.
  const labelSheetParams = new URLSearchParams();
  if (availability) labelSheetParams.set('availability', availability);
  if (category) labelSheetParams.set('category', category);
  if (search) labelSheetParams.set('search', search);
  // eslint-disable-next-line no-unused-vars
  const labelSheetQuery = labelSheetParams.toString();

  return (
    <div className="flex flex-col gap-5">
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

      {showAll ? (
        // Collapsed on landing, one bar per availability value — gap-3, not
        // gap-6 — closed bars are a list and want to read as one.
        <div className="flex flex-col gap-3">
          {AVAILABILITY_VALUES.map((value, i) => (
            <TableSection
              key={value}
              collapsible
              title={value}
              // Widest title on this page is "Under Maintenance"; the title
              // slot is sized to hold it so the counts line up in one column,
              // and the label group is sized to hold title + count so the
              // captions line up in the next.
              titleWidthClass="w-40"
              labelWidthClass="w-56"
              tone={toneOf(value)}
              summary={SECTION_SUMMARY[value]}
              // Suppressed while loading — a collapsed bar must not assert
              // "0" before its own fetch lands.
              count={sections[i].loading ? undefined : sections[i].total}
              onViewAll={sections[i].total > sections[i].rows.length ? () => setAvailabilityFilter(value) : undefined}
              loading={sections[i].loading}
              error={sections[i].error}
              columns={columns}
              rows={sections[i].rows}
              rowKey="inventory_id"
              onRowClick={openEditModal}
              rowClassName={rowClassName}
              emptyMessage={`No units are currently ${value}.`}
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
          <TableSection title={availability} count={loading ? undefined : total} loading={loading}>
            <div className="flex flex-col gap-3">
              <Table
                columns={columns}
                rows={units}
                rowKey="inventory_id"
                onRowClick={openEditModal}
                rowClassName={rowClassName}
                emptyMessage="No units match the current filters."
              />
              <Pagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} onPageSizeChange={setPageSize} />
            </div>
          </TableSection>
        </>
      )}

      <InventoryFormModal
        open={modalMode !== null}
        onClose={closeModal}
        mode={modalMode ?? 'create'}
        initialValues={editingUnit}
        onSaved={handleUnitSaved}
      />

      {/* Page-level, not inside a table: rows exist in the grouped sections
          too, so the status modal has to outlive either view. */}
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
    </div>
  );
}
