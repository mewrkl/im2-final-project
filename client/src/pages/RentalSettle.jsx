import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { getRental } from '../api/rentals.js';
import { listDamage } from '../api/damage.js';
import { ApiError } from '../api/client.js';
import Spinner from '../components/Spinner.jsx';
import Button from '../components/Button.jsx';
import DamageBody from '../components/DamageBody.jsx';
import PenaltyResolveBody from '../components/PenaltyResolveBody.jsx';
import DepositResolveBody from '../components/DepositResolveBody.jsx';

// A returned line is only eligible for a damage assessment once its
// return_condition is Damaged or Lost (damage.service.js's eligibility
// table) — mirrors RentalDetail's DAMAGE_ELIGIBLE_CONDITIONS.
const DAMAGE_ELIGIBLE_CONDITIONS = ['Damaged', 'Lost'];

const STEP_LABEL = {
  damage: 'Damage',
  penalty: 'Penalty',
  deposit: 'Deposit',
  balance: 'Balance',
};

function Card({ title, description, children }) {
  return (
    <div className="rounded-lg border border-gray-200 bg-white p-6 shadow-card">
      {title && (
        <div className="mb-4">
          <h2 className="text-sm font-semibold text-gray-900">{title}</h2>
          {description && <p className="mt-0.5 text-sm text-gray-500">{description}</p>}
        </div>
      )}
      {children}
    </div>
  );
}

