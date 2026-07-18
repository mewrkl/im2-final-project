// Hardcoded Terms & Conditions copy, shared by the sidebar footer entry and
// the checkout wizard's step-4 disclosure.
//
// DAMAGE_TIERS is the single source of truth for the damage-severity
// percentages: the prose below renders from it rather than retyping the
// numbers, so this stays the one place they are declared once the charge is
// computed from them rather than typed in by staff. Today the charge is still
// entered manually, so these percentages state shop policy that the code does
// not yet enforce — keep that in mind before citing this file as behavior.
import { formatMoney } from '../lib/format.js';

export const DAMAGE_TIERS = [
  { severity: 'Minor', percent: 10 },
  { severity: 'Moderate', percent: 30 },
  { severity: 'Severe', percent: 60 },
  { severity: 'Total Loss', percent: 100 },
];

export const TERMS_TABS = [
  { id: 'rental', label: 'Rental terms' },
  { id: 'penalties', label: 'Penalties & damage' },
];

function Clause({ number, title, children }) {
  return (
    <div className="flex flex-col gap-1">
      <h3 className="text-sm font-semibold text-gray-900">
        {number}. {title}
      </h3>
      <p className="max-w-[65ch] text-sm leading-relaxed text-gray-600">{children}</p>
    </div>
  );
}

export function RentalTerms() {
  return (
    <div className="flex flex-col gap-5">
      <Clause number={1} title="Rental period and charges">
        Equipment is billed per item, per day: each item&apos;s daily rate multiplied by the number of days booked.
        The minimum charge is one day. The rental subtotal is fixed at checkout from the dates booked.
      </Clause>
      <Clause number={2} title="Early and late returns">
        The full booked period is charged even if the equipment is returned early; rental fees are not prorated.
        Returning later than the expected return date incurs a late fee — see Penalties &amp; damage.
      </Clause>
      <Clause number={3} title="Security deposit">
        A refundable security deposit is collected at checkout. The deposit is the sum of the deposit set for each
        item rented, and may be adjusted by staff at checkout. The amount due at checkout is the rental subtotal
        plus the deposit.
      </Clause>
      <Clause number={4} title="Returning the deposit">
        The deposit is returned in full when all equipment is returned on time and in good condition with no late
        fee or damage charges. Otherwise, charges are deducted from it first and the remainder is returned.
      </Clause>
      <Clause number={5} title="Payment">
        Cash or GCash.
      </Clause>
      <Clause number={6} title="Returning equipment">
        All items on a rental are returned together; partial returns are not accepted.
      </Clause>
      <Clause number={7} title="Care of equipment">
        The customer is responsible for the equipment from checkout until it is returned and inspected, including
        loss, theft, and damage.
      </Clause>
    </div>
  );
}

export function PenaltyTerms({ dailyPenaltyRate }) {
  const rateSentence =
    dailyPenaltyRate === null || dailyPenaltyRate === undefined
      ? 'The current rate is set by the shop and shown on the rental’s penalty record.'
      : `The current rate is ${formatMoney(dailyPenaltyRate)} per day.`;

  return (
    <div className="flex flex-col gap-5">
      <Clause number={1} title="Late return fee">
        A late fee is charged for each day past the expected return date. The fee is charged per rental per day,
        not per item. There is no grace period: a return one day late is already chargeable. {rateSentence} The
        rate in effect on the day of return applies and is recorded with the penalty; later rate changes do not
        alter it.
      </Clause>
      <Clause number={2} title="Settling a late fee">
        A late fee may be deducted from the security deposit or paid separately in cash or GCash. Management may
        waive it.
      </Clause>
      <Clause number={3} title="Damage assessment">
        Every item returned damaged or lost is inspected and assigned a severity. The charge is a percentage of
        that item&apos;s replacement cost:
        <span className="mt-2 block">
          {DAMAGE_TIERS.map((tier) => (
            <span key={tier.severity} className="mb-1 block">
              {tier.severity} — {tier.percent}% of replacement cost
            </span>
          ))}
        </span>
      </Clause>
      <Clause number={4} title="Lost equipment">
        Lost items are treated as a total loss, charged at the item&apos;s full replacement cost, and the unit is
        permanently retired from the fleet.
      </Clause>
      <Clause number={5} title="Settling charges">
        Late fees and damage charges are deducted from the security deposit. If the deposit does not cover them,
        the difference becomes a balance owed, payable in cash or GCash.
      </Clause>
    </div>
  );
}
