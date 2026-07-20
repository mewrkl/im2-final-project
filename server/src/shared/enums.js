// Single source of every DB ENUM value (ADR-0004). Byte-exact match with
// db/schema.sql column definitions. Server-side validation (shared/validate.js
// callers) and the client's dropdowns (via GET /api/enums) both derive from
// this object — never hard-code an enum value anywhere else.

const raw = {
  availability: ['Available', 'Rented Out', 'Under Maintenance', 'Retired'],
  staffRole: ['Staff', 'Administrator'],
  // No Reserved/Cancelled: the app has no reservation or cancellation
  // workflow, so those values were seed-only dead states (ADR-0023). A
  // rental exists once checkout succeeds and is Active from birth.
  rentalStatus: ['Active', 'Returned', 'Overdue'],
  returnCondition: ['Good', 'Damaged', 'Lost'],
  depositStatus: ['Held', 'Full Refund', 'Partial Refund', 'Forfeited'],
  depositMethod: ['Cash', 'GCash'],
  uncoveredStatus: ['Outstanding', 'Paid', 'Written Off'],
  damageSeverity: ['Minor', 'Moderate', 'Severe', 'Total Loss'],
  maintenanceType: ['Preventive', 'Corrective', 'Cleaning', 'Calibration'],
  // Order matters and mirrors schema.sql's declaration exactly (see the
  // comment there): the five open stages in running order, then the two
  // terminal ones. 'In Progress' kept its name through the pipeline
  // expansion, which is what made that change purely additive -- but its
  // meaning narrowed from "any active work" to "the repair itself, after
  // diagnosis and any wait for parts".
  maintenanceStatus: [
    'Scheduled',
    'Diagnosing',
    'Awaiting Parts',
    'In Progress',
    'Testing',
    'Completed',
    'Cancelled',
  ],
  penaltyStatus: ['Pending', 'Resolved', 'Waived'],
  penaltyResolutionMethod: ['Deposit Deduction', 'Separate Payment'],
};

// manualAvailabilityTargets is a derived business subset, not a DB
// ENUM — the four-value `availability` list above stays byte-exact with
// schema.sql (ADR-0004). It rides the same /api/enums payload so the PATCH
// business rule and the client's status-change dialog share one source.
//
// 'Under Maintenance' used to be here too, and that was a second door into
// the same state: it set the flag with no maintenance log behind it, and the
// only way back out was to create AND complete a log for work nobody had
// actually done. A unit now enters maintenance exactly one way — by having a
// job booked against it — and leaves when that job reaches a terminal stage.
raw.manualAvailabilityTargets = ['Retired'];

// maintenanceStage is the maintenance pipeline in running order, derived by
// dropping the off-pipeline abort stage from maintenanceStatus above. The
// stage tracker walks THIS list to place a log ("step 3 of 6"), so the order
// is the display order; 'Cancelled' is excluded because a cancelled job left
// the pipeline rather than reaching a position on it.
raw.maintenanceStage = raw.maintenanceStatus.filter((value) => value !== 'Cancelled');

// maintenanceCreateStatuses is the subset a log may be OPENED at: work is
// either booked for later or already underway. Every later stage implies
// progress that has to be recorded as a transition (so it lands in
// Maintenance_Events), and the two terminal stages would mean closing a log
// in the same breath as opening it.
raw.maintenanceCreateStatuses = ['Scheduled', 'In Progress'];

// rentalSettlement is likewise derived, not a DB ENUM: how a CLOSED rental
// (status 'Returned' — NOT Returned/Cancelled, as this comment claimed
// before; db/rentalPredicates.js explains why widening it would misfile
// Cancelled rentals as 'completed') stands on money. Deposit still Held
// (unsettled), resolved with an Outstanding shortfall (balance_owed), or
// fully done (completed) — three disjoint slices that partition closed
// rentals, per ADR-0033.
//
// penalty_pending is the odd one out: a SUBSET of unsettled (Held deposit
// behind an undecided penalty), offered so the dashboard's "Needs
// attention" breakdown has somewhere to link. It is deliberately absent
// from the Rentals pill row (client FILTERS) — a pill for a subset would
// re-create the double-counting ADR-0033 removed — so never sum it with
// its siblings. Lowercase keys, not display labels, because these are
// query-param values (?settlement=); predicates live in
// db/rentals.js's SETTLEMENT_CONDITIONS.
raw.rentalSettlement = ['unsettled', 'balance_owed', 'penalty_pending', 'completed'];

// Deep-freeze: the top-level object AND every array value.
for (const key of Object.keys(raw)) {
  Object.freeze(raw[key]);
}
export const ENUMS = Object.freeze(raw);

export default ENUMS;
