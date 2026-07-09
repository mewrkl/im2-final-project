import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import QRCode from 'qrcode';
import { listInventory } from '../api/inventory.js';
import { ApiError } from '../api/client.js';
import Spinner from '../components/Spinner.jsx';
import Button from '../components/Button.jsx';

const MAX_LABELS = 100;

function Label({ unit, qrDataUri }) {
  return (
    <div className="flex flex-col items-center gap-1 border border-gray-300 p-3 text-center" style={{ breakInside: 'avoid' }}>
      {qrDataUri ? (
        <img src={qrDataUri} alt={`QR code for ${unit.serial_number}`} className="h-24 w-24" />
      ) : (
        <div className="flex h-24 w-24 items-center justify-center">
          <Spinner size="md" />
        </div>
      )}
      <p className="mt-1 text-sm font-semibold text-gray-900">{unit.serial_number}</p>
      <p className="text-xs text-gray-600">
        {unit.brand ? `${unit.brand} ` : ''}
        {unit.model}
      </p>
    </div>
  );
}

export default function LabelSheet() {
  const [searchParams] = useSearchParams();
  const availability = searchParams.get('availability') || undefined;
  const category = searchParams.get('category') || undefined;
  const search = searchParams.get('search') || undefined;

  const [units, setUnits] = useState([]);
  const [total, setTotal] = useState(0);
  const [qrByUnit, setQrByUnit] = useState({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      setLoadError('');
      try {
        const result = await listInventory({ availability, category, search, page: 1, pageSize: MAX_LABELS });
        if (cancelled) return;
        setUnits(result.rows);
        setTotal(result.total);
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof ApiError ? err.message : 'Could not load units for labels. Please try again.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [availability, category, search]);

  useEffect(() => {
    if (units.length === 0) return undefined;
    let cancelled = false;

    setQrByUnit({});
    Promise.all(
      units.map((unit) =>
        QRCode.toDataURL(unit.serial_number).then((dataUri) => [unit.inventory_id, dataUri]),
      ),
    ).then((entries) => {
      if (cancelled) return;
      setQrByUnit(Object.fromEntries(entries));
    });

    return () => {
      cancelled = true;
    };
  }, [units]);

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 p-4 sm:p-8">
      <div className="no-print flex items-center justify-between">
        <Link to="/inventory" className="text-sm font-medium text-accent-600 hover:text-accent-700">
          ← Back to Inventory
        </Link>
        {units.length > 0 && (
          <Button variant="primary" onClick={() => window.print()}>
            Print
          </Button>
        )}
      </div>

      <div className="no-print">
        <h1 className="text-lg font-semibold text-gray-900">QR Label Sheet</h1>
        <p className="mt-0.5 text-sm text-gray-500">Printable serial-number labels for the current inventory filter.</p>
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
      ) : units.length === 0 ? (
        !loadError && (
          <div className="flex flex-col items-center justify-center rounded-lg border border-gray-200 bg-white px-6 py-24 text-center shadow-card">
            <h2 className="text-lg font-semibold text-gray-900">No units match this filter</h2>
            <p className="mt-1 text-sm text-gray-500">Adjust the inventory filters and try again.</p>
          </div>
        )
      ) : (
        <div className="print-page flex flex-col gap-4">
          {total > units.length && (
            <p role="note" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-700 ring-1 ring-inset ring-amber-600/20">
              Showing first {units.length} of {total} — narrow the filter to include the rest.
            </p>
          )}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 print:grid-cols-4 print:gap-2">
            {units.map((unit) => (
              <Label key={unit.inventory_id} unit={unit} qrDataUri={qrByUnit[unit.inventory_id]} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