// Types appear in `steps` as contiguous blocks in this fixed order
// (Damage -> Penalty -> Deposit -> Balance), so a type reads as "done" once
// the active step has moved past its whole block — no separate
// per-type-done bookkeeping needed.
function Stepper({ steps, stepIndex }) {
  const types = [];
  steps.forEach((s) => {
    if (types[types.length - 1] !== s.type) types.push(s.type);
  });
  const currentType = steps[stepIndex]?.type;
  const currentTypePos = types.indexOf(currentType);

  return (
    <ol className="flex flex-wrap items-center gap-2 text-sm">
      {types.map((type, index) => {
        const isCurrent = type === currentType;
        const isDone = currentTypePos === -1 ? true : index < currentTypePos;
        return (
          <li key={type} className="flex items-center gap-2">
            <span
              className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold ${
                isCurrent
                  ? 'bg-accent-600 text-white'
                  : isDone
                    ? 'bg-accent-100 text-accent-700'
                    : 'bg-gray-100 text-gray-400'
              }`}
            >
              {isDone ? '✓' : index + 1}
            </span>
            <span className={isCurrent ? 'font-medium text-gray-900' : 'text-gray-500'}>{STEP_LABEL[type]}</span>
            {index < types.length - 1 && <span className="mx-1 text-gray-300">—</span>}
          </li>
        );
      })}
    </ol>
  );
}

function NothingOutstanding({ rentalId, heading }) {
  return (
    <Card>
      <div className="flex flex-col items-center gap-2 rounded-md border border-gray-200 bg-gray-50 px-6 py-10 text-center">
        <h2 className="text-sm font-semibold text-gray-900">{heading}</h2>
        <p className="text-sm text-gray-500">Nothing is outstanding on this rental.</p>
        <Link to={`/rentals/${rentalId}`} className="mt-2 text-sm font-medium text-accent-600 hover:text-accent-700">
          ← Back to rental
        </Link>
      </div>
    </Card>
  );
}

export default function RentalSettle() {
  const { id } = useParams();
  const navigate = useNavigate();

  const [rental, setRental] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState('');

  // Built once from the rental as first loaded (Damage entries, one per
  // unassessed line, always first — see the ordering note below the Penalty
  // step — then Penalty, then Deposit). 'balance' is appended only if/when
  // the Deposit step's resolve actually reports a shortfall; it is never
  // known ahead of that response, so it cannot be part of the initial build.
  const [steps, setSteps] = useState(null); // null = still computing
  const [stepIndex, setStepIndex] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setNotFound(false);
    setLoadError('');
    try {
      const row = await getRental(id);
      setRental(row);

      const eligible = row.items.filter((item) => DAMAGE_ELIGIBLE_CONDITIONS.includes(item.return_condition));
      const unassessed =
        eligible.length === 0
          ? []
          : (
              await Promise.all(
                eligible.map((item) => listDamage({ rentalItem: item.rental_item_id }).catch(() => [])),
              )
            )
              // An ACTIVE assessment is what makes a line assessed. A voided
              // one leaves the line unpriced, so the wizard must offer the
              // Damage step again — matching the server gate that would
              // otherwise refuse the Deposit step later on.
              .map((rows, index) => (rows.some((row) => row.status === 'Active') ? null : eligible[index]))
              .filter(Boolean);

      const built = [];
      unassessed.forEach((line) => built.push({ type: 'damage', line }));
      // The penalty must be decided (resolved or waived) before the deposit
      // is resolved: getDepositSuggestion's suggested refund deducts a
      // Pending penalty. If the deposit were resolved first and the penalty
      // were then waived, the customer was under-refunded against a penalty
      // that no longer exists — and there is no correction path, because
      // deposit resolution is terminal and one-shot (D7/A7). Deciding
      // waive-or-collect first is what keeps the suggested refund truthful.
      if (row.penalty && row.penalty.status === 'Pending') built.push({ type: 'penalty' });
      if (row.deposit && row.deposit.status === 'Held') built.push({ type: 'deposit' });
      // A balance already on file from an earlier visit. Without this, a
      // rental whose deposit resolved into a shortfall and was then left
      // alone builds an empty step list and the page claims it is "fully
      // settled" while the customer still owes money — the exact miss this
      // page exists to prevent. (The Deposit step appends its own 'balance'
      // when its resolve reports a fresh shortfall; that case cannot be known
      // until the response arrives, so both paths are needed.)
      else if (row.deposit && row.deposit.uncovered_status === 'Outstanding') built.push({ type: 'balance' });

      setSteps(built);
      setStepIndex(0);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setNotFound(true);
      } else {
        setLoadError(err instanceof ApiError ? err.message : 'Could not load this rental. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  function exitToRental() {
    navigate(`/rentals/${id}`);
  }

  function advance() {
    setStepIndex((i) => i + 1);
  }

  function handleDepositResolved(result) {
    if (result?.uncovered_amount !== null && result?.uncovered_amount !== undefined) {
      setSteps((prev) => [...prev, { type: 'balance' }]);
    }
    advance();
  }

  // "Skip for now" means "I'll come back to this rental later" — it leaves,
  // it never advances. Two reasons it cannot just move to the next step:
  //
  //  - After Damage it would be a guaranteed failure. The server refuses to
  //    resolve the deposit (422) while any Damaged/Lost line is unassessed.
  //  - After Penalty it would be a silent money bug. A Pending penalty is
  //    still deducted by the deposit's suggested refund, so skipping the
  //    decision and resolving the deposit anyway bakes in a deduction that a
  //    later Waive can no longer undo — deposit resolution is terminal.
  //
  // Leaving also keeps the end of the walkthrough honest: the terminal card
  // below is only reachable by actually finishing every step, so it can say
  // nothing is outstanding and be telling the truth.
  function handleSkip() {
    exitToRental();
  }

  if (loading) {
    return (
      <div className="flex justify-center py-16">
        <Spinner size="lg" />
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="flex flex-col items-center justify-center rounded-lg border border-gray-200 bg-white px-6 py-24 text-center shadow-card">
        <h2 className="text-lg font-semibold text-gray-900">Rental not found</h2>
        <p className="mt-1 text-sm text-gray-500">It may have been removed, or the link is incorrect.</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="flex flex-col gap-5">
        <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
          {loadError}
        </div>
      </div>
    );
  }

  if (!rental || steps === null) return null;

  const damageTotal = steps.filter((s) => s.type === 'damage').length;
  const current = steps[stepIndex];

  return (
    <div className="flex flex-col gap-5">
      <div>
        {/* Only while a step is in progress. Both finished states render
            NothingOutstanding, which carries its own centred "Back to rental" —
            two links to the same route read as two different destinations. */}
        {current && (
          <Link to={`/rentals/${id}`} className="text-sm font-medium text-accent-600 hover:text-accent-700">
            ← Back to Rental #{id}
          </Link>
        )}
        <h1 className={`${current ? 'mt-1 ' : ''}text-lg font-semibold text-gray-900`}>Settle rental #{id}</h1>
      </div>

      {steps.length === 0 ? (
        <NothingOutstanding rentalId={id} heading="This rental is fully settled" />
      ) : !current ? (
        <NothingOutstanding rentalId={id} heading="Settlement complete" />
      ) : (
        <>
          <Card>
            <Stepper steps={steps} stepIndex={stepIndex} />
          </Card>

          {current.type === 'damage' && (
            <Card
              title="Assess damage"
              description={
                damageTotal > 1
                  ? `Unit ${stepIndex + 1} of ${damageTotal} — ${current.line.serial_number}`
                  : current.line.serial_number
              }
            >
              <DamageBody
                key={current.line.rental_item_id}
                open
                line={current.line}
                onCreated={advance}
                onCancel={handleSkip}
              />
            </Card>
          )}

          {current.type === 'penalty' && (
            <Card title="Resolve the late penalty" description="Decide before the deposit — see the note below.">
              <PenaltyResolveBody
                key="penalty"
                penaltyId={rental.penalty.penalty_id}
                open
                onResolved={advance}
                onCancel={handleSkip}
              />
            </Card>
          )}

          {current.type === 'deposit' && (
            <Card title="Resolve the deposit">
              <DepositResolveBody
                key="deposit"
                depositId={rental.deposit.deposit_id}
                open
                onResolved={handleDepositResolved}
                onCancel={handleSkip}
              />
            </Card>
          )}

          {current.type === 'balance' && (
            <Card title="Settle the outstanding balance">
              <DepositResolveBody
                key="balance"
                depositId={rental.deposit.deposit_id}
                open
                onResolved={advance}
                onCancel={handleSkip}
              />
            </Card>
          )}

          <div className="flex justify-end">
            <Button variant="secondary" onClick={handleSkip}>
              Skip for now
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
