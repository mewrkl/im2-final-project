import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { getRental, returnRental } from '../api/rentals.js';
import { listDamage } from '../api/damage.js';
import { ApiError } from '../api/client.js';
import { formatMoney, formatDate } from '../lib/format.js';
import { rentalDisplayStatus } from '../lib/settlement.js';
import Table from '../components/Table.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import Spinner from '../components/Spinner.jsx';
import Modal from '../components/Modal.jsx';
import Button from '../components/Button.jsx';
import Select from '../components/form/Select.jsx';
import FormActions from '../components/form/FormActions.jsx';
import DepositResolveModal from '../components/DepositResolveModal.jsx';
import PenaltyResolveModal from '../components/PenaltyResolveModal.jsx';
import DamageModal from '../components/DamageModal.jsx';
import { useToast } from '../context/ToastContext.jsx';
import MoneyCell from '../components/MoneyCell.jsx';
import { COL } from '../lib/tableWidths.js';

// Rentals still out are the only ones eligible for the return dialog (F9,
// structure.md §3.1) — the server re-checks this on the locked row anyway,
// this just keeps the button from appearing on rows that can never submit.
const RETURNABLE_STATUSES = ['Active', 'Overdue'];

// A returned line is only eligible for a damage assessment once its
// return_condition is Damaged or Lost (damage.service.js's eligibility
// table) — a Good line never shows the affordance.
const DAMAGE_ELIGIBLE_CONDITIONS = ['Damaged', 'Lost'];

// Mirrors the server's rental-state guard on deposit resolution
// (deposits.service.js's RESOLVABLE_RENTAL_STATUSES) — a Held deposit can
// only be resolved once the rental is closed out (Returned), not while
// it's merely Overdue. A customer who never returns is closed out through
// the return flow below, marking the missing units Lost.
const DEPOSIT_RESOLVABLE_RENTAL_STATUSES = ['Returned'];

function Card({ title, children, className = '' }) {
  return (
    <div className={`rounded-lg border border-gray-200 bg-white p-6 shadow-card ${className}`}>
      {title && <h2 className="mb-4 text-sm font-semibold text-gray-900">{title}</h2>}
      {children}
    </div>
  );
}

function Detail({ label, children }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-gray-400">{label}</dt>
      <dd className="mt-0.5 text-sm text-gray-900">{children}</dd>
    </div>
  );
}

