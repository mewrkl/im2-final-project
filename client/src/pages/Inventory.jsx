import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { listInventory, setUnitAvailability } from '../api/inventory.js';
import { listCategories } from '../api/categories.js';
import { ApiError } from '../api/client.js';
import { COL } from '../lib/tableWidths.js';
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
import Spinner from '../components/Spinner.jsx';
import Field from '../components/form/Field.jsx';
import TextInput from '../components/form/TextInput.jsx';
import Select from '../components/form/Select.jsx';

// Every availability ENUM value gets its own full section — the shop's
// physical stock is small and bounded (unlike Rentals/Deposits/Penalties'
// unbounded terminal history), so none of the four needs a preview->drill
// treatment; "All" simply shows all four in full.
const AVAILABILITY_VALUES = ['Available', 'Rented Out', 'Under Maintenance', 'Retired'];
const FILTERS = [{ value: '', label: 'All' }, ...AVAILABILITY_VALUES.map((v) => ({ value: v, label: v }))];

export default function Inventory() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [categories, setCategories] = useState([]);

  // Deep-link contract from the sidebar's "Scan unit" lookup and the
  // Dashboard "Available units" stat tile: ?search=<serial> / ?availability=
  // pre-fill the search box / filter pill. Read once on mount.
  const [searchInput, setSearchInput] = useState(searchParams.get('search') || '');
  const [searchFilter, setSearchFilter] = useState((searchParams.get('search') || '').trim());
  const [filter, setFilterState] = useState(searchParams.get('availability') || '');
  const [categoryFilter, setCategoryFilterState] = useState(searchParams.get('category') || '');

  // A scan while already sitting on /inventory doesn't remount the page —
  // react-router just updates the existing route's search params — so the
  // mount-only useState reads above miss it. Sync on every ?search= change.
  useEffect(() => {
    const paramSearch = searchParams.get('search');
    if (paramSearch === null) return;
    setSearchInput(paramSearch);
    setSearchFilter(paramSearch.trim());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Mirrors Reports.jsx's round-trip idiom, scoped to both the
  // availability AND category keys so every other param already in the
  // URL survives too.
  function setFilter(value) {
    setFilterState(value);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set('availability', value);
      else next.delete('availability');
      return next;
    });
  }

  function setCategoryFilter(value) {
    setCategoryFilterState(value);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set('category', value);
      else next.delete('category');
      return next;
    });
  }

  const [modalMode, setModalMode] = useState(null); // null | 'create' | 'edit'
  const [editingUnit, setEditingUnit] = useState(null);

  const [statusTarget, setStatusTarget] = useState(null); // unit row pending a status change
  const [statusChoice, setStatusChoice] = useState('');
  const [statusError, setStatusError] = useState('');
  const [statusPending, setStatusPending] = useState(false);

  const debounceRef = useRef(null);

  // ---- "All" grouped sections ---------------------------------------------
  // One fetch per availability value, each carrying the current category +
  // search filters. Four fixed hook calls (never conditional, never looped)
  // — the availability value is baked into each fetcher closure below.
  function fetchSection(availability) {
    return ({ page, pageSize }) =>
      listInventory({
        availability,
        category: categoryFilter || undefined,
        search: searchFilter || undefined,
        page,
        pageSize,
      });
  }
  const availableSection = useSectionList(fetchSection('Available'), [categoryFilter, searchFilter], { pageSize: 100 });
  const rentedOutSection = useSectionList(fetchSection('Rented Out'), [categoryFilter, searchFilter], { pageSize: 100 });
  const maintenanceSection = useSectionList(fetchSection('Under Maintenance'), [categoryFilter, searchFilter], { pageSize: 100 });
  const retiredSection = useSectionList(fetchSection('Retired'), [categoryFilter, searchFilter], { pageSize: 100 });
  const sections = [availableSection, rentedOutSection, maintenanceSection, retiredSection];

  // ---- single-status full paginated view -----------------------------------
  const fetchUnits = useCallback(
    ({ page, pageSize }) =>
      listInventory({
        availability: filter || undefined,
        category: categoryFilter || undefined,
        search: searchFilter || undefined,
        page,
        pageSize,
      }),
    [filter, categoryFilter, searchFilter]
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
  } = usePaginatedList(
    fetchUnits,
    { availability: filter, category: categoryFilter, search: searchFilter },
    { persist: true }
  );

  // Category list for the filter bar and the form dropdown.
  useEffect(() => {
    listCategories()
      .then(setCategories)
      .catch(() => setCategories([]));
  }, []);

  // Round-trips to ?search= so refresh/back/copy-URL preserve a typed
  // search the same way availability and category already do.
  function handleSearchChange(value) {
    setSearchInput(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      const trimmed = value.trim();
      setSearchFilter(trimmed);
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        if (trimmed) next.set('search', trimmed);
        else next.delete('search');
        return next;
      });
    }, 300);
  }

  useEffect(() => () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
  }, []);

  function clearFilters() {
    setSearchInput('');
    setSearchFilter('');
    setCategoryFilter('');
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('search');
      return next;
    });
  }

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

  async function handleUnitSaved() {
    setModalMode(null);
    await reload();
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

  const columns = [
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

  const rowClassName = (row) => (row.availability === 'Retired' ? 'opacity-60' : '');
  const showAll = filter === '';

  // Carries the current filter state into the label-sheet route so the
  // printed sheet matches exactly what's on screen (deep-linkable).
  const labelSheetParams = new URLSearchParams();
  if (filter) labelSheetParams.set('availability', filter);
  if (categoryFilter) labelSheetParams.set('category', categoryFilter);
  if (searchFilter) labelSheetParams.set('search', searchFilter);
  const labelSheetQuery = labelSheetParams.toString();

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold text-gray-900">Inventory</h1>
          <p className="mt-0.5 text-sm text-gray-500">Every serialized unit and its current availability.</p>
        </div>
        <div className="flex gap-2">
          <Link to={`/inventory/labels${labelSheetQuery ? `?${labelSheetQuery}` : ''}`}>
            <Button variant="secondary">Print labels</Button>
          </Link>
          <Button variant="primary" icon={<PlusIcon />} onClick={openCreateModal}>
            New Unit
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <FilterPills options={FILTERS} value={filter} onChange={setFilter} />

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
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
              />
            </Field>
          </div>
          {(searchInput || categoryFilter) && (
            <Button variant="ghost" onClick={clearFilters}>
              Clear filters
            </Button>
          )}
        </div>
      </div>

      {showAll ? (
        <div className="flex flex-col gap-6">
          {AVAILABILITY_VALUES.map((availability, i) => (
            <TableSection
              key={availability}
              title={availability}
              count={sections[i].total}
              onViewAll={sections[i].total > sections[i].rows.length ? () => setFilter(availability) : undefined}
              loading={sections[i].loading}
              error={sections[i].error}
              columns={columns}
              rows={sections[i].rows}
              rowKey="inventory_id"
              onRowClick={openEditModal}
              rowClassName={rowClassName}
              emptyMessage={`No units are currently ${availability}.`}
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
          {loading ? (
            <div className="flex justify-center py-16">
              <Spinner size="lg" />
            </div>
          ) : (
            <>
              <Table
                columns={columns}
                rows={units}
                rowKey="inventory_id"
                onRowClick={openEditModal}
                rowClassName={rowClassName}
                emptyMessage="No units match the current filters."
              />
              <Pagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} onPageSizeChange={setPageSize} />
            </>
          )}
        </>
      )}

      <InventoryFormModal
        open={modalMode !== null}
        onClose={closeModal}
        mode={modalMode ?? 'create'}
        initialValues={editingUnit}
        onSaved={handleUnitSaved}
      />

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
              <Button
                variant="primary"
                loading={statusPending}
                disabled={!statusChoice}
                onClick={handleConfirmStatus}
              >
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
            <Field label="New status">
              <Select
                enumKey="manualAvailabilityTargets"
                placeholder="Select a status"
                value={statusChoice}
                onChange={(e) => setStatusChoice(e.target.value)}
                disabled={statusPending}
              />
            </Field>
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
