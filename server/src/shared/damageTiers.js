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
 * `replacementCost`, rounded to 2dp (money columns are DECIMAL(10,2)).
 * `+ Number.EPSILON` before rounding guards against the classic
 * 1.005 * 100 -> 100.49999999999999 float error.
 */
export function computeDamageCharge(replacementCost, severity) {
  const percent = DAMAGE_CHARGE_PERCENT[severity];
  const raw = (Number(replacementCost) * percent) / 100;
  return Math.round((raw + Number.EPSILON) * 100) / 100;
}

export default { DAMAGE_CHARGE_PERCENT, computeDamageCharge };
