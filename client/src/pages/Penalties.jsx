import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { listPenalties } from '../api/penalties.js';
import { ApiError } from '../api/client.js';
import { formatMoney, formatDate } from '../lib/format.js';
import Table from '../components/Table.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import Spinner from '../components/Spinner.jsx';
import Field from '../components/form/Field.jsx';
import Select from '../components/form/Select.jsx';
import PenaltyResolveModal from '../components/PenaltyResolveModal.jsx';
import { useEnums } from '../context/EnumsContext.jsx';

export default function Penalties() {
  const navigate = useNavigate();
  const enums = useEnums();
  // Filter options = every penaltyStatus enum value (ADR-0004) plus one
  // UI-only 'all' sentinel, mirroring Deposits.jsx and the server's
  // `?status=all` convention.
  const statusOptions = [...(enums?.penaltyStatus ?? []), { value: 'all', label: 'All' }];
  const [statusFilter, setStatusFilter] = useState('Pending');
  const [penalties, setPenalties] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [selectedId, setSelectedId] = useState(null);

  const load = useCallback(async (status) => {
    setLoading(true);
    setLoadError('');
    try {
      const rows = await listPenalties({ status: status === 'Pending' ? undefined : status });
      setPenalties(rows);
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'Could not load penalties. Please try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(statusFilter);
  }, [load, statusFilter]);

  function closeModal(resolved) {
    setSelectedId(null);
    if (resolved) load(statusFilter);
  }

  const columns = [
    { key: 'penalty_id', header: 'Penalty', render: (row) => <span className="font-medium text-gray-900">#{row.penalty_id}</span> },
    {
      key: 'rental_id',
      header: 'Rental',
      render: (row) => (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            navigate(`/rentals/${row.rental_id}`);
          }}
          className="font-medium text-accent-600 hover:text-accent-700"
        >
          #{row.rental_id}
        </button>
      ),
    },
    { key: 'customer_name', header: 'Customer' },
    { key: 'days_overdue', header: 'Days overdue', align: 'center' },
    { key: 'daily_penalty_rate', header: 'Daily rate', align: 'right', render: (row) => formatMoney(row.daily_penalty_rate) },
    { key: 'penalty_amount', header: 'Amount', align: 'right', render: (row) => formatMoney(row.penalty_amount) },
    { key: 'status', header: 'Status', render: (row) => <StatusBadge value={row.status} /> },
    {
      key: 'resolution_method',
      header: 'Method',
      render: (row) => row.resolution_method || <span className="text-gray-400">—</span>,
    },
    { key: 'assessed_at', header: 'Assessed', render: (row) => formatDate(row.assessed_at) },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-lg font-semibold text-gray-900">Penalties</h1>
        <p className="mt-0.5 text-sm text-gray-500">Late-return charges awaiting settlement or waiver.</p>
      </div>

      <div className="w-full sm:w-56">
        <Field label="Status">
          <Select options={statusOptions} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} />
        </Field>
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
          rows={penalties}
          rowKey="penalty_id"
          onRowClick={(row) => setSelectedId(row.penalty_id)}
          emptyMessage={statusFilter === 'Pending' ? 'No penalties are currently Pending.' : 'No penalties match the current filter.'}
        />
      )}

      <PenaltyResolveModal
        penaltyId={selectedId}
        open={selectedId !== null}
        onClose={() => closeModal(false)}
        onResolved={() => closeModal(true)}
      />
    </div>
  );
}
