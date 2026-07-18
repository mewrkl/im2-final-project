// Damage-charge tier percentages, applied to the damaged unit's
// Inventory.replacement_cost — the DB-read, server-trusted figure — to
// compute Damage_Assessments.charge_to_customer inside
// services/damage.service.js's create() transaction.
//
// The client carries its own copy of these same numbers, purely for the
// customer-facing Terms & Conditions disclosure text: client/src/content/
// terms.jsx's DAMAGE_TIERS. That file is a separate package (no cross-boundary
// import is possible), so the two must be kept numerically in step BY HAND.
// If a rate ever changes, update both.
export const DAMAGE_CHARGE_PERCENT = {
  Minor: 10,
  Moderate: 30,
  Severe: 60,
  'Total Loss': 100,
};

/**
 * Charge for one damaged/lost line: `severity`'s percentage of
 * `replacementCost`, rounded half-up to 2dp (money columns are DECIMAL(10,2)).
 *
 * The arithmetic runs in integer cents rather than on the decimal value.
 * Multiplying the float directly loses half-cent boundaries: 21.35 is stored
 * as 21.349999999999998, so 10% of it lands just under 2.135 and rounds down
 * to 2.13 instead of the correct 2.14 — a cent the customer is never charged,
 * which then propagates into the deposit refund and the uncovered balance.
 * Converting to cents first snaps the value back onto the exact integer, and
 * a true .5 boundary is representable in binary, so Math.round is reliable.
 */
export function computeDamageCharge(replacementCost, severity) {
  const percent = DAMAGE_CHARGE_PERCENT[severity];
  const cents = Math.round(Number(replacementCost) * 100);
  return Math.round((cents * percent) / 100) / 100;
}

export default { DAMAGE_CHARGE_PERCENT, computeDamageCharge };
