import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { getCustomer, listCustomerRentals } from '../api/customers.js';
import { ApiError } from '../api/client.js';
import { formatDate } from '../lib/format.js';
import { rentalDisplayStatus } from '../lib/settlement.js';
import Table from '../components/Table.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import Spinner from '../components/Spinner.jsx';
import MoneyCell from '../components/MoneyCell.jsx';
import { COL } from '../lib/tableWidths.js';

function Detail({ label, children }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-gray-400">{label}</dt>
      <dd className="mt-0.5 text-sm text-gray-900">{children}</dd>
    </div>
  );
}

const RENTAL_COLUMNS = [
  { key: 'rental_id', header: 'ID', width: COL.id, render: (row) => <span className="font-medium text-gray-900">#{row.rental_id}</span> },
  { key: 'rental_date', header: 'Rental date', width: COL.date, render: (row) => formatDate(row.rental_date) },
  { key: 'expected_return_date', header: 'Expected return', width: COL.date, render: (row) => formatDate(row.expected_return_date) },
  {
    key: 'actual_return_date',
    header: 'Actual return',
    width: COL.date,
    render: (row) => (row.actual_return_date ? formatDate(row.actual_return_date) : <span className="text-gray-400">— out</span>),
  },
  // Returned rows wear their derived settlement state, same as the Rentals
  // table (lib/settlement.js) — one vocabulary everywhere rentals list.
  { key: 'status', header: 'Status', width: COL.status, render: (row) => <StatusBadge value={rentalDisplayStatus(row)} /> },
  { key: 'item_count', header: 'Items', align: 'center', width: COL.count },
  { key: 'total_amount', header: 'Subtotal', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.total_amount} /> },
];

export default function CustomerDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [customer, setCustomer] = useState(null);
  const [rentals, setRentals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setNotFound(false);
    setLoadError('');
    try {
      const [customerRow, rentalRows] = await Promise.all([getCustomer(id), listCustomerRentals(id)]);
      setCustomer(customerRow);
      setRentals(rentalRows);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setNotFound(true);
      } else {
        setLoadError(err instanceof ApiError ? err.message : 'Could not load this customer. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="flex flex-col gap-5">
      <div>
        <Link to="/customers" className="text-sm font-medium text-accent-600 hover:text-accent-700">
          ← Back to Customers
        </Link>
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
      ) : notFound ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-gray-200 bg-white px-6 py-24 text-center shadow-card">
          <h2 className="text-lg font-semibold text-gray-900">Customer not found</h2>
          <p className="mt-1 text-sm text-gray-500">It may have been removed, or the link is incorrect.</p>
        </div>
      ) : (
        customer && (
          <div className="flex flex-col gap-5">
            <div className="rounded-lg border border-gray-200 bg-white p-6 shadow-card">
              <div className="flex items-center gap-3">
                <h1 className="text-lg font-semibold text-gray-900">
                  {customer.last_name}, {customer.first_name}
                </h1>
                <StatusBadge value={customer.is_active ? 'Active' : 'Inactive'} />
              </div>

              <dl className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Detail label="Phone">{customer.phone || <span className="text-gray-400">—</span>}</Detail>
                <Detail label="Email">{customer.email || <span className="text-gray-400">—</span>}</Detail>
                <Detail label="Address">{customer.address || <span className="text-gray-400">—</span>}</Detail>
                <Detail label="Gov-ID on file">
                  {customer.gov_id_type && customer.gov_id_last4 ? (
                    <span>
                      {customer.gov_id_type}{' '}
                      <span className="tracking-wider text-gray-500">••••{customer.gov_id_last4}</span>
                    </span>
                  ) : (
                    <span className="text-gray-400">none on file</span>
                  )}
                </Detail>
              </dl>
            </div>

            <div>
              <h2 className="mb-2 text-sm font-semibold text-gray-900">Rental history</h2>
              <Table
                columns={RENTAL_COLUMNS}
                rows={rentals}
                rowKey="rental_id"
                onRowClick={(row) => navigate(`/rentals/${row.rental_id}`)}
                emptyMessage="No rentals yet."
              />
            </div>
          </div>
        )
      )}
    </div>
  );
}