export default function RentalDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { showToast } = useToast();
  // Dashboard row clicks (Dashboard.jsx) pass this so the back link can
  // return there instead of the Rentals list. Absent on every other entry
  // point, including a hard refresh (router state doesn't survive one) —
  // "Back to Rentals" is the correct fallback in all of those cases.
  const fromDashboard = location.state?.from === 'dashboard';
  const backTo = fromDashboard ? '/' : '/rentals';
  const backLabel = fromDashboard ? '← Back to Dashboard' : '← Back to Rentals';
  const [rental, setRental] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState('');

  // Return dialog (F9) — one Select per line, keyed by rental_item_id;
  // defaults to 'Good' whenever the dialog is (re)opened.
  const [returnModalOpen, setReturnModalOpen] = useState(false);
  const [returnConditions, setReturnConditions] = useState({});
  const [returnSubmitting, setReturnSubmitting] = useState(false);
  const [returnError, setReturnError] = useState('');
  const [returnErrorStatus, setReturnErrorStatus] = useState(null);

  // The shared resolve modals, opened from this page's deposit/penalty
  // cards. Booleans, not ids: both modals fetch their own
  // data by the current rental's deposit_id/penalty_id.
  const [depositModalOpen, setDepositModalOpen] = useState(false);
  const [penaltyModalOpen, setPenaltyModalOpen] = useState(false);

  // Damage — one modal reused for both "record" (no assessmentId yet) and
  // "view" (assessmentId set), keyed by which line's affordance opened it.
  // `assessments` maps rental_item_id -> its assessment row, or null once
  // confirmed absent; a key missing entirely means still loading.
  const [assessments, setAssessments] = useState({});
  const [damageTarget, setDamageTarget] = useState(null);

  const loadAssessments = useCallback(async (items) => {
    const eligible = items.filter((item) => DAMAGE_ELIGIBLE_CONDITIONS.includes(item.return_condition));
    if (eligible.length === 0) {
      setAssessments({});
      return;
    }
    setAssessments({});
    const rows = await Promise.all(
      eligible.map((item) => listDamage({ rentalItem: item.rental_item_id }).catch(() => [])),
    );
    const next = {};
    eligible.forEach((item, index) => {
      // The ACTIVE one, not merely the newest: a line whose only assessment
      // was voided is unpriced again, and the server already treats it that
      // way (it re-blocks deposit resolution). Taking [0] here would show a
      // withdrawn charge as if it still stood.
      next[item.rental_item_id] = rows[index].find((row) => row.status === 'Active') ?? null;
    });
    setAssessments(next);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setNotFound(false);
    setLoadError('');
    try {
      const row = await getRental(id);
      setRental(row);
      await loadAssessments(row.items);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setNotFound(true);
      } else {
        setLoadError(err instanceof ApiError ? err.message : 'Could not load this rental. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  }, [id, loadAssessments]);

  useEffect(() => {
    load();
  }, [load]);

  function openReturnModal() {
    setReturnError('');
    setReturnErrorStatus(null);
    setReturnConditions(Object.fromEntries(rental.items.map((item) => [item.rental_item_id, 'Good'])));
    setReturnModalOpen(true);
  }

  function closeReturnModal() {
    setReturnModalOpen(false);
    // A 409 means the server's view of this rental has moved on (already
    // returned by someone else) — refetch so the page reflects reality.
    if (returnErrorStatus === 409) {
      load();
    }
  }

  function setLineCondition(rentalItemId, condition) {
    setReturnConditions((prev) => ({ ...prev, [rentalItemId]: condition }));
  }

  async function submitReturn(event) {
    event.preventDefault();
    setReturnError('');
    setReturnErrorStatus(null);
    setReturnSubmitting(true);
    try {
      const payload = {
        items: rental.items.map((item) => ({
          rental_item_id: item.rental_item_id,
          return_condition: returnConditions[item.rental_item_id] ?? 'Good',
        })),
      };
      const result = await returnRental(rental.rental_id, payload);
      setReturnModalOpen(false);
      showToast(
        result.penalty
          ? `Return processed — ${result.penalty.days_overdue} day${result.penalty.days_overdue === 1 ? '' : 's'} overdue, ${formatMoney(result.penalty.penalty_amount)} penalty recorded.`
          : 'Return processed — no penalty due.',
      );
      // Damage/penalty/deposit resolution is a sequential, server-enforced
      // chain the return dialog doesn't surface at all — hand off to the
      // guided settle page instead of silently reloading in place (mirrors
      // NewRental's post-checkout navigate).
      navigate(`/rentals/${rental.rental_id}/settle`);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Could not process the return. Please try again.';
      setReturnError(message);
      setReturnErrorStatus(err instanceof ApiError ? err.status : null);
    } finally {
      setReturnSubmitting(false);
    }
  }

  const itemColumns = [
    { key: 'serial_number', header: 'Serial', width: COL.serial, render: (row) => <span className="font-medium text-gray-900">{row.serial_number}</span> },
    {
      key: 'model',
      header: 'Brand / Model',
      render: (row) => (
        <span>
          {row.brand ? `${row.brand} ` : ''}
          {row.model}
        </span>
      ),
    },
    { key: 'category_name', header: 'Category' },
    { key: 'daily_rate', header: 'Daily rate', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.daily_rate} /> },
    { key: 'line_subtotal', header: 'Subtotal', align: 'right', width: COL.money, render: (row) => <MoneyCell value={row.line_subtotal} /> },
    { key: 'checkout_condition', header: 'Checkout condition', render: (row) => row.checkout_condition || <span className="text-gray-400">—</span> },
    {
      key: 'returned_at',
      header: 'Returned at',
      width: COL.date,
      render: (row) => (row.returned_at ? formatDate(row.returned_at) : <span className="text-gray-400">— out</span>),
    },
    {
      key: 'return_condition',
      header: 'Return condition',
      width: COL.status,
      render: (row) => (row.return_condition ? <StatusBadge value={row.return_condition} /> : <span className="text-gray-400">—</span>),
    },
    {
      key: 'damage',
      header: 'Damage',
      width: COL.actions,
      truncate: false, // renders dash/Spinner/Button/badge+money states — none may be clipped
      render: (row) => {
        if (!DAMAGE_ELIGIBLE_CONDITIONS.includes(row.return_condition)) {
          return <span className="text-gray-400">—</span>;
        }
        if (!(row.rental_item_id in assessments)) {
          return <Spinner size="sm" />;
        }
        const assessment = assessments[row.rental_item_id];
        if (!assessment) {
          return (
            <Button
              variant="secondary"
              className="px-3 py-1.5 text-xs"
              onClick={() => setDamageTarget({ line: row, assessmentId: null })}
            >
              Record damage
            </Button>
          );
        }
        return (
          <button
            type="button"
            onClick={() => setDamageTarget({ line: row, assessmentId: assessment.assessment_id })}
            className="flex flex-col items-start gap-0.5 rounded-md px-1 py-0.5 hover:bg-gray-50"
          >
            <StatusBadge value={assessment.severity} />
            <span className="text-sm font-medium text-gray-800">{formatMoney(assessment.charge_to_customer)}</span>
            <span className="text-[11px] uppercase tracking-wide text-gray-400">Charge to customer</span>
          </button>
        );
      },
    },
  ];

  // Mirrors the guided settle page's own step-building rules
  // (RentalSettle.jsx) so the button only appears when there is actually
  // somewhere for it to send staff: an unassessed Damaged/Lost line (an
  // undecided assessments entry is treated as still-outstanding — it either
  // resolves to "yes" a moment later or the settle page finds nothing), a
  // still-Pending penalty, or a still-Held deposit whose rental is closed
  // out enough to resolve it.
  const hasOutstanding =
    !!rental &&
    (rental.items.some(
      (item) => DAMAGE_ELIGIBLE_CONDITIONS.includes(item.return_condition) && !assessments[item.rental_item_id],
    ) ||
      rental.penalty?.status === 'Pending' ||
      (rental.deposit?.status === 'Held' && DEPOSIT_RESOLVABLE_RENTAL_STATUSES.includes(rental.status)));

  return (
    <div className="flex flex-col gap-5">
      <div>
        <Link to={backTo} className="text-sm font-medium text-accent-600 hover:text-accent-700">
          {backLabel}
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
          <h2 className="text-lg font-semibold text-gray-900">Rental not found</h2>
          <p className="mt-1 text-sm text-gray-500">It may have been removed, or the link is incorrect.</p>
        </div>
      ) : (
        rental && (
          <div className="flex flex-col gap-5">
            <Card>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <div className="flex items-center gap-3">
                    <h1 className="text-lg font-semibold text-gray-900">Rental #{rental.rental_id}</h1>
                    {/* Closed rentals show their derived settlement word
                        (Unsettled / Balance owed / Completed), not 'Returned' —
                        one vocabulary with the list pages (lib/settlement.js). */}
                    <StatusBadge value={rentalDisplayStatus(rental)} />
                  </div>
                  <p className="mt-1 text-sm text-gray-500">Handled by {rental.staff_name}</p>
                </div>
                <div className="flex flex-col items-end gap-3">
                  <div className="flex items-start gap-6 text-right">
                    <div>
                      <p className="text-xs font-medium uppercase tracking-wide text-gray-400">Subtotal</p>
                      <p className="text-xl font-semibold text-gray-900">{formatMoney(rental.total_amount)}</p>
                    </div>
                    <div>
                      <p className="text-xs font-medium uppercase tracking-wide text-gray-400">Grand total</p>
                      <p className="text-xl font-semibold text-gray-900">
                        {formatMoney(Number(rental.total_amount) + Number(rental.deposit?.amount ?? 0))}
                      </p>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <Link to={`/rentals/${rental.rental_id}/receipt`}>
                      <Button variant="secondary">Print receipt</Button>
                    </Link>
                    {RETURNABLE_STATUSES.includes(rental.status) && (
                      <Button variant="primary" onClick={openReturnModal}>
                        Process return
                      </Button>
                    )}
                    {hasOutstanding && (
                      <Link to={`/rentals/${rental.rental_id}/settle`}>
                        <Button variant={RETURNABLE_STATUSES.includes(rental.status) ? 'secondary' : 'primary'}>
                          Settle
                        </Button>
                      </Link>
                    )}
                  </div>
                </div>
              </div>

              <dl className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Detail label="Customer">
                  {rental.customer_first_name} {rental.customer_last_name}
                  {!rental.customer_is_active && (
                    <span className="ml-2 align-middle">
                      <StatusBadge value="Inactive" />
                    </span>
                  )}
                </Detail>
                <Detail label="Phone">{rental.customer_phone || <span className="text-gray-400">—</span>}</Detail>
                <Detail label="Gov-ID on file">
                  {rental.customer_gov_id_type && rental.customer_gov_id_last4 ? (
                    <span>
                      {rental.customer_gov_id_type}{' '}
                      <span className="tracking-wider text-gray-500">••••{rental.customer_gov_id_last4}</span>
                    </span>
                  ) : (
                    <span className="text-gray-400">none on file</span>
                  )}
                </Detail>
                <Detail label="Rental date">{formatDate(rental.rental_date)}</Detail>
                <Detail label="Expected return">{formatDate(rental.expected_return_date)}</Detail>
                <Detail label="Actual return">
                  {rental.actual_return_date ? formatDate(rental.actual_return_date) : <span className="text-gray-400">— still out</span>}
                </Detail>
                {rental.notes && <Detail label="Notes">{rental.notes}</Detail>}
              </dl>
            </Card>

            <Card title="Rental lines">
              <Table columns={itemColumns} rows={rental.items} rowKey="rental_item_id" emptyMessage="No items on this rental." />
            </Card>

            <div className={`grid grid-cols-1 gap-5 ${rental.penalty ? 'lg:grid-cols-2' : ''}`}>
              <Card title="Deposit">
                {rental.deposit ? (
                  <div className="flex flex-col gap-4">
                    <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <Detail label="Amount">{formatMoney(rental.deposit.amount)}</Detail>
                      <Detail label="Status">
                        <StatusBadge value={rental.deposit.status} />
                      </Detail>
                      <Detail label="Collected via">
                        {rental.deposit.collection_method}
                        {rental.deposit.reference_no ? ` · ${rental.deposit.reference_no}` : ''}
                      </Detail>
                      <Detail label="Refund amount">
                        {rental.deposit.refund_amount !== null ? formatMoney(rental.deposit.refund_amount) : <span className="text-gray-400">—</span>}
                      </Detail>
                      <Detail label="Refunded via">
                        {rental.deposit.refund_method ? (
                          <>
                            {rental.deposit.refund_method}
                            {rental.deposit.refund_reference_no ? ` · ${rental.deposit.refund_reference_no}` : ''}
                          </>
                        ) : (
                          <span className="text-gray-400">—</span>
                        )}
                      </Detail>
                      <Detail label="Resolved at">
                        {rental.deposit.resolved_at ? formatDate(rental.deposit.resolved_at) : <span className="text-gray-400">—</span>}
                      </Detail>
                      {rental.deposit.uncovered_amount !== null && rental.deposit.uncovered_amount !== undefined && (
                        <Detail label="Balance owed">
                          <span className="inline-flex items-center gap-2">
                            {formatMoney(rental.deposit.uncovered_amount)}
                            <StatusBadge value={rental.deposit.uncovered_status} />
                          </span>
                        </Detail>
                      )}
                      {rental.deposit.uncovered_status === 'Paid' && (
                        <Detail label="Balance payment">
                          {rental.deposit.balance_method}
                          {rental.deposit.balance_reference_no ? ` · ${rental.deposit.balance_reference_no}` : ''}
                        </Detail>
                      )}
                      {rental.deposit.notes && <Detail label="Notes">{rental.deposit.notes}</Detail>}
                    </dl>
                    {rental.deposit.status === 'Held' && DEPOSIT_RESOLVABLE_RENTAL_STATUSES.includes(rental.status) && (
                      <Button variant="secondary" className="self-start" onClick={() => setDepositModalOpen(true)}>
                        Resolve deposit
                      </Button>
                    )}
                    {rental.deposit.status !== 'Held' && rental.deposit.uncovered_status === 'Outstanding' && (
                      <Button variant="secondary" className="self-start" onClick={() => setDepositModalOpen(true)}>
                        Settle balance
                      </Button>
                    )}
                  </div>
                ) : (
                  <p className="text-sm text-gray-500">No deposit.</p>
                )}
              </Card>

              {rental.penalty && (
                <Card title="Late penalty">
                  <div className="flex flex-col gap-4">
                    <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <Detail label="Days overdue">{rental.penalty.days_overdue}</Detail>
                      <Detail label="Daily rate">{formatMoney(rental.penalty.daily_penalty_rate)}</Detail>
                      <Detail label="Penalty amount">{formatMoney(rental.penalty.penalty_amount)}</Detail>
                      <Detail label="Status">
                        <StatusBadge value={rental.penalty.status} />
                      </Detail>
                      <Detail label="Resolution method">
                        {rental.penalty.resolution_method || <span className="text-gray-400">—</span>}
                      </Detail>
                      {rental.penalty.resolution_method === 'Separate Payment' && (
                        <Detail label="Payment">
                          {rental.penalty.payment_method}
                          {rental.penalty.reference_no ? ` · ${rental.penalty.reference_no}` : ''}
                        </Detail>
                      )}
                    </dl>
                    {rental.penalty.status === 'Pending' && (
                      <Button variant="secondary" className="self-start" onClick={() => setPenaltyModalOpen(true)}>
                        Resolve penalty
                      </Button>
                    )}
                  </div>
                </Card>
              )}
            </div>
          </div>
        )
      )}

      {rental && (
        <Modal
          open={returnModalOpen}
          onClose={closeReturnModal}
          title={`Process return — Rental #${rental.rental_id}`}
        >
          <form onSubmit={submitReturn} noValidate className="flex flex-col gap-4">
            <p className="text-sm text-gray-600">
              If a unit is never coming back, mark it <span className="font-medium text-gray-900">Lost</span> below
              instead of leaving the rental open — this is also how a customer who never returns gets closed out, so
              the deposit can be settled.
            </p>

            {rental.status === 'Overdue' && (
              <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-700 ring-1 ring-inset ring-amber-600/20">
                This rental is past its expected return date — a late penalty will be recorded automatically.
              </p>
            )}

            {returnError && (
              <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
                {returnError}
              </div>
            )}

            <div className="flex flex-col divide-y divide-gray-100 rounded-md border border-gray-200">
              {rental.items.map((item) => (
                <div key={item.rental_item_id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-sm font-medium text-gray-900">{item.serial_number}</p>
                    <p className="text-xs text-gray-500">
                      {item.brand ? `${item.brand} ` : ''}
                      {item.model}
                      {item.checkout_condition ? ` · out as: ${item.checkout_condition}` : ''}
                    </p>
                  </div>
                  <div className="sm:w-44">
                    <Select
                      enumKey="returnCondition"
                      aria-label={`Return condition for ${item.serial_number}`}
                      value={returnConditions[item.rental_item_id] ?? 'Good'}
                      onChange={(e) => setLineCondition(item.rental_item_id, e.target.value)}
                    />
                    {returnConditions[item.rental_item_id] === 'Lost' && (
                      <p className="mt-1 text-xs font-medium text-red-600">Unit will be retired.</p>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <FormActions onCancel={closeReturnModal} pending={returnSubmitting} submitLabel="Confirm return" />
          </form>
        </Modal>
      )}

      {rental?.deposit && (
        <DepositResolveModal
          depositId={rental.deposit.deposit_id}
          open={depositModalOpen}
          onClose={() => setDepositModalOpen(false)}
          onResolved={() => {
            setDepositModalOpen(false);
            load();
          }}
        />
      )}

      {rental?.penalty && (
        <PenaltyResolveModal
          penaltyId={rental.penalty.penalty_id}
          open={penaltyModalOpen}
          onClose={() => setPenaltyModalOpen(false)}
          onResolved={() => {
            setPenaltyModalOpen(false);
            load();
          }}
        />
      )}

      {damageTarget && (
        <DamageModal
          open={damageTarget !== null}
          line={damageTarget.line}
          assessmentId={damageTarget.assessmentId}
          onClose={() => setDamageTarget(null)}
          onCreated={() => {
            setDamageTarget(null);
            load();
          }}
          // Stay open on a void — the panel now shows the withdrawn record,
          // which is the confirmation. Reload behind it so the line's Damage
          // cell offers "Record damage" again.
          onVoided={load}
        />
      )}
    </div>
  );
}
