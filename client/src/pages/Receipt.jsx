import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { getRental } from '../api/rentals.js';
import { listDamage } from '../api/damage.js';
import { getSettings } from '../api/settings.js';
import { ApiError } from '../api/client.js';
import { formatMoney, formatDate } from '../lib/format.js';
import { rentalDisplayStatus } from '../lib/settlement.js';
import Spinner from '../components/Spinner.jsx';
import Button from '../components/Button.jsx';
import StatusBadge from '../components/StatusBadge.jsx';

// A returned line is only eligible for a damage assessment once its
// return_condition is Damaged or Lost — mirrors RentalDetail.jsx.
const DAMAGE_ELIGIBLE_CONDITIONS = ['Damaged', 'Lost'];

function Field({ label, children }) {
  return (
    <div>
      <p className="text-[10px] font-medium uppercase tracking-wide text-gray-500">{label}</p>
      <p className="mt-0.5 text-sm text-gray-900">{children}</p>
    </div>
  );
}

export default function Receipt() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();

  const [rental, setRental] = useState(null);
  const [settings, setSettings] = useState(null);
  const [damageByLine, setDamageByLine] = useState({});
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState('');

  const autoPrinted = useRef(false);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      setNotFound(false);
      setLoadError('');
      try {
        const [rentalRow, settingsRow] = await Promise.all([getRental(id), getSettings()]);
        if (cancelled) return;

        const damagedLines = rentalRow.items.filter((item) => DAMAGE_ELIGIBLE_CONDITIONS.includes(item.return_condition));
        let damageMap = {};
        if (damagedLines.length > 0) {
          const rows = await Promise.all(
            damagedLines.map((item) => listDamage({ rentalItem: item.rental_item_id }).catch(() => [])),
          );
          damagedLines.forEach((item, index) => {
            damageMap[item.rental_item_id] = rows[index];
          });
        }
        if (cancelled) return;

        setRental(rentalRow);
        setSettings(settingsRow);
        setDamageByLine(damageMap);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 404) {
          setNotFound(true);
        } else {
          setLoadError(err instanceof ApiError ? err.message : 'Could not load this receipt. Please try again.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    if (loading || loadError || notFound || !rental) return;
    if (searchParams.get('print') !== '1') return;
    if (autoPrinted.current) return;
    autoPrinted.current = true;
    window.print();
  }, [loading, loadError, notFound, rental, searchParams]);

  const isSettled = !!rental?.actual_return_date;

  // Total damage charged to the customer across every assessed line —
  // matches DepositResolveModal's suggestion.damage_charges basis, since
  // that (not repair_cost) is what actually comes out of the deposit.
  const totalDamageCharge = Object.values(damageByLine)
    .flat()
    .reduce((sum, a) => sum + Number(a.charge_to_customer ?? 0), 0);

  let arithmetic = null;
  if (rental?.deposit && rental.deposit.resolved_at && rental.deposit.refund_amount !== null) {
    const depositAmount = Number(rental.deposit.amount);
    const penaltyAmount = rental.penalty ? Number(rental.penalty.penalty_amount) : 0;
    const naiveRefund = depositAmount - penaltyAmount - totalDamageCharge;
    const recordedRefund = Number(rental.deposit.refund_amount);
    if (Math.abs(naiveRefund - recordedRefund) < 0.01) {
      arithmetic = { depositAmount, penaltyAmount, totalDamageCharge, refund: recordedRefund };
    }
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-4 sm:p-8">
      <div className="no-print flex items-center justify-between gap-4">
        <Link to={rental ? `/rentals/${rental.rental_id}` : '/rentals'} className="text-sm font-medium text-accent-600 hover:text-accent-700">
          ← Back to rental
        </Link>
        {rental && (
          <div className="flex flex-col items-end gap-1">
            <Button
              variant="primary"
              onClick={() => window.print()}
              title='In the print dialog, choose "Save as PDF" as the destination.'
            >
              Print · Save as PDF
            </Button>
            {/* Browsers give no way to pre-select the PDF destination — this
                is the only way to point the user at the right dropdown item. */}
            <p className="text-xs text-gray-500">
              Tip: choose &quot;Save as PDF&quot; as the destination in the print dialog.
            </p>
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
      ) : notFound ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-gray-200 bg-white px-6 py-24 text-center shadow-card">
          <h2 className="text-lg font-semibold text-gray-900">Rental not found</h2>
          <p className="mt-1 text-sm text-gray-500">It may have been removed, or the link is incorrect.</p>
          <Link to="/rentals" className="mt-4 text-sm font-medium text-accent-600 hover:text-accent-700">
            ← Back to Rentals
          </Link>
        </div>
      ) : (
        rental && (
          <div className="print-page rounded-lg border border-gray-200 bg-white p-8 text-gray-900 shadow-card">
            <div className="flex flex-col items-center gap-1 border-b border-gray-200 pb-6 text-center">
              <h1 className="text-2xl font-bold">{settings?.shop_name || 'Rental Shop'}</h1>
              {settings?.shop_address && <p className="text-sm text-gray-600">{settings.shop_address}</p>}
              {settings?.shop_phone && <p className="text-sm text-gray-600">{settings.shop_phone}</p>}
              <p className="mt-3 text-xs font-semibold uppercase tracking-widest text-gray-500">Rental Receipt</p>
            </div>

            <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
              <Field label="Rental #">{rental.rental_id}</Field>
              <Field label="Status">
                {/* Derived settlement word for a closed rental (Completed /
                    Unsettled / Balance owed), not the bare 'Returned'. */}
                <StatusBadge value={rentalDisplayStatus(rental)} />
              </Field>
              <Field label="Rental date">{formatDate(rental.rental_date)}</Field>
              <Field label="Expected return">{formatDate(rental.expected_return_date)}</Field>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-4 border-t border-gray-100 pt-4 sm:grid-cols-4">
              <Field label="Customer">
                {rental.customer_first_name} {rental.customer_last_name}
              </Field>
              <Field label="Phone">{rental.customer_phone || '—'}</Field>
              <Field label="Gov-ID on file">
                {rental.customer_gov_id_type && rental.customer_gov_id_last4
                  ? `${rental.customer_gov_id_type} ••••${rental.customer_gov_id_last4}`
                  : 'none on file'}
              </Field>
              <Field label="Handled by">{rental.staff_name}</Field>
            </div>

            <div className="mt-6">
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="border-b-2 border-gray-300 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
                    <th className="py-2 pr-2">Serial</th>
                    <th className="py-2 pr-2">Item</th>
                    <th className="py-2 pr-2">Category</th>
                    <th className="py-2 pr-2 text-right">Daily rate</th>
                    <th className="py-2 pl-2 text-right">Subtotal</th>
                  </tr>
                </thead>
                <tbody>
                  {rental.items.map((item) => (
                    <tr key={item.rental_item_id} className="border-b border-gray-100">
                      <td className="py-2 pr-2 font-medium">{item.serial_number}</td>
                      <td className="py-2 pr-2">
                        {item.brand ? `${item.brand} ` : ''}
                        {item.model}
                      </td>
                      <td className="py-2 pr-2 text-gray-600">{item.category_name}</td>
                      <td className="py-2 pr-2 text-right">{formatMoney(item.daily_rate)}</td>
                      <td className="py-2 pl-2 text-right">{formatMoney(item.line_subtotal)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-gray-300 font-semibold">
                    <td colSpan={4} className="py-2 pr-2 text-right">
                      Subtotal
                    </td>
                    <td className="py-2 pl-2 text-right">{formatMoney(rental.total_amount)}</td>
                  </tr>
                  {rental.deposit && (
                    <>
                      <tr>
                        <td colSpan={4} className="py-1 pr-2 text-right text-gray-600">
                          Deposit
                        </td>
                        <td className="py-1 pl-2 text-right text-gray-600">{formatMoney(rental.deposit.amount)}</td>
                      </tr>
                      <tr className="border-t border-gray-200 font-semibold">
                        <td colSpan={4} className="py-2 pr-2 text-right">
                          Total collected at checkout
                        </td>
                        <td className="py-2 pl-2 text-right">
                          {formatMoney(Number(rental.total_amount) + Number(rental.deposit.amount))}
                        </td>
                      </tr>
                    </>
                  )}
                </tfoot>
              </table>
            </div>

            <div className="mt-6 border-t border-gray-100 pt-4">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-gray-500">Deposit</h2>
              {rental.deposit ? (
                <div className="mt-2 grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <Field label="Amount held">{formatMoney(rental.deposit.amount)}</Field>
                  <Field label="Collected via">
                    {rental.deposit.collection_method}
                    {rental.deposit.reference_no ? ` · ${rental.deposit.reference_no}` : ''}
                  </Field>
                  <Field label="Status">
                    <StatusBadge value={rental.deposit.status} />
                  </Field>
                  <Field label="Resolved at">
                    {rental.deposit.resolved_at ? formatDate(rental.deposit.resolved_at) : '—'}
                  </Field>
                </div>
              ) : (
                <p className="mt-2 text-sm text-gray-500">No deposit.</p>
              )}
            </div>

            {isSettled && (
              <div className="mt-6 border-t-2 border-dashed border-gray-300 pt-5">
                <h2 className="text-sm font-bold uppercase tracking-wide text-gray-900">Settlement</h2>

                <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <Field label="Actual return">{formatDate(rental.actual_return_date)}</Field>
                </div>

                <div className="mt-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Return condition</p>
                  <ul className="mt-2 flex flex-col gap-1 text-sm">
                    {rental.items.map((item) => (
                      <li key={item.rental_item_id} className="flex items-center justify-between border-b border-gray-50 py-1">
                        <span>
                          {item.serial_number} — {item.brand ? `${item.brand} ` : ''}
                          {item.model}
                        </span>
                        <StatusBadge value={item.return_condition || 'Good'} />
                      </li>
                    ))}
                  </ul>
                </div>

                {rental.penalty && (
                  <div className="mt-4">
                    <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Late penalty</p>
                    <p className="mt-1 text-sm text-gray-700">
                      {rental.penalty.days_overdue} day(s) overdue × {formatMoney(rental.penalty.daily_penalty_rate)}/day ={' '}
                      <span className="font-medium text-gray-900">{formatMoney(rental.penalty.penalty_amount)}</span>
                    </p>
                    <p className="mt-1 text-sm text-gray-600">
                      <StatusBadge value={rental.penalty.status} />
                      {rental.penalty.resolution_method ? ` · ${rental.penalty.resolution_method}` : ''}
                      {rental.penalty.resolution_method === 'Separate Payment' && rental.penalty.payment_method
                        ? ` (${rental.penalty.payment_method}${rental.penalty.reference_no ? ` · ${rental.penalty.reference_no}` : ''})`
                        : ''}
                    </p>
                  </div>
                )}

                {Object.entries(damageByLine).some(([, rows]) => rows.length > 0) && (
                  <div className="mt-4">
                    <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Damage charges</p>
                    <ul className="mt-1 flex flex-col gap-2 text-sm">
                      {rental.items.map((item) => {
                        const rows = damageByLine[item.rental_item_id] || [];
                        return rows.map((assessment) => (
                          <li key={assessment.assessment_id} className="border-b border-gray-50 pb-2">
                            <div className="flex items-center justify-between">
                              <span className="font-medium">{item.serial_number}</span>
                              <span className="text-gray-900">{formatMoney(assessment.charge_to_customer)}</span>
                            </div>
                            <p className="text-xs text-gray-500">{assessment.description}</p>
                            {/* Repair cost is no longer collected at damage time; only older
                                assessments that carry a figure still print it. */}
                            {Number(assessment.repair_cost) > 0 && (
                              <p className="text-xs text-gray-400">Repair cost: {formatMoney(assessment.repair_cost)}</p>
                            )}
                          </li>
                        ));
                      })}
                    </ul>
                  </div>
                )}

                {rental.deposit && rental.deposit.resolved_at && (
                  <div className="mt-4">
                    <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Deposit resolution</p>
                    {arithmetic && (arithmetic.penaltyAmount > 0 || arithmetic.totalDamageCharge > 0) ? (
                      <p className="mt-1 text-sm text-gray-700">
                        {formatMoney(arithmetic.depositAmount)} − {formatMoney(arithmetic.penaltyAmount)} (penalty) − {formatMoney(arithmetic.totalDamageCharge)} (damage) ={' '}
                        <span className="font-medium text-gray-900">{formatMoney(arithmetic.refund)}</span>
                      </p>
                    ) : (
                      <p className="mt-1 text-sm text-gray-700">
                        Refund: <span className="font-medium text-gray-900">{formatMoney(rental.deposit.refund_amount)}</span>
                      </p>
                    )}
                    <p className="mt-1 text-sm text-gray-600">
                      <StatusBadge value={rental.deposit.status} /> ·{' '}
                      {rental.deposit.refund_method
                        ? `Refunded via ${rental.deposit.refund_method}${
                            rental.deposit.refund_reference_no ? ` · ${rental.deposit.refund_reference_no}` : ''
                          }`
                        : 'no refund method recorded'}{' '}
                      · resolved {formatDate(rental.deposit.resolved_at)}
                    </p>
                    {rental.deposit.uncovered_status === 'Paid' && (
                      <p className="mt-1 text-sm text-gray-600">
                        Balance paid via {rental.deposit.balance_method}
                        {rental.deposit.balance_reference_no ? ` · ${rental.deposit.balance_reference_no}` : ''}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            <p className="mt-8 text-center text-xs text-gray-400">Thank you for renting with us.</p>
          </div>
        )
      )}
    </div>
  );
}
