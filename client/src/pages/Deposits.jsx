import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { listDeposits } from '../api/deposits.js';
import { ApiError } from '../api/client.js';
import { formatMoney, formatDate } from '../lib/format.js';
import Table from '../components/Table.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import Spinner from '../components/Spinner.jsx';
import Field from '../components/form/Field.jsx';
import Select from '../components/form/Select.jsx';
import DepositResolveModal from '../components/DepositResolveModal.jsx';
import { useEnums } from '../context/EnumsContext.jsx';

export default function Deposits() {
  const navigate = useNavigate();
  const enums = useEnums();
  // Filter options = every depositStatus enum value (ADR-0004 — never
  // hard-coded) plus one UI-only 'all' sentinel appended at the end, mirroring
  // the server's `?status=all` opt-into-history convention.
  const statusOptions = [...(enums?.depositStatus ?? []), { value: 'all', label: 'All' }];
  const [statusFilter, setStatusFilter] = useState('Held');
  const [deposits, setDeposits] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [selectedId, setSelectedId] = useState(null);

  const load = useCallback(async (status) => {
    setLoading(true);
    setLoadError('');
    try {
      const rows = await listDeposits({ status: status === 'Held' ? undefined : status });
      setDeposits(rows);
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'Could not load deposits. Please try again.');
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
    { key: 'deposit_id', header: 'Deposit', render: (row) => <span className="font-medium text-gray-900">#{row.deposit_id}</span> },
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
    { key: 'rental_status', header: 'Rental status', render: (row) => <StatusBadge value={row.rental_status} /> },
    { key: 'amount', header: 'Amount', align: 'right', render: (row) => formatMoney(row.amount) },
    { key: 'status', header: 'Deposit status', render: (row) => <StatusBadge value={row.status} /> },
    {
      key: 'refund_amount',
      header: 'Refunded',
      align: 'right',
      render: (row) => (row.status === 'Held' ? <span className="text-gray-400">—</span> : formatMoney(row.refund_amount)),
    },
    {
      key: 'resolved_at',
      header: 'Resolved',
      render: (row) => (row.resolved_at ? formatDate(row.resolved_at) : <span className="text-gray-400">—</span>),
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-lg font-semibold text-gray-900">Deposits</h1>
        <p className="mt-0.5 text-sm text-gray-500">Held liabilities awaiting refund, forfeiture, or partial resolution.</p>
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
          rows={deposits}
          rowKey="deposit_id"
          onRowClick={(row) => setSelectedId(row.deposit_id)}
          emptyMessage={statusFilter === 'Held' ? 'No deposits are currently Held.' : 'No deposits match the current filter.'}
        />
      )}

      <DepositResolveModal
        depositId={selectedId}
        open={selectedId !== null}
        onClose={() => closeModal(false)}
        onResolved={() => closeModal(true)}
      />
    </div>
  );
}
