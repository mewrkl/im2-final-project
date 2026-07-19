import { useCallback, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts';
import { getCustomersSummary, listCustomers, setCustomerActive } from '../api/customers.js';
import { ApiError } from '../api/client.js';
import { usePaginatedList } from '../hooks/usePaginatedList.js';
import { useSummary } from '../hooks/useSummary.js';
import Table from '../components/Table.jsx';
import TableSection from '../components/TableSection.jsx';
import Pagination from '../components/Pagination.jsx';
import FilterPills from '../components/FilterPills.jsx';
import Modal from '../components/Modal.jsx';
import CustomerFormModal from '../components/CustomerFormModal.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import Button from '../components/Button.jsx';
import { PlusIcon } from '../components/icons.jsx';
import TextInput from '../components/form/TextInput.jsx';
import ListSummary from '../components/ListSummary.jsx';
import TrendTile from '../components/charts/TrendTile.jsx';
import { toneOf } from '../lib/statusTones.js';
import { COL } from '../lib/tableWidths.js';

// Active/inactive filter pill — mirrors Staff's ACTIVE_FILTERS idiom.
const ACTIVE_FILTERS = [
  { value: '', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' },
];

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Builds the trailing 6 calendar months' 'YYYY-MM' keys ending at the local
// current month — integer month/year math only, never a Date object mutated
// across the boundary (mirrors Dashboard.jsx's localIsoDaysAgo rationale:
// stay on the LOCAL calendar the DB server's CURDATE() also uses, never UTC).
function lastSixMonthKeys() {
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth(); // 0-11
  const keys = [];
  for (let i = 5; i >= 0; i--) {
    let month = currentMonth - i;
    let year = currentYear;
    while (month < 0) {
      month += 12;
      year -= 1;
    }
    keys.push(`${year}-${String(month + 1).padStart(2, '0')}`);
  }
  return keys;
}

function shortMonthLabel(key) {
  const month = Number(String(key).slice(5, 7));
  return MONTH_NAMES[month - 1] ?? key;
}

// The server only returns months that actually had a new customer
// (db/customers.js's newPerMonth) — fills the other months in with zero so
// the bar chart shows a real 6-month axis instead of a sparse one (same
// rationale as Dashboard's fillLast30Days).
function fillLastSixMonths(rows) {
  const byMonth = new Map((rows ?? []).map((row) => [row.month, Number(row.count)]));
  return lastSixMonthKeys().map((month) => ({ month, count: byMonth.get(month) ?? 0 }));
}

function NewCustomersTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  const value = payload[0].value;
  return (
    <div className="rounded-md border border-gray-200 bg-white px-3 py-2 text-sm shadow-panel">
      <p className="font-medium text-gray-900">{shortMonthLabel(label)}</p>
      <p className="text-gray-600">
        <span className="font-semibold text-gray-900">{value}</span> new customer{value === 1 ? '' : 's'}
      </p>
    </div>
  );
}

function formatGovId(row) {
  if (!row.gov_id_type || !row.gov_id_last4) {
    return <span className="text-gray-400">—</span>;
  }
  return (
    <span>
      {row.gov_id_type} <span className="tracking-wider text-gray-500">••••{row.gov_id_last4}</span>
    </span>
  );
}

function buildColumns({ openEditModal, requestToggle }) {
  return [
    {
      key: 'name',
      header: 'Name',
      render: (row) => (
        <span className="font-medium text-gray-900">
          {row.last_name}, {row.first_name}
        </span>
      ),
    },
    { key: 'phone', header: 'Phone', width: COL.phone, render: (row) => row.phone || <span className="text-gray-400">—</span> },
    { key: 'email', header: 'Email', render: (row) => row.email || <span className="text-gray-400">—</span> },
    { key: 'gov_id', header: 'Gov-ID', width: COL.serial, render: formatGovId },
    {
      key: 'status',
      header: 'Status',
      width: COL.status,
      render: (row) => <StatusBadge value={row.is_active ? 'Active' : 'Inactive'} />,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      width: COL.actions,
      truncate: false,
      render: (row) => (
        <div className="flex justify-end gap-2">
          <Button
            variant="secondary"
            className="px-3 py-1.5 text-xs"
            onClick={(event) => {
              event.stopPropagation();
              openEditModal(row);
            }}
          >
            Edit
          </Button>
          <Button
            variant={row.is_active ? 'secondary' : 'primary'}
            className="px-3 py-1.5 text-xs"
            onClick={(event) => {
              event.stopPropagation();
              requestToggle(row);
            }}
          >
            {row.is_active ? 'Deactivate' : 'Reactivate'}
          </Button>
        </div>
      ),
    },
  ];
}

// The "All customers" state: one viewport-filling bento, never a table
// (instructor pattern — the table only renders once a filter or search is
// active). Mounted only while showSummary is true, so the summary fetch
// and the list fetch never run for a view that isn't showing.
//
// 4-column 'fill-chart-last' bento: a row of cards with Total as the hero
// metric (an info tile, not a status — no accent dot), then the 6-month
// trend absorbs the rest of the viewport.
const SUMMARY_SKELETON = [
  { kind: 'card' },
  { kind: 'card' },
  { kind: 'card' },
  { kind: 'card' },
  { kind: 'chart', colSpan: 4 },
];

function CustomersSummary({ refreshKey }) {
  const { data, loading, error } = useSummary(getCustomersSummary, [refreshKey]);

  const chartData = fillLastSixMonths(data?.new_per_month);
  const hasNewCustomers = chartData.some((row) => row.count > 0);
  const sixMonthTotal = chartData.reduce((sum, row) => sum + row.count, 0);

  const tiles = data
    ? [
        // Info tiles (Total, New this month): not filterable views, so no
        // `to` — SummaryCard renders a plain div instead of a Link.
        { key: 'total', card: { label: 'Total customers', count: data.total, size: 'hero' } },
        {
          key: 'active',
          card: {
            label: 'Active',
            count: data.active,
            tone: data.active === 0 ? 'muted' : 'default',
            accent: toneOf('Active'),
            to: '/customers?active=active',
          },
        },
        {
          key: 'inactive',
          card: {
            label: 'Inactive',
            count: data.inactive,
            tone: data.inactive === 0 ? 'muted' : 'default',
            accent: toneOf('Inactive'),
            to: '/customers?active=inactive',
          },
        },
        { key: 'new_this_month', card: { label: 'New this month', count: data.new_this_month } },
        {
          key: 'trend',
          colSpan: 4,
          content: (
            <TrendTile label="New customers — last 6 months" total={sixMonthTotal} subLabel="joined">
              {hasNewCustomers ? (
                <ResponsiveContainer width="100%" height="100%" minHeight={180}>
                  <BarChart data={chartData} margin={{ top: 4, right: 8, left: 0, bottom: 4 }}>
                    <CartesianGrid vertical={false} stroke="#e2e8f0" />
                    <XAxis
                      dataKey="month"
                      tickLine={false}
                      axisLine={{ stroke: '#e2e8f0' }}
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      tickFormatter={shortMonthLabel}
                    />
                    <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={32} tick={{ fontSize: 11, fill: '#64748b' }} />
                    <Tooltip content={<NewCustomersTooltip />} cursor={{ fill: '#f1f5f9' }} />
                    <Bar dataKey="count" fill="#2955c7" radius={[3, 3, 0, 0]} maxBarSize={24} />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <p className="py-8 text-center text-sm text-gray-500">No new customers in the last 6 months.</p>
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
      columns={4}
      layout="fill-chart-last"
      tiles={tiles}
      skeleton={SUMMARY_SKELETON}
    />
  );
}

// The filtered/searched view: one full paginated table. `key`'d by the
// parent on active+search+refreshKey, so a filter change or a post-save
// bump both remount this component and trigger a fresh fetch — the same
// `key={filter}` idiom Penalties.jsx uses, extended with the refresh signal
// a create/edit/toggle needs to reach a table that isn't the one that
// triggered it (e.g. saving from the summary view's Add-customer button).
function CustomersTable({ active, search, openEditModal, requestToggle }) {
  const navigate = useNavigate();
  const isActiveParam = active === '' ? undefined : active === 'active';
  const columns = buildColumns({ openEditModal, requestToggle });

  const fetchCustomers = useCallback(
    ({ page, pageSize }) => listCustomers(search, { isActive: isActiveParam, page, pageSize }),
    [search, isActiveParam]
  );
  const {
    rows: customers,
    total,
    page,
    pageSize,
    loading,
    error: loadError,
    setPage,
    setPageSize,
  } = usePaginatedList(fetchCustomers, { search, isActive: isActiveParam }, { persist: true });

  const title = active === 'active' ? 'Active' : active === 'inactive' ? 'Inactive' : 'All results';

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
            rows={customers}
            rowKey="customer_id"
            onRowClick={(row) => navigate(`/customers/${row.customer_id}`)}
            emptyMessage={search ? 'No customers match your search.' : 'No customers registered yet.'}
          />
          <Pagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} onPageSizeChange={setPageSize} />
        </div>
      </TableSection>
    </>
  );
}

export default function Customers() {
  const [searchParams, setSearchParams] = useSearchParams();

  // Active/inactive filter is URL-derived (pill/card clicks push a history
  // entry, so browser Back pops to the previous view).
  const active = ['active', 'inactive'].includes(searchParams.get('active')) ? searchParams.get('active') : '';
  // Search is also URL-derived for the deep-link/refresh cases, but the
  // input itself keeps local state for responsive typing; the debounced
  // write below uses `replace: true` so every keystroke doesn't spam the
  // history stack the way a pill/card click's `push` is meant to.
  const search = searchParams.get('search') || '';
  const [searchInput, setSearchInput] = useState(search);
  const debounceRef = useRef(null);

  const showSummary = !active && !search;

  // Bumped after a create/edit/activate-toggle so both the summary (its
  // counts) and whichever table is currently mounted (its rows) refetch —
  // the modals live here, not inside CustomersTable, precisely because a
  // save can happen from the summary view (Add customer) where no table is
  // mounted to reload itself.
  const [refreshKey, setRefreshKey] = useState(0);

  const [modalMode, setModalMode] = useState(null); // null | 'create' | 'edit'
  const [editingCustomer, setEditingCustomer] = useState(null);

  const [confirmTarget, setConfirmTarget] = useState(null); // customer row pending activate/deactivate
  const [confirmPending, setConfirmPending] = useState(false);
  const [confirmError, setConfirmError] = useState('');

  function setActiveFilter(value) {
    // Preserves the current search text across a pill switch — pill clicks
    // narrow the active/inactive facet, not the search facet.
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set('active', value);
      else next.delete('active');
      return next;
    });
  }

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

  function openCreateModal() {
    setEditingCustomer(null);
    setModalMode('create');
  }

  function openEditModal(row) {
    setEditingCustomer(row);
    setModalMode('edit');
  }

  function closeModal() {
    setModalMode(null);
  }

  function handleCustomerSaved() {
    setModalMode(null);
    setRefreshKey((k) => k + 1);
  }

  async function handleConfirmToggle() {
    if (!confirmTarget) return;
    setConfirmPending(true);
    setConfirmError('');
    try {
      await setCustomerActive(confirmTarget.customer_id, !confirmTarget.is_active);
      setConfirmTarget(null);
      setRefreshKey((k) => k + 1);
    } catch (err) {
      // Keep the confirm dialog open so the staffer can retry, but show why
      // it failed instead of just stopping the spinner silently.
      setConfirmError(err instanceof ApiError ? err.message : 'Could not update this customer. Please try again.');
    } finally {
      setConfirmPending(false);
    }
  }

  function requestToggle(row) {
    setConfirmError('');
    setConfirmTarget(row);
  }

  return (
    <div className="flex flex-col gap-5 lg:min-h-full">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold text-gray-900">Customers</h1>
          <p className="mt-0.5 text-sm text-gray-500">
            Search by name, phone, or gov-ID reference (last 4 digits or full number).
          </p>
        </div>
        <Button variant="primary" icon={<PlusIcon />} onClick={openCreateModal}>
          New Customer
        </Button>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <FilterPills options={ACTIVE_FILTERS} value={active} onChange={setActiveFilter} />
        <div className="max-w-sm sm:w-72">
          <TextInput
            type="search"
            placeholder="Search customers…"
            value={searchInput}
            onChange={(event) => handleSearchChange(event.target.value)}
            aria-label="Search customers"
          />
        </div>
      </div>

      {showSummary ? (
        <CustomersSummary refreshKey={refreshKey} />
      ) : (
        <CustomersTable
          key={`${active}|${search}|${refreshKey}`}
          active={active}
          search={search}
          openEditModal={openEditModal}
          requestToggle={requestToggle}
        />
      )}

      <CustomerFormModal
        open={modalMode !== null}
        onClose={closeModal}
        mode={modalMode ?? 'create'}
        initialValues={editingCustomer}
        onSaved={handleCustomerSaved}
      />

      <Modal
        open={confirmTarget !== null}
        onClose={() => !confirmPending && setConfirmTarget(null)}
        title={confirmTarget?.is_active ? 'Deactivate customer?' : 'Reactivate customer?'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmTarget(null)} disabled={confirmPending}>
              Cancel
            </Button>
            <Button
              variant={confirmTarget?.is_active ? 'danger' : 'primary'}
              loading={confirmPending}
              onClick={handleConfirmToggle}
            >
              {confirmTarget?.is_active ? 'Deactivate' : 'Reactivate'}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-2">
          <p className="text-sm text-gray-600">
            {confirmTarget?.is_active
              ? `${confirmTarget?.first_name} ${confirmTarget?.last_name} will be blocked from new rentals until reactivated.`
              : `${confirmTarget?.first_name} ${confirmTarget?.last_name} will be able to rent equipment again.`}
          </p>
          {confirmError && (
            <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
              {confirmError}
            </p>
          )}
        </div>
      </Modal>
    </div>
  );
}
