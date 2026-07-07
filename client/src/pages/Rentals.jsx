import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { listRentals, listOverdueRentals } from '../api/rentals.js';
import { ApiError } from '../api/client.js';
import { formatMoney, formatDate } from '../lib/format.js';
import Table from '../components/Table.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import Spinner from '../components/Spinner.jsx';
import Button from '../components/Button.jsx';
import Field from '../components/form/Field.jsx';
import Select from '../components/form/Select.jsx';

const TABS = [
  { key: 'all', label: 'All' },
  { key: 'overdue', label: 'Overdue' },
];

export default function Rentals() {
  const navigate = useNavigate();
  const [tab, setTab] = useState('all');
  const [statusFilter, setStatusFilter] = useState('');
  const [rentals, setRentals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const load = useCallback(async (activeTab, status) => {
    setLoading(true);
    setLoadError('');
    try {
      const rows = activeTab === 'overdue' ? await listOverdueRentals() : await listRentals({ status: status || undefined });
      setRentals(rows);
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'Could not load rentals. Please try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(tab, statusFilter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, statusFilter]);

  function handleTabChange(nextTab) {
    setTab(nextTab);
    if (nextTab === 'overdue') {
      setStatusFilter('');
    }
  }

  const baseColumns = [
    { key: 'rental_id', header: 'ID', render: (row) => <span className="font-medium text-gray-900">#{row.rental_id}</span> },
    { key: 'customer_name', header: 'Customer' },
    { key: 'rental_date', header: 'Rental date', render: (row) => formatDate(row.rental_date) },
    { key: 'expected_return_date', header: 'Expected return', render: (row) => formatDate(row.expected_return_date) },
    {
      key: 'actual_return_date',
      header: 'Actual return',
      render: (row) => (row.actual_return_date ? formatDate(row.actual_return_date) : <span className="text-gray-400">— out</span>),
    },
    { key: 'status', header: 'Status', render: (row) => <StatusBadge value={row.status} /> },
    { key: 'item_count', header: 'Items', align: 'center' },
    { key: 'total_amount', header: 'Total', align: 'right', render: (row) => formatMoney(row.total_amount) },
  ];

  const columns =
    tab === 'overdue'
      ? [
          ...baseColumns.slice(0, 5),
          {
            key: 'days_overdue',
            header: 'Days overdue',
            align: 'center',
            render: (row) => <span className="font-semibold text-red-700">{row.days_overdue}</span>,
          },
          ...baseColumns.slice(5),
        ]
      : baseColumns;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold text-gray-900">Rentals</h1>
          <p className="mt-0.5 text-sm text-gray-500">Every rental transaction, from checkout to return.</p>
        </div>
        <Button variant="primary" onClick={() => navigate('/rentals/new')}>
          New Rental
        </Button>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="inline-flex w-fit rounded-md border border-gray-200 bg-white p-1 shadow-card">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => handleTabChange(t.key)}
              className={`rounded px-4 py-1.5 text-sm font-medium transition-colors ${
                tab === t.key ? 'bg-accent-600 text-white shadow-card' : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === 'all' && (
          <div className="w-full sm:w-56">
            <Field label="Status">
              <Select
                enumKey="rentalStatus"
                placeholder="All statuses"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              />
            </Field>
          </div>
        )}
      </div>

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
        <Table
          columns={columns}
          rows={rentals}
          rowKey="rental_id"
          onRowClick={(row) => navigate(`/rentals/${row.rental_id}`)}
          emptyMessage={tab === 'overdue' ? 'No overdue rentals right now.' : 'No rentals match the current filter.'}
        />
      )}
    </div>
  );
}
